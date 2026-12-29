"""죠스바 (60분봉) — 음달 「핵심전략」 확정 수식 (2026-12-30 · v58)

태욱님 원문 (키움 60분봉 조건검색식):
    수식이름 죠
    A = ValueWhen(1, 전상(), PreDayHigh());
    B = ValueWhen(1, 전상(), PreDayLow());
    D = CountSince(전상(), Date != Date(1));
    If(D < 100, A - (A - B) * 0.236, 0)

    스 (수식2)   If(D < 100, A - (A - B) * 0.382, 0)
    바 (수식3)   If(D < 100, A - (A - B) * 0.50, 0)
    매도 10%     (If(D < 100, A - (A - B) * 0.236, 0)) * 1.10

해석 (2026-12-30 확정):
  · 전상() = 전일 상한가. KRX 상한가(+30%)는 전일 종가 × 1.30 (호가 단위 반올림)이라
    전일 종가 대비 **종가 상승률 >= 29.5%** 로 근사한다 (LIMIT_UP = 0.295).
  · 상한가가 난 날을 t 라 하면, 그 **다음 거래일**의 60분봉에서 전상() 이 참이고
    PreDayHigh() / PreDayLow() 는 상한가 났던 날 t 의 고가 / 저가다.
    → A = high[t] · B = low[t]  (키움 60분봉의 전상()·PreDayHigh() 와 정확히 같은 값)
  · D = CountSince(전상(), Date != Date(1)) — 상한가 다음 거래일부터 경과한 거래일 수.
    마지막 거래일이 n-1번째, 상한가가 i번째라면 D = (n-1) - i.
    (상한가 다음 날 D=1, 상한가 당일 D=0 — 다음 날부터 수식이 걸린다)  D < 100 인 종목만 남긴다.
  · 종목마다 **가장 최근** 상한가 발생일 하나를 기준으로 한다.
  · 죠·스·바·매도+10% 는 원 단위 정수로 반올림한다.

자료 (모두 이 저장소가 이미 쓰는 공개 자료 + 네이버 공개 일봉)
  · 일봉: 네이버 siseJson — update_data.history(code, days=J_DAYS) (기본 200달력일 ≈ 135거래일)
  · 현재가: data/market_all.json close (기준일) · 장중 정규장이면 data/live.json 우선
  · 1순위 제외: data/warnings.json 의 WARN_EXCL(관리종목·거래정지·단기과열·투자경고·투자위험) + 스팩(스팩/SPAC)
      ※ 점상은 제외하지 않는다 — 상한가 기준봉 자체가 점상한가인 경우가 흔해 제외 취지와 다르다.
  · 종목명·코드: data/stocks.json

저장: data/jawsbar.json
  { as_of, updated_at, title, disclaimer, params, counts, rows }
  rows[] = { code, name, up_date, up_chg(%), up_close, A, B, D,
             jaws, s, bar, target10, cur, gap_pct(현재가 vs 죠, %), status, excl, warn }
  status: "위"(죠 위) · "죠 근처"(죠 ±NEAR) · "죠~스" · "스~바" · "바 이탈"
  rows 정렬: excl 없는 것 먼저 → D 오름차순(최근 상한가 먼저) → |gap_pct| 오름차순 → 코드

실행: python scripts/screen_jawsbar.py
      J_WORKERS=8 J_DAYS=200 python scripts/screen_jawsbar.py     # 조절
      python scripts/screen_jawsbar.py --limit 30                 # 시험용 앞 30종목만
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

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "jawsbar.json"
KST = dt.timezone(dt.timedelta(hours=9))

sys.path.insert(0, str(Path(__file__).parent))
from update_data import history, load  # noqa: E402

# ---------------------------------------------------------------- 확정 수식 파라미터
D_MAX = 100                         # D < 100 (상한가 다음 거래일부터 100거래일 미만)
LIMIT_UP = 0.295                    # 전상(전일 상한가) 근사 — 전일 종가 대비 종가 +29.5% 이상
RATIOS = {"jaws": 0.236, "s": 0.382, "bar": 0.50}   # 되돌림 비율 (죠·스·바)
TARGET_MULT = 1.10                  # 매도 10% = 죠 × 1.10
NEAR = 0.015                        # "죠 근처" 밴드 — 죠 가격 ±1.5% 안
EPS = 1e-9                          # 경계값 부동소수점 오차
WARN_EXCL = ("관리종목", "거래정지", "단기과열", "투자경고", "투자위험")
SPAC_RE = re.compile(r"스팩|spac", re.I)
STATUSES = ("위", "죠 근처", "죠~스", "스~바", "바 이탈")

J_DAYS = int(os.environ.get("J_DAYS", "200"))          # 일봉을 받아 올 기간(달력일)
J_WORKERS = int(os.environ.get("J_WORKERS", "8"))
LIMIT = int(os.environ.get("J_LIMIT", "0"))            # 시험용: 앞에서 몇 종목만


def _num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    f = float(v)
    return f if f == f and abs(f) != float("inf") else None


# ---------------------------------------------------------------- 수식
def find_limit_up(rows):
    """가장 최근 전상(전일 상한가) 발생일을 찾는다.
    rows: 오래된 날 → 최신 [{date, open, high, low, close, volume}] (종가 있는 줄만)
    돌려줌: (index, chg_pct) — 없으면 (None, None)."""
    for i in range(len(rows) - 1, 0, -1):
        pc, c = _num(rows[i - 1].get("close")), _num(rows[i].get("close"))
        if pc and c and pc > 0 and c > 0 and (c / pc - 1) >= LIMIT_UP - EPS:
            return i, round((c / pc - 1) * 100, 2)
    return None, None


def levels(a, b):
    """A = 상한가 날 고가 · B = 상한가 날 저가 → 죠·스·바·매도+10% (원 단위 정수 반올림)."""
    rng = a - b
    jaws = int(round(a - rng * RATIOS["jaws"]))
    s = int(round(a - rng * RATIOS["s"]))
    bar = int(round(a - rng * RATIOS["bar"]))
    target10 = int(round(jaws * TARGET_MULT))
    return {"jaws": jaws, "s": s, "bar": bar, "target10": target10}


def status_of(cur, lv):
    """현재가 위치 — 위 / 죠 근처(±1.5%) / 죠~스 / 스~바 / 바 이탈. 현재가가 없으면 None."""
    cur, jaws, s, bar = _num(cur), _num(lv.get("jaws")), _num(lv.get("s")), _num(lv.get("bar"))
    if cur is None or cur <= 0 or not jaws or jaws <= 0:
        return None
    if abs(cur / jaws - 1) <= NEAR + EPS:
        return "죠 근처"
    if cur > jaws:
        return "위"
    if cur >= s:
        return "죠~스"
    if cur >= bar:
        return "스~바"
    return "바 이탈"


def excl_of(code, name, warn_map, spac_codes=()):
    out = [w for w in (warn_map.get(code) or []) if w in WARN_EXCL]
    if code in spac_codes or SPAC_RE.search(str(name or "")):
        out.append("스팩")
    order = {w: i for i, w in enumerate(list(WARN_EXCL) + ["스팩"])}
    return sorted(set(out), key=lambda x: order.get(x, 99))


def analyze(code, name, rows, cur=None, warn=None, spac=False, as_of=None):
    """한 종목 — 조건(D < 100 인 최근 상한가)에 맞으면 행 dict, 아니면 None.
    rows: 오래된 날 → 최신 일봉. as_of 를 주면 마지막 봉 날짜가 그 날인 종목만(거래정지·상폐·구형 제외)."""
    rows = [r for r in (rows or []) if (_num(r.get("close")) or 0) > 0]
    if len(rows) < 2:
        return None
    if as_of and str(rows[-1].get("date")) != str(as_of):
        return None
    i, chg = find_limit_up(rows)
    if i is None:
        return None
    d = (len(rows) - 1) - i
    if d >= D_MAX:
        return None
    # 거래정지 날은 시·고·저가 0으로 오기도 한다 — 그런 날은 상한가 날이 될 수 없고(A=B=종가로 대체),
    # 전일 종가 비교는 종가가 있는 직전 봉(마지막 거래일 종가)을 쓴다
    a = _num(rows[i].get("high")) or float(rows[i]["close"])
    b = _num(rows[i].get("low")) or float(rows[i]["close"])
    if a <= 0 or b <= 0 or a < b:
        return None
    lv = levels(a, b)
    cur = _num(cur)
    gap = round((cur / lv["jaws"] - 1) * 100, 2) if (cur and cur > 0 and lv["jaws"] > 0) else None
    return {
        "code": code, "name": name,
        "up_date": str(rows[i]["date"]), "up_chg": chg, "up_close": float(rows[i]["close"]),
        "A": a, "B": b, "D": int(d),
        "jaws": lv["jaws"], "s": lv["s"], "bar": lv["bar"], "target10": lv["target10"],
        "cur": cur, "gap_pct": gap, "status": status_of(cur, lv),
        "excl": excl_of(code, name, {code: warn} if warn else {}, {code} if spac else ()),
        "warn": list(warn or []),
    }


def sort_rows(rows):
    return sorted(rows, key=lambda r: (1 if r["excl"] else 0, r["D"],
                                       abs(r["gap_pct"]) if r["gap_pct"] is not None else 999, r["code"]))


def summarize(rows):
    kept = [r for r in rows if not r["excl"]]
    return {
        "total_rows": len(rows),
        "excluded": len(rows) - len(kept),
        "total": len(kept),
        "within10": sum(1 for r in kept if r["D"] <= 10),
        "statuses": {s: sum(1 for r in kept if r["status"] == s) for s in STATUSES},
        "statuses_none": sum(1 for r in kept if r["status"] is None),
    }


# ---------------------------------------------------------------- 수집
def _job(args):
    row, as_of = args
    code, name = str(row[1]), str(row[0])
    try:
        rows = history(code, days=J_DAYS)
    except Exception as e:  # noqa: BLE001
        return code, name, None, str(e)[:60]
    return code, name, rows, None


def build(fetch=True, workers=None, as_of=None, listing=None, quotes=None, warn_map=None,
          spac_codes=None, daily_by_code=None):
    """전 종목을 훑어 data/jawsbar.json 문서를 만든다.
    fetch=False 이거나 daily_by_code 로 일봉을 직접 주면 네트워크를 타지 않는다(테스트용)."""
    listing = listing if listing is not None else (load(DATA / "stocks.json", []) or [])
    listing = [r for r in listing if isinstance(r, list) and len(r) >= 2]
    ma = load(DATA / "market_all.json", {}) or {}
    lv = load(DATA / "live.json", {}) or {}
    wd = load(DATA / "warnings.json", {}) or {}
    warn_map = warn_map if warn_map is not None else (wd.get("w") or {})

    # 현재가: market_all(기준일 종가) 우선, 장중 정규장(live session=regular, 같은 날)이면 live
    quotes = dict(quotes or {})
    if quotes:
        pass
    else:
        fields = [str(f) for f in (ma.get("fields") or [])]
        ci = fields.index("close") if "close" in fields else None
        if ci is not None:
            for c, v in (ma.get("rows") or {}).items():
                if isinstance(v, list) and len(v) > ci and _num(v[ci]) is not None:
                    quotes[str(c)] = float(v[ci])
        live_ok = lv.get("session") == "regular" and str(lv.get("date") or "") == str(ma.get("as_of") or "")
        if live_ok:
            for c, v in (lv.get("rows") or {}).items():
                if isinstance(v, list) and len(v) > 0 and _num(v[0]) is not None:
                    quotes[str(c)] = float(v[0])
    as_of = as_of or ma.get("as_of") or dt.datetime.now(KST).date().isoformat()
    if spac_codes is None:
        spac_codes = {str(r[1]) for r in listing if SPAC_RE.search(str(r[0] or ""))}
    if LIMIT:
        listing = listing[:LIMIT]

    daily = {}
    errs = []
    if daily_by_code is not None:
        daily = daily_by_code
    elif fetch:
        w = workers or J_WORKERS
        with ThreadPoolExecutor(max_workers=w) as ex:
            for code, name, rows, err in ex.map(_job, [(r, as_of) for r in listing]):
                if err:
                    errs.append(f"{name}({code}): {err}")
                elif rows:
                    daily[code] = rows

    rows = []
    for r in listing:
        code, name = str(r[1]), str(r[0])
        res = analyze(code, name, daily.get(code), cur=quotes.get(code),
                      warn=warn_map.get(code), spac=code in spac_codes, as_of=as_of)
        if res is not None:
            rows.append(res)
    rows = sort_rows(rows)
    counts = summarize(rows)
    doc = {
        "as_of": as_of,
        "updated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "title": "죠스바 (60분봉)",
        "formula": "A=ValueWhen(1,전상(),PreDayHigh()) · B=ValueWhen(1,전상(),PreDayLow()) · D=CountSince(전상(),Date!=Date(1)) · If(D<100, A-(A-B)*r, 0) — r=0.236(죠)·0.382(스)·0.50(바), 매도10%=죠×1.10",
        "disclaimer": "전상(전일 상한가)은 전일 종가 대비 +29.5% 이상으로 근사했고 일봉 고·저로 계산한 참고 가격입니다. 매수·매도 권유가 아니에요.",
        "params": {
            "d_max": D_MAX, "limit_up_pct": LIMIT_UP, "ratios": dict(RATIOS), "target_mult": TARGET_MULT,
            "near": NEAR, "warn_excl": list(WARN_EXCL), "spac": "종목명/코드 스팩·SPAC",
            "price_unit": "원 (정수 반올림)",
            "gap_note": "gap_pct = 현재가 / 죠 - 1 (%) · status 밴드: 죠 ±1.5% = 죠 근처",
            "source": "네이버 공개 일봉(siseJson) · data/market_all.json(현재가) · data/warnings.json(제외)",
        },
        "counts": counts,
        "errors": len(errs),
        "rows": rows,
    }
    return doc, errs


def save(doc):
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, OUT)


def report(doc, errs=()):
    c = doc["counts"]
    print(f"[죠스바] {doc['as_of']} 기준 · D<{D_MAX} 상한가 종목 {c['total_rows']} (제외 {c['excluded']}) → 표시 {c['total']} "
          f"· D+10 이내 {c['within10']}")
    print("  상태: " + " · ".join(f"{k} {v}" for k, v in c["statuses"].items()) + f" · 현재가없음 {c['statuses_none']}")
    if errs:
        print(f"  일봉 실패 {len(errs)}: " + "; ".join(errs[:5]))
    for r in [x for x in doc["rows"] if not x["excl"]][:15]:
        st = r["status"] or "-"
        print(f"   D+{r['D']:<3} {r['name']}({r['code']}) 상한가 {r['up_date']} (+{r['up_chg']}%) "
              f"A {r['A']:,.0f} B {r['B']:,.0f} | 죠 {r['jaws']:,} 스 {r['s']:,} 바 {r['bar']:,} 매도10% {r['target10']:,} "
              f"| 현재 {r['cur']:,.0f} ({r['gap_pct']:+.1f}%) {st}")
    print(f"저장: {OUT.relative_to(ROOT)}")


def main():
    t0 = time.time()
    doc, errs = build(fetch=True)
    save(doc)
    report(doc, errs)
    print(f"{time.time() - t0:.0f}초")


if __name__ == "__main__":
    main()
