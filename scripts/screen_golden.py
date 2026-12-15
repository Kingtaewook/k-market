"""황금봉 검색기 (태욱 키움 조건검색식, 2026-12-16)

키움 「황금봉」 수식 — 공통
    V > V(1) × (1 + V비율/100)   and   C > O × (1 + 상승률/100)
  [일봉 황금봉]   V비율 500 · 상승률 5  →  거래량이 전일의 6.0배 초과  and  종가 > 시가 × 1.05
  [60분봉 황금봉] V비율 200 · 상승률 2  →  거래량이 전 봉의 3.0배 초과  and  종가 > 시가 × 1.02
  [5분봉 황금봉]  V비율 200 · 상승률 2  →  거래량이 전 봉의 3.0배 초과  and  종가 > 시가 × 1.02

화면에서 기준을 바꿔 볼 수 있게 느슨하게(거래량 2배·+1%) 모으고, 실제 배수·상승률을 함께 남긴다.
화면 기본값은 위 수식 그대로(일봉 6.0배·+5%, 분봉 3.0배·+2%).

데이터
  · 일봉: 네이버 일봉(최근 150일) → 최근 20거래일 안의 일봉 황금봉
  · 분봉: 네이버 1분봉(장 시간 09:00~15:30만) → 5분봉·60분봉으로 묶어서 판정.
          1분봉은 종가와 누적 거래량만 주므로, 봉 시가는 그 봉 첫 1분의 종가,
          고·저는 봉 안 1분 종가의 최대·최소로 계산한다(1분 이내 오차).

저장: data/golden.json (화면이 읽음) · golden_result.json (실행 기록, 아티팩트용)
       종목·시간봉마다 '가장 최근 황금봉 한 줄'만 남기고, 그 안에서 몇 번 나왔는지(n)를 함께 남긴다.
실행: python scripts/screen_golden.py                # 장중에도 돌 수 있음(오늘 봉은 미완성 표시)
      G_MODE=close python scripts/screen_golden.py   # 장 마감 뒤: 일봉 확정
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from update_data import DATA, KST, get, history, load  # noqa: E402

# 키움 수식의 기본값 (화면 기본 필터와 같은 값)
DEF = {"d": {"vx": 6.0, "rise": 5.0}, "60": {"vx": 3.0, "rise": 2.0}, "5": {"vx": 3.0, "rise": 2.0}}
# 저장용 느슨한 기준 — 이보다 큰 것만 남겨 두고 화면에서 다시 거른다
LOOSE = {"vx": float(os.environ.get("G_LOOSE_VX", "2.0")), "rise": float(os.environ.get("G_LOOSE_RISE", "1.0"))}
# 시간봉마다 볼 최근 봉 수 (일봉은 거래일 수)
WINDOW = {"d": int(os.environ.get("G_D_WINDOW", "20")), "60": int(os.environ.get("G_60_WINDOW", "14")),
          "5": int(os.environ.get("G_5_WINDOW", "40"))}

DAYS = int(os.environ.get("G_DAYS", "150"))                 # 일봉을 받아 올 기간(달력일)
MIN_COUNT = int(os.environ.get("G_MIN_COUNT", "1200"))      # 1분봉 개수 (1200 ≈ 3거래일)
MODE = os.environ.get("G_MODE", "intraday")                 # intraday | close
G_FILE = os.environ.get("G_FILE", "1") == "1"                 # data/golden.json 로 저장 (공개 스냅샷)
G_MEMBER = os.environ.get("G_MEMBER", "1") == "1"             # Supabase member_data 'golden' = 회원용 실시간 값
LIMIT = int(os.environ.get("G_LIMIT", "0"))                 # 시험용: 앞에서 몇 종목만


# ---------------------------------------------------------------- 1분봉 → 5분·60분봉
def minutes(code):
    """네이버 1분봉 → [(YYYYMMDDHHMM, 종가, 그 분 거래량)] · 장 시간만

    네이버 1분봉의 거래량은 그날 누적값이라 앞 분과의 차이를 그 분 거래량으로 쓴다.
    """
    t = get(f"https://fchart.stock.naver.com/sise.nhn?symbol={code}&timeframe=minute&count={MIN_COUNT}&requestType=0").text
    out, day, cum = [], None, 0.0
    for d in re.findall(r'data="([^"]+)"', t):
        f = d.split("|")
        if len(f) < 6 or len(f[0]) != 12 or f[4] in ("", "null"):
            continue
        ts = f[0]
        hhmm = ts[8:12]
        if not ("0900" <= hhmm <= "1530"):   # 시간외(넥스트레이드·시간외단일가)는 봉에서 제외
            continue
        c = float(f[4])
        total = float(f[5]) if f[5] not in ("", "null") else 0.0
        if ts[:8] != day:                    # 날짜가 바뀌면 누적 거래량 초기화
            day, cum = ts[:8], 0.0
        out.append((ts, c, max(0.0, total - cum)))
        cum = total
    return out


def bars(mins, size):
    """1분봉을 size분봉으로 묶는다.
    시가 = 그 봉 첫 1분의 종가(1분 이내 오차), 고·저 = 봉 안 1분 종가의 최대·최소, 거래량 = 봉 안 거래량 합.
    """
    out, order = {}, []
    for ts, c, v in mins:
        m = int(ts[8:10]) * 60 + int(ts[10:12])
        k = ts[:8] + f"{(m // size) * size // 60:02d}{(m // size) * size % 60:02d}"
        b = out.get(k)
        if b is None:
            out[k] = {"k": k, "o": c, "h": c, "l": c, "c": c, "v": v}
            order.append(k)
        else:
            b["h"], b["l"], b["c"], b["v"] = max(b["h"], c), min(b["l"], c), c, b["v"] + v
    return [out[k] for k in order]


def golden(bars_, tf):
    """황금봉 판정 — 최근 WINDOW[tf]봉 안에서 느슨한 기준을 넘은 봉을 모아
    가장 최근 봉 한 줄 + 그 안에서 몇 번 나왔는지(n)를 돌려준다."""
    hits, last = [], len(bars_) - 1
    lo = max(1, last - WINDOW[tf] + 1)
    for i in range(lo, len(bars_)):
        b, p = bars_[i], bars_[i - 1]
        if not (b["c"] and b["o"] and b["v"] > 0) or not p["v"] > 0:
            continue
        vx = b["v"] / p["v"]
        rise = (b["c"] / b["o"] - 1) * 100
        if vx >= LOOSE["vx"] and rise >= LOOSE["rise"]:
            hits.append({"bar": b["k"], "ago": last - i, "c": b["c"],
                         "vx": round(vx, 2), "rise": round(rise, 2),
                         "amt": round((b["o"] + b["h"] + b["l"] + b["c"]) / 4 * b["v"])})
    if not hits:
        return None
    h = hits[-1]
    h.update({"tf": tf, "n": len(hits)})
    return h


# ---------------------------------------------------------------- 종목 하나
def run(row):
    name, code = row[0], row[1]
    out = {"code": code, "name": name, "d": None, "h60": None, "m5": None,
           "last_close": None, "last_date": None, "nbars5": 0, "nbars60": 0, "days": [], "daysd": [], "err": []}
    try:
        rows = [r for r in history(code, days=DAYS) if r.get("close")]
        if len(rows) >= 3:
            db = [{"k": r["date"], "o": r["open"], "h": r["high"], "l": r["low"], "c": r["close"],
                   "v": r.get("volume") or 0} for r in rows]
            out["d"] = golden(db, "d")
            out["last_close"], out["last_date"] = rows[-1]["close"], rows[-1]["date"]
            out["daysd"] = [r["date"] for r in rows[-WINDOW["d"]:]]
    except Exception as e:  # noqa: BLE001
        out["err"].append(f"일봉 {str(e)[:40]}")
    try:
        mins = minutes(code)
        if len(mins) >= 30:
            b5, b60 = bars(mins, 5), bars(mins, 60)
            out["m5"], out["h60"] = golden(b5, "5"), golden(b60, "60")
            out["nbars5"], out["nbars60"] = len(b5), len(b60)
            out["days"] = sorted({m[0][:8] for m in mins})
    except Exception as e:  # noqa: BLE001
        out["err"].append(f"분봉 {str(e)[:40]}")
    return out


# ---------------------------------------------------------------- 화면용 한 줄 요약
def money(v):
    if v >= 1e8:
        return f"{v / 1e8:,.0f}억"
    if v >= 1e4:
        return f"{v / 1e4:,.0f}만"
    return f"{v:,.0f}"


def why(h):
    """로그용 한 줄 요약 (화면은 같은 내용을 JS로 만든다)"""
    b = h["bar"]
    when = f"{int(b[5:7])}/{int(b[8:10])} 일봉" if h["tf"] == "d" else f"{int(b[4:6])}/{int(b[6:8])} {b[8:10]}:{b[10:12]} 봉"
    return f"{when} · 거래량 {h['vx']:.1f}배 · +{h['rise']:.1f}% · 거래대금 {money(h['amt'])}"


def flat(res):
    now = res.get("last_close")
    rows = []
    for tf, key, days in (("d", "d", res["daysd"]), ("60", "h60", res["days"]), ("5", "m5", res["days"])):
        h = res[key]
        if not h:
            continue
        h = dict(h)
        h["code"], h["name"] = res["code"], res["name"]
        h["date"] = h["bar"] if tf == "d" else f"{h['bar'][:4]}-{h['bar'][4:6]}-{h['bar'][6:8]}"
        h["thin"] = h["amt"] < 1e8          # 봉 거래대금 1억 미만 = 거래가 얇음(화면에 표시)
        d = h["bar"] if tf == "d" else h["bar"][:8]   # 며칠 전 봉인지 (0 = 마지막 거래일)
        h["days"] = (len(days) - 1 - days.index(d)) if d in days else None
        if now and h["c"]:
            h["vs"] = round((now / h["c"] - 1) * 100, 2)
        rows.append(h)
    return rows


# ---------------------------------------------------------------- 실행
def main():
    t0 = time.time()
    now = dt.datetime.now(KST)
    listing = load(DATA / "stocks.json", [])
    if LIMIT:
        listing = listing[:LIMIT]
    with ThreadPoolExecutor(int(os.environ.get("G_WORKERS", "8"))) as ex:
        res = list(ex.map(run, listing))
    errs = [r for r in res if r["err"]]
    for r in errs[:10]:
        print(f"  [{r['name']}] {' / '.join(r['err'])}")

    # 오늘 봉이 확정됐는지 (장 마감 15:35 전이면 오늘 봉은 미완성 → 화면에 '진행 중' 표시)
    today = now.strftime("%Y%m%d")
    closed = now.hour * 60 + now.minute >= 15 * 60 + 35 or MODE == "close"
    rows = [h for r in res for h in flat(r)]

    nbars = sorted(r["nbars5"] for r in res if r["nbars5"])
    print(f"대상 {len(listing)} · 일봉 {sum(1 for r in res if r['last_date'])} · 분봉 {len(nbars)} · 오류 {len(errs)} · "
          f"5분봉 개수 중간값 {nbars[len(nbars) // 2] if nbars else 0} · {time.time() - t0:.0f}초")
    last_day = max((r["last_date"] for r in res if r["last_date"]), default=None)
    print(f"마지막 거래일 {last_day} · {'확정' if closed else '장중(오늘 봉 미완성)'} · "
          f"느슨한 기준(V {LOOSE['vx']}배·+{LOOSE['rise']}%) {len(rows)}줄")

    strict = {tf: [h for h in rows if h["tf"] == tf and h["vx"] >= DEF[tf]["vx"] and h["rise"] >= DEF[tf]["rise"]]
              for tf in ("d", "60", "5")}
    print(f"키움 수식 그대로 — 일봉 {len(strict['d'])} · 60분봉 {len(strict['60'])} · 5분봉 {len(strict['5'])}종목")
    for tf, label in (("d", "일봉 황금봉"), ("60", "60분봉 황금봉"), ("5", "5분봉 황금봉")):
        pick = sorted(strict[tf], key=lambda h: (h["ago"], -h["vx"]))
        print(f"\n=== {label} (거래량 {DEF[tf]['vx']}배↑ · 시가대비 +{DEF[tf]['rise']}%↑) : {len(pick)}종목 ===")
        for h in pick[:20]:
            print(f"{h['name']}({h['code']}) {why(h)} · {h['ago']}봉 전 · 종가 {h['c']:,.0f}원"
                  + (f" (지금 {h['vs']:+.1f}%)" if h.get("vs") is not None else ""))

    out = {"updated_at": now.isoformat(timespec="seconds"), "mode": MODE, "closed": closed,
           "today": f"{today[:4]}-{today[4:6]}-{today[6:]}", "last_day": last_day,
           "def": DEF, "loose": LOOSE, "window": WINDOW, "scanned": len(listing), "errors": len(errs),
           "counts": {tf: sum(1 for h in rows if h["tf"] == tf) for tf in ("d", "60", "5")},
           "strict": {tf: len(strict[tf]) for tf in ("d", "60", "5")},
           "rows": sorted(rows, key=lambda h: (h["tf"] != "d", h["days"] if h["days"] is not None else 99, h["ago"], -h["vx"]))}
    blob = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    if G_FILE:
        DATA.mkdir(parents=True, exist_ok=True)
        (DATA / "golden.json").write_text(blob, encoding="utf-8")
        print(f"\n[저장] data/golden.json {len(rows)}줄 · {len(blob.encode()) / 1024:.0f}KB · {time.time() - t0:.0f}초")
    else:
        print(f"\n[저장] data/golden.json 생략(G_FILE=0) · {len(blob.encode()) / 1024:.0f}KB · {time.time() - t0:.0f}초")
    Path("golden_result.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    if G_MEMBER:
        try:
            import member_store
            member_store.put("golden", out)
        except Exception as e:  # noqa: BLE001
            print(f"[회원 전용 golden 저장] 실패: {e}")



if __name__ == "__main__":
    main()
