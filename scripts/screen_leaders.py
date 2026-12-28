"""주도주 근사 필터 (v55 · 2026-12-28) — 음봉의달인 「오늘의 주도주 검색식」 5일치 캡처에서 유추한 근사 기준.

이 필터는 외부(음봉의달인)의 공식 수식이 아니라, 12/21·22·23·24·28 캡처에 보인 종목·등락률·거래대금 흐름을
바탕으로 K-Market 이 이미 받고 있는 공개 자료만으로 다시 계산한 **근사** 다.
화면에는 "주도주 근사 필터 (유추 기반)" 으로 표기하고, 실제 외부 수식과는 다를 수 있다고 안내한다.

네 가지 근사 조건 (동시 충족 점수 0~4):
  1) shoot   슈팅 근사        당일 등락률 >= +12%  AND  당일 거래대금 >= 500억
  2) big     대량 거래 근사   당일 거래대금 >= 1,000억
  3) buyvent 돌파·보이벤토 근사
              최근 20거래일 안에 키움 일봉 황금봉(거래량 6배·시가대비 +5%↑) 흔적  AND
              볼린저밴드(20일·2배) 상단 돌파(종가 >= 상단) 또는 근접(상단 -3% 안)
              — 일봉 종가 시계열이 확보될 때만 판정한다. 못 받으면 false (추측값을 넣지 않는다).
  4) early   초입 눌림 근사   (등락률 +5% ~ +15%  AND  당일 거래대금 >= 500억)
                              또는 60분봉 타점(entry.json)의 3선 구간이 reached(도달)/near(근접)

자료 (모두 이 저장소의 공개 data/*.json + 네이버 공개 일봉 API):
  - data/live.json (장 마감 시세: 종가·등락률·거래대금) → 없으면 data/market_all.json
  - data/golden.json (일봉 황금봉 흔적 · 점상 여부 · 1,000억↑)
  - data/warnings.json (관리종목·투자경고·단기과열·투자위험 등 1순위 제외)
  - data/entry.json (60분봉 매수 타점의 3선 도달/근접 상태)
  - 볼린저밴드 20일·2배: 일봉 황금봉 흔적이 있는 종목만 네이버 공개 일봉(siseJson)으로 전일까지 19개 종가를 받아
    오늘 종가(live/market_all)와 합쳐 20개로 계산. 실패한 종목은 bb=null → buyvent=false.

출력: data/leaders.json  (화면은 이 파일만 읽어 필터 바·점수 배지·태그를 그린다)

실행: python scripts/screen_leaders.py
"""
from __future__ import annotations

import datetime as dt
import json
import math
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
KST = dt.timezone(dt.timedelta(hours=9))
OUT = DATA / "leaders.json"

# ---- 근사 기준 (화면의 「기준」 안내와 같은 값) ----
SHOOT_CHG = 12.0                 # %  (당일 등락률, 전일 종가 대비)
SHOOT_AMT = 500 * 100_000_000    # 500억 원
BIG_AMT = 1000 * 100_000_000     # 1,000억 원
EARLY_CHG_LO, EARLY_CHG_HI = 5.0, 15.0
EARLY_AMT = 500 * 100_000_000    # 500억 원
BB_N, BB_K = 20, 2.0
BB_NEAR = 0.03                   # 밴드 상단 3% 안 = 근접 (앱의 ZONE_NEAR=3% 와 같은 값)
GOLD_DAYS = 20                   # 최근 20거래일 안 일봉 황금봉 흔적
GOLD_D_VX, GOLD_D_RISE = 6.0, 5.0   # 키움 일봉 황금봉 기준 (golden.json def.d 와 같은 값)

WARN_EXCL = ["관리종목", "거래정지", "단기과열", "투자경고", "투자위험"]
SPAC_RE = ("스팩", "SPAC")
ZONE_NEAR = 0.03                 # 60분봉 타점존 「근접」 — app.js zoneState 와 같은 값
MINUTE_NAVER = "https://api.finance.naver.com/siseJson.naver"


