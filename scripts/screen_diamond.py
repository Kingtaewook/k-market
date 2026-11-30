"""5분봉 다이아몬드 · 황금 다이아몬드 (태욱 키움 수식, 2026-11-30) — 오늘 신호 검색

[5분봉 다이아몬드]  거래대금 90 · 상승 1.02 · 배수 2
  B = (L+H+O+C)/4 × V / 1억
  B > 90  and  C > O × 1.02  and  V > 직전봉 V × 2  and  O × 1.10 >= C

[황금 다이아몬드 (일봉)]  period 250 · ratio 0.1 · ratio2 0.5
  기준봉 : (V >= 직전 250봉 최대 거래량  또는  V >= 직전 250봉 거래량 합 × 0.1) and 양봉
  눌림봉 : 기준봉 뒤 1~19봉 안, V <= 직전 5봉 지수평균 거래량 × 0.5, C <= 직전 5봉 최저 종가
  신호   : 눌림봉 뒤 1~9봉 안, C > 직전 5봉 최고 종가

데이터: 다이아몬드 = 네이버 1분봉 → 5분봉 (09:00~15:30) / 황금 = 네이버 일봉 (약 1년 4개월)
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

AMT, RISE, MULT = float(os.environ.get("D_AMT", "90")), float(os.environ.get("D_RISE", "1.02")), float(os.environ.get("D_MULT", "2"))
PERIOD, RATIO, RATIO2 = int(os.environ.get("G_PERIOD", "250")), float(os.environ.get("G_RATIO", "0.1")), float(os.environ.get("G_RATIO2", "0.5"))
DAY = os.environ.get("DAY", "")  # 검색할 날 (YYYYMMDD). 비우면 데이터의 마지막 날


def minutes(code):
    t = get(f"https://fchart.stock.naver.com/sise.nhn?symbol={code}&timeframe=minute&count=2200&requestType=0").text
    out = []
    for d in re.findall(r'data="([^"]+)"', t):
        f = d.split("|")
        if len(f) < 6 or f[4] in ("", "null"):
            continue
        c = float(f[4])
        num = lambda x: float(x) if x not in ("", "null") else c  # noqa: E731
        out.append((f[0], num(f[1]), num(f[2]), num(f[3]), c, float(f[5] or 0) if f[5] not in ("", "null") else 0.0))
    return out


def bars5(mins):
    b = {}
    for ts, o, h, l, c, v in sorted(mins):
        hhmm = ts[8:12]
        if not ("0900" <= hhmm <= "1530"):
            continue
        m = int(hhmm[:2]) * 60 + int(hhmm[2:])
        k = ts[:8] + f"{(m // 5) * 5 // 60:02d}{(m // 5) * 5 % 60:02d}"
        if k not in b:
            b[k] = [k, o, h, l, c, v]
        else:
            x = b[k]
            x[2], x[3], x[4], x[5] = max(x[2], h), min(x[3], l), c, x[5] + v
    return [b[k] for k in sorted(b)]


def diamond(bars, day):
    hits = []
    for i in range(1, len(bars)):
        k, O, H, L, C, V = bars[i]
        if k[:8] != day:
            continue
        B = (L + H + O + C) / 4 * V / 1e8
        if B > AMT and C > O * RISE and V > bars[i - 1][5] * MULT and O * 1.10 >= C:
            hits.append({"t": f"{k[8:10]}:{k[10:12]}", "close": C, "chg_bar": round((C / O - 1) * 100, 1), "amt": round(B), "vx": round(V / max(bars[i - 1][5], 1), 1)})
    return hits


def golden(bars, day):
    n = len(bars)
    V = [b[5] for b in bars]
    C = [b[4] for b in bars]
    O = [b[1] for b in bars]
    ema, a = [None] * n, 2 / (5 + 1)
    for i in range(n):
        ema[i] = V[i] if i == 0 else ema[i - 1] + a * (V[i] - ema[i - 1])
    count = [None] * n
    last1 = None
    for i in range(n):
        if i >= PERIOD:
            prev = V[i - PERIOD:i]
            if (V[i] >= max(prev) or V[i] >= sum(prev) * RATIO) and C[i] > O[i]:
                last1 = i
        count[i] = None if last1 is None else i - last1
    last2, base_of, hits = None, None, []
    for i in range(6, n):
        if count[i] is not None and 0 < count[i] < 20 and V[i] <= ema[i - 1] * RATIO2 and C[i] <= min(C[i - 5:i]):
            last2, base_of = i, i - count[i]
        c2 = None if last2 is None else i - last2
        if c2 is not None and 0 < c2 < 10 and C[i] > max(C[i - 5:i]) and bars[i][0][:8] == day:
            k = bars[i][0]
            hits.append({"t": f"{k[4:6]}/{k[6:8]}", "close": C[i], "base": f"{bars[base_of][0][4:6]}/{bars[base_of][0][6:8]}",
                         "pull": f"{bars[last2][0][4:6]}/{bars[last2][0][6:8]}", "vbase": round(V[base_of] / max(1, sum(V[base_of - PERIOD:base_of]) / PERIOD), 1)})
    return hits


GOLDEN_ONLY = os.environ.get("GOLDEN_ONLY") == "1"  # 장 마감 뒤 저장용: 일봉 황금 다이아몬드만


def run(row):
    name, code = row[0], row[1]
    if GOLDEN_ONLY:
        b, day = [], ""
    else:
        try:
            b = bars5(minutes(code))
        except Exception as e:  # noqa: BLE001
            return {"code": code, "name": name, "error": str(e)[:60]}
        if len(b) < 20:
            return None
        day = DAY or b[-1][0][:8]
    g = None
    try:
        rows = [r for r in history(code, days=420) if r.get("close")]
        db = [[r["date"].replace("-", "") + "0000", r["open"], r["high"], r["low"], r["close"], r.get("volume") or 0] for r in rows]
        if len(db) > PERIOD + 5:
            g = golden(db, db[-1][0][:8])
    except Exception as e:  # noqa: BLE001
        print(f"  [일봉] {name} 실패: {e}")
    return {"code": code, "name": name, "nbars": len(b), "day": day, "d": diamond(b, day) if b else [], "g": g}


def save_golden(G):
    """오늘 황금 다이아몬드(일봉)를 Supabase signals 표에 → kis-market 이 요약 알림"""
    import requests
    key = os.environ.get("SUPABASE_SERVICE_KEY")
    if not key or not G:
        print("[황금 저장] 건너뜀", "키 없음" if not key else "신호 없음")
        return
    today = dt.datetime.now(KST).date()
    rows = []
    for r in G:
        h = r["g"][-1]
        if h["t"] != f"{today:%m/%d}":
            continue
        rows.append({"date": today.isoformat(), "kind": "golden", "code": r["code"], "name": r["name"], "price": h["close"],
                     "info": {"base": h["base"], "pull": h["pull"], "vbase": h["vbase"]}})
    if not rows:
        print("[황금 저장] 오늘 날짜 신호 없음")
        return
    p = requests.post("https://unqahkpxfasufcvpbeai.supabase.co/rest/v1/signals?on_conflict=date,kind,code",
                      headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json",
                               "Prefer": "resolution=ignore-duplicates,return=minimal"},
                      data=json.dumps(rows, ensure_ascii=False), timeout=30)
    p.raise_for_status()
    print(f"[황금 저장] signals {len(rows)}종목")


def main():
    t0 = time.time()
    listing = load(DATA / "stocks.json", [])
    with ThreadPoolExecutor(8) as ex:
        res = [r for r in ex.map(run, listing) if r]
    errs = [r for r in res if r.get("error")]
    ok = [r for r in res if not r.get("error")]
    short = [r for r in ok if r.get("g") is None]
    nb = sorted(r["nbars"] for r in ok)
    if GOLDEN_ONLY:
        ok = [r for r in res if not r.get("error")]
    print(f"대상 {len(listing)} · 분봉 받음 {len(ok)} · 오류 {len(errs)} · 5분봉 개수 중간값 {nb[len(nb)//2] if nb else 0} · 황금 계산 불가(봉 부족) {len(short)} · {time.time()-t0:.0f}초")
    if ok:
        print("검색한 날:", ok[0]["day"])
    D = sorted([r for r in ok if r["d"]], key=lambda r: -max(h["amt"] for h in r["d"]))
    G = sorted([r for r in ok if r.get("g")], key=lambda r: -r["g"][-1]["vbase"])
    print(f"\n=== 5분봉 다이아몬드 (B>{AMT:.0f}억 · 봉 +{(RISE-1)*100:.0f}%~+10% · 거래량 {MULT:.0f}배) : {len(D)}종목 ===")
    for r in D:
        print(f"{r['name']}({r['code']}) " + " / ".join(f"{h['t']} {h['close']:,.0f}원 봉+{h['chg_bar']}% {h['amt']}억 x{h['vx']}" for h in r["d"]))
    print(f"\n=== 황금 다이아몬드 (일봉 · {PERIOD}일 · {RATIO} · {RATIO2}) 오늘 신호 : {len(G)}종목 ===")
    for r in G:
        print(f"{r['name']}({r['code']}) " + " / ".join(f"{h['t']} {h['close']:,.0f}원 (기준봉 {h['base']} 거래량 평소의 {h['vbase']}배 → 눌림 {h['pull']})" for h in r["g"]))
    both = sorted({r["name"] for r in D} & {r["name"] for r in G})
    print(f"\n=== 두 신호 모두 : {', '.join(both) or '없음'} ===")
    if os.environ.get("SAVE_SIGNAL") == "1":
        save_golden(G)
    Path("diamond_result.json").write_text(json.dumps({"diamond": D, "golden": G}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
