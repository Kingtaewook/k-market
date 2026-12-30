"""K-Market v60 (2026-12-30) 「내 검색식과 자동 복기」 — 공통 포착·종가 정산 (data/formula_review.json)

새 예약 작업을 만들지 않고 기존 수집 작업 안에서만 돈다.
  - 포착(record): scripts/screen_entry.py 가 entry.json 을 새로 저장할 때 그대로 불러 기록한다.
      · 대상 = 기존 위험 제외·순위를 거친 **홈 후보 최대 3종목** (전 종목 백테스트가 아니다).
      · 화면(assets/app.js topCandidates)과 같은 순서·제외 기준을 그대로 옮긴 것이다.
  - 정산(settle): scripts/update_data.py 장 마감 작업이 전 종목 일봉(hist)과 KOSPI 거래일(sessions)로
      D+1 · D+3 · D+5 거래일 종가를 채운다.
      · 기준일은 지수 일봉이 기록된 거래일만 센다. 그 날짜의 일봉 종가가 없거나 거래량이 0이면 누락(비워 둠).
      · 다른 날짜 가격으로 대신 채우지 않는다. 이후 수집에서 그 날짜 종가가 들어오면 빈칸을 채운다.
  - 보관: 최근 60일. 개인 검색식 이름·설정은 여기에 넣지 않는다(브라우저 localStorage 에만 있음).

data/formula_review.json 구조 (version 1)
  {
    "version": 1,
    "frames": [ { "at": ISO시각, "items": [ 종목 스냅샷 ... ], "skipped": 0 } ... ],   # 시각 오름차순
    "sessions": ["YYYY-MM-DD", ...],        # 지수 일봉 거래일 (오름차순)
    "closes": { "YYYY-MM-DD": { "종목코드": 종가, ... }, ... }
  }
  ※ 각 검색식의 "그날 처음 충족된 시점 1건" 판정과 D+N 통계는 화면 모듈 assets/formula-review.js 가
    이 기록 전체에 조건을 적용해 계산한다 (저장 전 기록에도 나중에 만든 검색식을 적용할 수 있게).

테스트: python3 scripts/test_formula_journal.py
"""
from __future__ import annotations

import datetime as dt
import re
from pathlib import Path

from update_data import DATA, KST, load, save

FORMULA = DATA / "formula_review.json"
VERSION = 1
KEEP_DAYS = 60                      # 보관 최근 60일
HORIZONS = (1, 3, 5)                # D+1 · D+3 · D+5 거래일
ZONE_NEAR = 0.03                    # app.js zoneState 와 같은 값
WARN_EXCL = ("관리종목", "거래정지", "단기과열", "투자경고", "투자위험")   # app.js GOLD_WARN_EXCL
SPAC_RE = re.compile(r"스팩|SPAC", re.I)                                  # app.js GOLD_SPAC_RE
GOLD_DEF = {"d": (6.0, 5.0), "60": (3.0, 2.0), "5": (2.0, 2.0)}          # app.js GOLD_DEF (tf: [vx, rise])
STAT_RANK = {"trigger": 0, "near": 1, "watching": 2, "observe": 3}      # app.js STAT_RANK
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and v not in (float("inf"), float("-inf"))


# ---------------------------------------------------------------- 홈 후보 선정 (assets/app.js 와 같은 규칙)
def zone_state(it):
    """app.js zoneState — 일봉 5·10·20선과 현재가로 reached / near / wait / below / none."""
    m = it.get("daily_ma") or {}
    lines = [m.get(k) for k in ("ma5", "ma10", "ma20") if _num(m.get(k))]
    p = it.get("price")
    if not lines or not _num(p):
        return {"state": "none"}
    top, bottom = max(lines), min(lines)
    if p < bottom:
        return {"state": "below", "gap": p / bottom - 1}
    if p <= top:
        return {"state": "reached"}
    gap = p / top - 1
    return {"state": "near" if p <= top * (1 + ZONE_NEAR) else "wait", "gap": gap}