def load(name, default):
    p = DATA / name
    try:
        with p.open(encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


# ---------------------------------------------------------------- 시세 (등락률·거래대금)
def quotes(as_of):
    """종목코드 → (close, chg(비율), amount(원)). live.json 우선, 없으면 market_all.json."""
    out = {}
    ma = load("market_all.json", {})
    fields = ma.get("fields") or []
    try:
        ic, ich, ia = fields.index("close"), fields.index("chg"), fields.index("amount")
    except ValueError:
        ic = ich = ia = None
    if ic is not None:
        for c, v in (ma.get("rows") or {}).items():
            if isinstance(v, list) and len(v) > max(ic, ich, ia):
                out[str(c)] = (num(v[ic]), num(v[ich]), num(v[ia]))
    live = load("live.json", {})
    if live.get("date") == as_of or not live.get("date"):
        for c, v in (live.get("rows") or {}).items():
            if isinstance(v, list) and len(v) >= 3 and num(v[0]) is not None:
                out[str(c)] = (num(v[0]), num(v[1]), num(v[2]))
    return out


# ---------------------------------------------------------------- 1순위 제외
def exclusions(code, name, warns, jeomsang_codes):
    out = [w for w in (warns.get(code) or []) if w in WARN_EXCL]
    up = str(name or "").upper()
    if "스팩" in up or "SPAC" in up:
        out.append("스팩")
    if code in jeomsang_codes:
        out.append("점상")
    # 순서 고정
    order = {w: i for i, w in enumerate(["관리종목", "거래정지", "단기과열", "투자경고", "투자위험", "스팩", "점상"])}
    return sorted(set(out), key=lambda x: order.get(x, 99))


# ---------------------------------------------------------------- 일봉 황금봉 흔적
def daily_golden_traces(golden):
    """종목코드 → {days, vx, rise, date} — 최근 20거래일 안 키움 일봉 황금봉 중 가장 최근(같은 날이면 거래량 배수 큰) 것."""
    gdef = ((golden.get("def") or {}).get("d") or {})
    vx_min = num(gdef.get("vx")) or GOLD_D_VX
    rise_min = num(gdef.get("rise")) or GOLD_D_RISE
    win = (golden.get("window") or {}).get("d") or GOLD_DAYS
    win = min(int(win), GOLD_DAYS)
    best = {}
    jeom_today = set()
    for h in golden.get("rows") or []:
        if h.get("tf") != "d" or not h.get("code"):
            continue
        code = str(h["code"])
        days = num(h.get("days"))
        if h.get("jeomsang") is True and days == 0:
            jeom_today.add(code)
        if days is None or days > win:
            continue
        vx, rise = num(h.get("vx")), num(h.get("rise"))
        if vx is None or rise is None or vx < vx_min or rise < rise_min:
            continue
        cur = best.get(code)
        cand = {"days": int(days), "vx": round(vx, 2), "rise": round(rise, 2), "date": h.get("date") or h.get("bar")}
        if (cur is None or cand["days"] < cur["days"]
                or (cand["days"] == cur["days"] and cand["vx"] > cur["vx"])):
            best[code] = cand
    return best, jeom_today


# ---------------------------------------------------------------- 60분봉 타점존 (entry.json)
def zone_state(it):
    """app.js zoneState 와 같은 규칙 — below → reached → near(상단 +3% 안) → wait."""
    m = it.get("daily_ma") or {}
    lines = [num(m.get("ma5")), num(m.get("ma10")), num(m.get("ma20"))]
    lines = [x for x in lines if x is not None]
    p = num(it.get("price"))
    if not lines or p is None:
        return "none"
    top, bot = max(lines), min(lines)
    if p < bot:
        return "below"
    if p <= top:
        return "reached"
    return "near" if p <= top * (1 + ZONE_NEAR) else "wait"


def entry_zones(entry):
    """종목코드 → 'reached' | 'near' — A 이탈(broken) 종목은 빼고."""
    out = {}
    for it in entry.get("items") or []:
        code = str(it.get("code") or "")
        if not code:
            continue
        if it.get("broken") is True or it.get("status") == "broken" or it.get("a_state") == "broken":
            continue
        st = zone_state(it)
        if st in ("reached", "near"):
            out[code] = st
    return out


# ---------------------------------------------------------------- 볼린저밴드 (20일 · 2배)
def naver_daily_closes(code, as_of, days=120):
    """네이버 공개 일봉(siseJson) — as_of 이전 거래일들의 종가만(오늘 행은 NXT 가 섞여 있어 쓰지 않는다)."""
    end = dt.date.fromisoformat(as_of)
    start = end - dt.timedelta(days=days)
    url = (f"{MINUTE_NAVER}?symbol={code}&requestType=1"
           f"&startTime={start.strftime('%Y%m%d')}&endTime={end.strftime('%Y%m%d')}&timeframe=day")
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (k-market screen_leaders)"})
            txt = urllib.request.urlopen(req, timeout=12).read().decode("utf-8", "ignore").strip()
            rows = json.loads(txt.replace("'", '"'))
            out = []
            for r in rows[1:]:
                if not isinstance(r, list) or len(r) < 6:
                    continue
                d = str(r[0])
                iso = f"{d[:4]}-{d[4:6]}-{d[6:8]}"
                close = num(float(r[4])) if r[4] not in (None, "") else None
                if close and close > 0 and iso < as_of:
                    out.append((iso, close))
            return out
        except Exception:
            if attempt == 0:
                time.sleep(0.4)
    return None


def bollinger(prev_closes, today_close):
    """전일까지 19개 + 오늘 종가 = 20개. 모집단 표준편차(÷20) · 상단 = 평균 + 2σ."""
    if len(prev_closes) < BB_N - 1 or today_close is None or today_close <= 0:
        return None
    w = list(prev_closes[-(BB_N - 1):]) + [today_close]
    if len(w) < BB_N:
        return None
    ma = sum(w) / BB_N
    sd = math.sqrt(sum((x - ma) ** 2 for x in w) / BB_N)
    upper = ma + BB_K * sd
    lower = ma - BB_K * sd
    if upper <= 0:
        return None
    gap = today_close / upper - 1
    state = "break" if gap >= 0 else ("near" if gap >= -BB_NEAR else None)
    return {"ma20": round(ma, 1), "upper": round(upper, 1), "sd": round(sd, 1),
            "gap": round(gap, 4), "state": state}


# ---------------------------------------------------------------- main
def build(fetch=True, workers=8):
    golden = load("golden.json", {})
    market_all = load("market_all.json", {})
    as_of = golden.get("today") or market_all.get("as_of") or dt.datetime.now(KST).date().isoformat()
    q = quotes(as_of)
    warns = (load("warnings.json", {}) or {}).get("w") or {}
    entry = load("entry.json", {}) or {}
    stocks = load("stocks.json", []) or []
    name_of = {str(r[1]): str(r[0]) for r in stocks if isinstance(r, list) and len(r) >= 2}

    traces, jeom_today = daily_golden_traces(golden)
    ezones = entry_zones(entry)

    # 볼린저: 일봉 황금봉 흔적이 있는 종목만 (그 외는 buyvent 가 성립할 수 없음)
    bb_codes = sorted(traces)
    bb_map, bb_fail = {}, []
    if fetch and bb_codes:
        def job(c):
            return c, naver_daily_closes(c, as_of)
        with ThreadPoolExecutor(max_workers=workers) as ex:
            for c, rows in ex.map(job, bb_codes):
                prev = [x[1] for x in (rows or [])]
                tclose = (q.get(c) or (None,))[0]
                b = bollinger(prev, tclose) if rows is not None else None
                if b is None:
                    bb_fail.append(c)
                else:
                    bb_map[c] = b

    # 후보: 오늘 등락률·거래대금이 있는 종목 + 60분봉 타점존에 걸린 종목
    codes = set(q.keys())
    for c in traces:
        if c in q:
            codes.add(c)
    for c in ezones:
        if c in q:
            codes.add(c)

    rows = []
    for code in codes:
        close, chg, amt = q.get(code) or (None, None, None)
        if chg is None and amt is None and code not in ezones and code not in traces:
            continue
        name = name_of.get(code) or code
        chg_pct = chg * 100 if chg is not None else None
        amt = amt or 0
        exc = exclusions(code, name, warns, jeom_today)
        gd = traces.get(code)
        bb = bb_map.get(code)
        ez = ezones.get(code)

        shoot = chg_pct is not None and chg_pct >= SHOOT_CHG and amt >= SHOOT_AMT
        big = amt >= BIG_AMT
        buyvent = bool(gd and bb and bb.get("state") in ("break", "near"))
        early_chg_amt = (chg_pct is not None and EARLY_CHG_LO <= chg_pct <= EARLY_CHG_HI and amt >= EARLY_AMT)
        early_entry = ez in ("reached", "near")
        early = bool(early_chg_amt or early_entry)

        conds = [k for k, ok in (("shoot", shoot), ("big", big), ("buyvent", buyvent), ("early", early)) if ok]
        score = len(conds)
        if score == 0:
            continue
        early_src = []
        if early_chg_amt:
            early_src.append("chg+amt")
        if early_entry:
            early_src.append(f"entry:{ez}")
        rows.append({
            "code": code, "name": name,
            "close": close, "chg": round(chg_pct, 2) if chg_pct is not None else None,
            "amt": int(round(amt)),
            "score": score, "c": conds,
            "excl": exc, "warn": warns.get(code) or [],
            "gd": gd, "bb": bb, "early_src": early_src,
            "entry_zone": ez,
        })

    rows.sort(key=lambda r: (-r["score"], 0 if r["c"].count("big") else 1,
                             -(r["amt"] or 0), -(r["chg"] or -999)))

    kept = [r for r in rows if not r["excl"]]
    counts = {
        "total_rows": len(rows),
        "excluded": len(rows) - len(kept),
        "total": len(kept),
        "shoot": sum(1 for r in kept if "shoot" in r["c"]),
        "big": sum(1 for r in kept if "big" in r["c"]),
        "buyvent": sum(1 for r in kept if "buyvent" in r["c"]),
        "early": sum(1 for r in kept if "early" in r["c"]),
        "two_plus": sum(1 for r in kept if r["score"] >= 2),
        "rec": sum(1 for r in kept if "big" in r["c"] and r["score"] >= 2),
    }
    doc = {
        "as_of": as_of,
        "updated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "title": "주도주 근사 필터 (유추 기반)",
        "disclaimer": "캡처 흐름을 바탕으로 만든 근사 기준이며 실제 외부 수식과는 다를 수 있습니다.",
        "params": {
            "shoot_chg": SHOOT_CHG, "shoot_amt": SHOOT_AMT, "big_amt": BIG_AMT,
            "early_chg": [EARLY_CHG_LO, EARLY_CHG_HI], "early_amt": EARLY_AMT,
            "bb_n": BB_N, "bb_k": BB_K, "bb_near": BB_NEAR,
            "gold_days": min(int((golden.get("window") or {}).get("d") or GOLD_DAYS), GOLD_DAYS),
            "gold_vx": (golden.get("def") or {}).get("d", {}).get("vx", GOLD_D_VX),
            "gold_rise": (golden.get("def") or {}).get("d", {}).get("rise", GOLD_D_RISE),
            "entry_zone_near": ZONE_NEAR,
            "warn_excl": WARN_EXCL,
        },
        "counts": counts,
        "bb": {"codes": len(bb_codes), "ok": len(bb_map), "fail": len(bb_fail)},
        "rows": rows,
    }
    return doc


def save(doc):
    with OUT.open("w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))


def report(doc):
    c = doc["counts"]
    print(f"[주도주 근사] {doc['as_of']} 기준 · 후보 {c['total_rows']}종목(제외 {c['excluded']}) → 표시 {c['total']}")
    print(f"  슈팅 {c['shoot']} · 1,000억↑ {c['big']} · 보이벤토 {c['buyvent']} · 초입 눌림 {c['early']} · 2개+ {c['two_plus']} · 추천(1,000억↑·2+) {c['rec']}")
    print(f"  볼린저: 일봉 황금봉 흔적 {doc['bb']['codes']}종목 조회 · 성공 {doc['bb']['ok']} · 실패 {doc['bb']['fail']}")
    for r in doc["rows"][:15]:
        print(f"   {r['score']}/4 {r['name']}({r['code']}) {r['chg']:+.2f}% {r['amt']/1e8:,.0f}억 {','.join(r['c'])}"
              + (f" BB {r['bb']['gap']*100:+.1f}%" if r.get("bb") else "")
              + (f" [제외:{'·'.join(r['excl'])}]" if r["excl"] else ""))
    print(f"저장: {OUT.relative_to(ROOT)}")


def main():
    fetch = "--no-fetch" not in sys.argv
    doc = build(fetch=fetch)
    save(doc)
    report(doc)


if __name__ == "__main__":
    main()