def entry_view(it):
    """app.js entryView — a_state·b_state 가 있으면 그대로, 없으면 v50 규칙으로 계산."""
    pat = str(it.get("pattern") or "")
    is_a, is_b = "A" in pat, "B" in pat
    m = it.get("daily_ma") or {}
    r = it.get("rsi") or {}
    s = it.get("stoch") or {}
    mc = it.get("macd") or {}
    z = zone_state(it)
    sa, ma = s.get("cross_ago"), mc.get("cross_ago")
    stoch_recent = s.get("recent") is True or (_num(sa) and sa <= 2)
    macd_recent = mc.get("recent") is True or (_num(ma) and ma <= 2)
    both_cross = bool(stoch_recent and macd_recent and _num(sa) and _num(ma) and abs(sa - ma) <= 2)
    rsi_touch = r.get("touch") is True or (_num(r.get("rsi_min")) and r["rsi_min"] <= 30)
    below = m.get("below_ma20") is True or z["state"] == "below"

    a = it.get("a_state") if isinstance(it.get("a_state"), str) else None
    if a is None:
        if not is_a:
            a = "none"
        elif it.get("status") == "broken" or it.get("broken") is True or below or (_num(it.get("last_close")) and _num(m.get("ma20")) and it["last_close"] < m["ma20"]):
            a = "broken"
        elif rsi_touch and both_cross:
            a = "trigger"
        elif rsi_touch or stoch_recent or macd_recent:
            a = "near"
        else:
            a = "watching"
    b = it.get("b_state") if isinstance(it.get("b_state"), str) else None
    if b is None:
        if not below:
            b = "none"
        elif rsi_touch and both_cross:
            b = "trigger"
        elif rsi_touch:
            b = "near"
        else:
            b = "watching" if is_b else "none"
    observe = b in ("trigger", "near", "watching")
    stat = a if a != "none" else ("observe" if observe else "none")
    return {"a": a, "b": b, "stat": stat, "broken": a == "broken", "observe": observe, "z": z["state"]}


def _golden_by_code(golden):
    """app.js goldByCode — golden.json 줄 중 황금봉 수식(종목별 tf 기준)을 넘는 줄만 골라 둔다."""
    out = {}
    for h in (golden or {}).get("rows") or []:
        d = GOLD_DEF.get(h.get("tf"))
        if not d or not _num(h.get("vx")) or not _num(h.get("rise")):
            continue
        if h["vx"] >= d[0] - 1e-9 and h["rise"] >= d[1] - 1e-9:
            out.setdefault(h.get("code"), []).append(h)
    return out


def _amount_by_code(market_all):
    fields = (market_all or {}).get("fields") or []
    rows = (market_all or {}).get("rows") or {}
    if "amount" not in fields:
        return {}
    i = fields.index("amount")
    return {c: v[i] for c, v in rows.items() if isinstance(v, list) and len(v) > i}


def candidate_meta(code, name, warnings, golden_by_code, amount_by_code):
    """app.js entryMeta — 위험(1순위) 제외 태그와 당일 거래대금."""
    excl = [t for t in (warnings.get(code) or []) if t in WARN_EXCL]
    if SPAC_RE.search(str(name or "")):
        excl.append("스팩")
    rows = golden_by_code.get(code) or []
    if any(h.get("jeomsang") is True for h in rows):
        excl.append("점상")
    day_amt = next((h.get("day_amt") for h in rows if _num(h.get("day_amt"))), None)
    if day_amt is None and _num(amount_by_code.get(code)):
        day_amt = amount_by_code[code]
    return {"excl": list(dict.fromkeys(excl)), "dayAmt": day_amt}


def top_candidates(entry, warnings=None, golden=None, market_all=None, limit=3):
    """홈 후보 최대 3종목 — app.js topCandidates(3) 와 같은 제외·순서.
    A 이탈(broken)·3선 하단 이탈(below) 제외 → 위험 태그(1순위) 제외 → 타점→근접→대기→과매도 관찰 순 →
    같으면 3선 근접도(작을수록 가까움) → 거래대금 큰 순 → 상승률 큰 순."""
    warnings = warnings if warnings is not None else ((load(DATA / "warnings.json", {}) or {}).get("w") or {})
    golden = golden if golden is not None else (load(DATA / "golden.json", {}) or {})
    market_all = market_all if market_all is not None else (load(DATA / "market_all.json", {}) or {})
    gbc, amt_by = _golden_by_code(golden), _amount_by_code(market_all)
    out = []
    for it in (entry or {}).get("items") or []:
        v, z = entry_view(it), zone_state(it)
        if v["broken"] or z["state"] == "below":
            continue
        meta = candidate_meta(it.get("code"), it.get("name"), warnings, gbc, amt_by)
        if meta["excl"]:
            continue
        sr = STAT_RANK.get(v["stat"])
        if sr is None:
            continue
        zd = 0 if z["state"] == "reached" else (max(0, z["gap"]) if _num(z.get("gap")) else 9)
        amt = meta["dayAmt"] if _num(meta["dayAmt"]) else -1
        rise = it.get("rise") if _num(it.get("rise")) else -999
        out.append((sr, zd, -amt, -rise, it))
    out.sort(key=lambda x: (x[0], x[1], x[2], x[3]))
    return [x[4] for x in out[:limit]]


def slim_item(it, quote_at=None):
    """프레임에 넣을 판정 입력값만 남긴다 (화면 conditions.js evaluateItem 이 읽는 필드)."""
    g = it.get("gold_bar")
    gold = None
    if isinstance(g, dict):
        gold = {k: g.get(k) for k in ("date", "time", "vx", "rise", "high", "low", "close", "open", "pos", "band", "above_all", "in_band", "ma_at_gold") if k in g}
    m = it.get("daily_ma") or {}
    pb = it.get("pullback") or {}
    r = it.get("rsi") or {}
    s = it.get("stoch") or {}
    mc = it.get("macd") or {}
    out = {
        "code": it.get("code"), "name": it.get("name"), "price": it.get("price"), "status": it.get("status"),
        "last_bar": it.get("last_bar"), "last_close": it.get("last_close"),
        "a_broken": bool(it.get("a_broken", it.get("broken", False))),
        "gold_bar": gold,
        "daily_ma": {k: m.get(k) for k in ("ma5", "ma10", "ma20", "below_ma20") if k in m},
        "pullback": {k: pb[k] for k in ("between_5_10", "below_ma20", "ma5", "ma10", "ma20") if k in pb},
        "rsi": {k: r.get(k) for k in ("value", "rsi_min", "min_ago", "period", "strict_hit", "strict_threshold", "touch_bars") if k in r},
        "stoch": {k: s.get(k) for k in ("cross_ago", "recent") if k in s},
        "macd": {k: mc.get(k) for k in ("cross_ago", "recent") if k in mc},
    }
    for k in ("last_minute", "prev_minute", "bar_complete"):
        if k in it:
            out[k] = it[k]
    if quote_at:
        out["quote_at"] = quote_at
    return out


def build_frame(entry, warnings=None, golden=None, market_all=None, quote_at=None):
    """그 시점의 홈 후보 스냅샷. quote_at(시세 기준 시각)의 날짜가 포착일과 다르면 그 후보는 시점 불일치로 뺀다."""
    day = str((entry or {}).get("as_of") or "")[:10]
    items, skipped = [], 0
    for it in top_candidates(entry, warnings, golden, market_all, 3):
        if quote_at and str(quote_at)[:10] != day:
            skipped += 1
            continue
        items.append(slim_item(it, quote_at))
    return {"at": entry.get("as_of"), "items": items, "skipped": skipped}


# ---------------------------------------------------------------- 저장소
def _empty_log():
    return {"version": VERSION, "frames": [], "sessions": [], "closes": {}}


def _load_log(path=None):
    log = load(path or FORMULA, None)
    if (not isinstance(log, dict) or log.get("version") != VERSION or not isinstance(log.get("frames"), list)
            or not isinstance(log.get("sessions"), list) or not isinstance(log.get("closes"), dict)):
        return _empty_log()
    return log


def prune(log, today):
    """최근 60일 보관 — 더 오래된 프레임과 그 뒤에만 쓰이는 거래일·종가를 지운다."""
    try:
        ref = dt.date.fromisoformat(str(today)[:10])
    except ValueError:
        return log
    cutoff = (ref - dt.timedelta(days=KEEP_DAYS)).isoformat()
    log["frames"] = [f for f in log["frames"] if str(f.get("at") or "")[:10] >= cutoff]
    log["sessions"] = sorted({d for d in log["sessions"] if isinstance(d, str) and DATE_RE.match(d) and d >= cutoff})
    codes = {it.get("code") for f in log["frames"] for it in (f.get("items") or []) if it.get("code")}
    closes = {}
    for d, m in (log.get("closes") or {}).items():
        if not isinstance(d, str) or d < cutoff or not isinstance(m, dict):
            continue
        kept = {c: v for c, v in m.items() if c in codes and _num(v)}
        if kept:
            closes[d] = kept
    log["closes"] = closes
    return log


def record(entry, live=None, warnings=None, golden=None, market_all=None, path=None, now=None):
    """entry.json 을 새로 저장할 때 그 시점의 홈 후보를 formula_review.json 에 남긴다.
    같은 시각(as_of)은 한 번만. 개인 검색식 이름은 여기 들어오지 않는다."""
    path = Path(path) if path else FORMULA
    if not entry or not entry.get("as_of"):
        return None
    log = _load_log(path)
    at = str(entry["as_of"])
    if any(f.get("at") == at for f in log["frames"]):
        return log
    quote_at = (live or {}).get("updated_at") or None
    frame = build_frame(entry, warnings, golden, market_all, quote_at)
    log["frames"].append(frame)
    log["frames"].sort(key=lambda f: str(f.get("at") or ""))
    prune(log, at[:10])
    save(path, log, compact=True)
    return log


def settle(hist=None, sessions=None, path=None, now=None):
    """장 마감 작업 — 지수 거래일(sessions)로 D+1·D+3·D+5 기준일을 잡고,
    그 날짜의 종목 일봉 종가(거래량 > 0)가 있으면 closes 에 채운다. 없으면 비워 둔다(누락).
    다음 수집에서 그 날짜 종가가 들어오면 그때 채워진다."""
    path = Path(path) if path else FORMULA
    log = _load_log(path)
    iso = sorted({d for d in list(log.get("sessions") or []) + list(sessions or [])
                  if isinstance(d, str) and DATE_RE.match(d)})
    log["sessions"] = iso
    if hist:
        index = {d: i for i, d in enumerate(iso)}
        cache = {}

        def row_on(code, day):
            if code not in cache:
                cache[code] = {str(r.get("date")): r for r in (hist.get(code) or []) if isinstance(r, dict)}
            return cache[code].get(day)

        closes = log["closes"]
        for f in log["frames"]:
            day = str(f.get("at") or "")[:10]
            i = index.get(day)
            if i is None:
                continue
            for h in HORIZONS:
                j = i + h
                if j >= len(iso):
                    continue
                target = iso[j]
                for it in f.get("items") or []:
                    code = it.get("code")
                    if not code:
                        continue
                    row = row_on(code, target)
                    if not row:
                        continue
                    close, vol = row.get("close"), row.get("volume")
                    if _num(close) and close > 0 and _num(vol) and vol > 0:
                        closes.setdefault(target, {})[code] = round(float(close), 2)
    if now is not None:
        today = now.date().isoformat() if isinstance(now, dt.datetime) else str(now)[:10]
    else:
        today = iso[-1] if iso else dt.datetime.now(KST).date().isoformat()
    prune(log, today)
    save(path, log, compact=True)
    return log
