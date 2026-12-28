"""「5·10일선 눌림 | K-Market 모의」 (v56 · 2026-12-28 지시서 · 모의 검증용)

전날(거래일 D) 강했던 종목을 골라, 다음 거래일(D+1)의 정규장 60분봉 세 개(P→Q→R)로
'눌림 → 반등 확인 → 되돌림 한 번'을 확인하는 **모의 규칙**이다. 실제 주문·추가매수·신용·자동주문 없음.

■ 1) 장 마감 후 D 명단 고정 (data/leaders.json → data/pullback.json)
   - data/leaders.json 행 중 excl 빈 배열 · c 에 buyvent · gd 유효 · bb.state == "break" · amt >= 500억
   - D 정규장 일봉 종가 T 로 SMA5(B1) · SMA10(B2) · SMA20(B3) 계산 → T > B1 > B2 > B3
   - 주봉 5주선: data/companies/{code}.json history_w 의 **완료 주만**(진행 중인 주 제외)으로
     직전 두 완료 주의 5주 평균을 비교해 최근 값이 더 높아야 함 (최소 6개 완료 주)
   - 통과 종목만 candidates. bb.state == "near" 는 near 요약으로, 나머지 탈락은 rejected 로 접어 둔다.
   - D 고정값(T·B1·B2·B3·5주선·거래대금·원천 시각)은 야간 시세·다음 날 일봉으로 덮어쓰지 않는다.
     (leaders.json as_of 가 더 새로워질 때만 새 D 를 만든다)

■ 2) D+1 정규장 60분봉 P → Q → R (실제 OHLC)
   - 네이버 증권 모바일 분봉 API(api.stock.naver.com/chart/domestic/item/{code}/minute)의
     실제 시·고·저·종(openPrice·highPrice·lowPrice·currentPrice)을 쓴다. ohlc_quality = "actual".
     (fchart 1분봉은 f[1]·f[2]·f[3] 이 모두 null 이라 실제 OHLC 가 없다 → 예비 경로는 "approx")
   - 60분봉은 09:00·10:00·…·14:00 시작 봉(정규장 온전한 60분)만 P·Q·R 로 쓴다.
     각 봉에 start_ts · end_ts(=시작+60분) · is_complete(fetched_at >= end_ts) · short(15:00~15:30) 를 기록.
     14:22 처럼 end_ts 전에 읽은 봉(is_complete=False)은 판정에 절대 쓰지 않는다.
   - 진입 전 완성봉 종가 < B2(10일선) → 제외. P: 첫 C<O 이고 B2<=C<=B1 인 완성봉. E=P.high, S=P.low. E==S 제외.
     Q: P 바로 다음 완성봉이 C>O · C>E · L>S · H<T · T>E>S · (T-E) >= 2*(E-S). 하나라도 실패하면 종료.
     R: Q 바로 다음 완성봉 하나만. E<=O<T 이고 L<E 이면 E 에 가상 1주. 딱 E 에 닿기만 하면 미체결.
   - 자료 공백(봉 누락)을 건너뛰어 두 봉을 이어 붙이지 않는다 → 자료 부족.
   - R 이 끝나기 전에는 최종 체결을 확정하지 않는다. R 이 지난 뒤의 판정은 "과거 복기"로만 표시.

■ 3) 모의 종료 (미체결 · 보유 · 목표 · 손실 · 기간 종료 · 미결)
   - 진입(R) 봉: L<=S → 손실(S). L>S 이고 C>=T 인 경우에만 진입봉 목표 달성 인정(별도 표시 entry_bar_target).
     H>=T 여도 C<T 면 목표로 치지 않는다.
   - 이후 완성봉: 시가 < S → 그 시가로 손실(갭하락) · 시가 > T → T 로 목표(갭상승은 T 제한).
     봉 안에서 S·T 가 함께 닿으면 1분봉(더 짧은 주기)으로 순서를 먼저 확인, 같은 분이면 S 우선.
   - 아무 쪽도 닿지 않으면 진입일을 포함한 3번째 거래일 정규장 종가로 기간 종료.
     거래정지·자료 누락으로 청산을 확인할 수 없으면 미결.
   - 매수·매도 비용/세금 근거값이 없으므로 "비용 미반영". ohlc_quality != actual 인 기록은 모의 통계에서 뺀다.
   - 중복 방지 키: {code}_{D_date}_{P_ts}_{Q_ts}_{R_ts} (ts = YYYYMMDDHHMM)

■ 자동 실행 연결 (실패해도 기존 갱신은 절대 깨지지 않게 호출부에서 try/except)
   - 장중: scripts/live_update.py → collect_and_save_if_stale(now)
       45분 쿨다운을 쓰되, 60분봉 마감 직후(정시+2분 뒤 첫 호출) 새 봉이 아직 안 찍혔으면
       쿨다운을 무시하고 즉시 스캔한다 (D 후보 소수라 API 부담 없음).
   - 장 마감: scripts/update_data.py(close) · scripts/screen_golden.py(close, leaders 저장 뒤)
       → collect_and_save_if_stale(now, force=True)

저장: data/pullback.json
실행: python scripts/pullback510.py
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from update_data import DATA, KST, get, load, save  # noqa: E402
from review import is_trading  # noqa: E402
from codes import is_stock_code, normalize_code  # noqa: E402  (v57: 영문 혼합 종목코드 0015S0 등)

OUT = DATA / "pullback.json"
TITLE = "5·10일선 눌림 | K-Market 모의"
DISCLAIMER = ("보이벤토·주봉 핫핑크·128 원식은 미확인이며, 500억·이평 정렬·5주선 기울기·손익비 2배·보유 3거래일은 "
              "검증용 가설입니다. 수익성 미검증 · 비용 미반영 · 실제 주문/추가매수/신용/자동주문 미지원.")

# ---------------------------------------------------------------- 기준 (검증용 가설 — 숫자를 바꿀 때 여기만)
AMT_MIN = 50_000_000_000          # 당일 거래대금 500억 원 이상
RR_MIN = 2.0                      # (T-E) >= 2 * (E-S) — 비용 차감 전
HOLD_DAYS = 3                     # 진입일 포함 3거래일 정규장 종가 종료
COOLDOWN_MIN = 45                 # live_update 재스캔 간격 (분)
BAR_CLOSE_AFTER_MIN = 2           # 60분봉 마감(정시) 직후 2분부터 새 봉으로 인정
W5_WEEKS = 5                      # 5주선
W5_MIN_WEEKS = 6                  # 직전·최근 두 완료 주의 5주 평균 → 최소 6개 완료 주
FULL_SLOTS = (9, 10, 11, 12, 13, 14)   # 정규장 온전한 60분봉 시작 시(09:00 ~ 14:00)
SHORT_SLOT = 15                   # 장 끝 짧은 봉 (15:00~15:30) — P·Q·R 금지, 종료 감시만
WARN_EXCL = ["관리종목", "거래정지", "단기과열", "투자경고", "투자위험"]

NAVER_MINUTE_API = "https://api.stock.naver.com/chart/domestic/item/{code}/minute?minuteCount={count}"
FCHART_MINUTE = ("https://fchart.stock.naver.com/sise.nhn?symbol={code}&timeframe=minute"
                 "&count={count}&requestType=0")

PARAMS = {
    "amt_min": AMT_MIN, "rr_min": RR_MIN, "hold_days": HOLD_DAYS,
    "ma": [5, 10, 20], "w5_weeks": W5_WEEKS, "w5_min_weeks": W5_MIN_WEEKS,
    "bar_slots": list(FULL_SLOTS), "short_slot": SHORT_SLOT,
    "cooldown_min": COOLDOWN_MIN, "bar_close_after_min": BAR_CLOSE_AFTER_MIN,
    "warn_excl": WARN_EXCL,
    "status_labels": {"waiting": "대기", "confirm": "반등 확인", "excluded": "제외",
                      "insufficient": "자료 부족", "review": "과거 복기"},
    "record_labels": ["미체결", "보유", "목표", "손실", "기간 종료", "미결"],
}

STATUS_LABEL = PARAMS["status_labels"]

# ---------------------------------------------------------------- v57 (2026-12-29): 비교군 + 장중 포착 이력
# 메인 후보군(5·10일선 눌림)은 절대 건드리지 않고, +12%·500억↑ 조건만 따로 모은 **비교군**을 별도 그룹으로 둔다.
# 원본 캡처(S봉·124)는 수동 대조 자료 — 두 창 동시 표시는 복기 우선순위 용도로만 보고 매수 신호로 쓰지 않는다.
WIDE_KEY = "wide_12_500"
WIDE_TITLE = "비교군: +12% · 500억↑ (근사)"
WIDE_LABEL = "근사"
WIDE_CHG_MIN = 12.0               # 등락률 +12% 이상 (%)
WIDE_AMT_MIN = 50_000_000_000     # 당일 거래대금 500억 원 이상
WIDE_NOTE = ("원본 캡처(S봉·124)는 수동 대조 자료입니다. 이 비교군은 K-Market 정규장 저장값에 등락률 +12% · "
             "당일 거래대금 500억 원 조건만 적용한 근사 후보이며, 두 창 동시 표시는 복기 우선순위 용도로만 씁니다 "
             "— 매수 신호가 아니고 매수 알림·자동주문과 연결되지 않습니다.")
CAPTURE_KEEP_DAYS = 10            # 장중 포착 이력 보관 거래일(달력일) 수
WIDE_GROUP_LABEL = {"match": "조건 충족", "below": "조건 미달", "missing_data": "자료 부족"}

# 상태 문구 (지시서 §6 그대로)
TXT_WAIT = "5일선과 10일선 사이에서 마감한 음봉을 기다립니다."
TXT_CONFIRM = "{E}원 위에서 마감했습니다. 다음 한 봉만 봅니다."
TXT_EXCL_B2 = "10일선 아래에서 마감해 오늘 관찰을 끝냅니다."
TXT_INSUFF = "60분봉 고저가(또는 완성 시각)를 확인할 수 없어 기록을 보류합니다."


# ================================================================ 시간 · 숫자 유틸
def now_kst(now=None) -> dt.datetime:
    if now is None:
        return dt.datetime.now(KST)
    if now.tzinfo is None:
        return now.replace(tzinfo=KST)
    return now.astimezone(KST)


def _d(s) -> dt.date:
    return dt.date.fromisoformat(str(s)[:10])


def next_trading_day(d: dt.date) -> dt.date:
    d = d + dt.timedelta(days=1)
    while not is_trading(d):
        d += dt.timedelta(days=1)
    return d


def add_trading_days(d: dt.date, n: int) -> dt.date:
    for _ in range(n):
        d = next_trading_day(d)
    return d


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _num(v):
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else None
    try:
        s = str(v).replace(",", "").strip()
        if s in ("", "null", "None", "-"):
            return None
        return float(s)
    except ValueError:
        return None


def _ts_iso(date_compact: str, slot: int) -> str:
    """'YYYYMMDD' + 시(hour) → 'YYYY-MM-DDTHH:00:00+09:00'"""
    y, m, d = int(date_compact[:4]), int(date_compact[4:6]), int(date_compact[6:8])
    return dt.datetime(y, m, d, slot, 0, tzinfo=KST).isoformat()


def _ts_iso_min(ts12: str) -> str:
    """'YYYYMMDDHHMM' → ISO(+09:00)"""
    y, m, d = int(ts12[:4]), int(ts12[4:6]), int(ts12[6:8])
    hh, mm = int(ts12[8:10]), int(ts12[10:12])
    return dt.datetime(y, m, d, hh, mm, tzinfo=KST).isoformat()


def _session_close_dt(date_iso: str) -> dt.datetime:
    d = _d(date_iso)
    return dt.datetime(d.year, d.month, d.day, 15, 30, tzinfo=KST)


# ================================================================ D 후보 (장 마감 후)
def daily_mas(prev_closes, T):
    """D 정규장 종가 T + D 이전 일봉 종가 19개 → SMA5(B1) · SMA10(B2) · SMA20(B3)."""
    if T is None or not _is_num(T):
        return None
    prev = [float(c) for c in (prev_closes or []) if _is_num(c)]
    cl = prev + [float(T)]
    if len(cl) < 20:
        return None
    return {"B1": sum(cl[-5:]) / 5, "B2": sum(cl[-10:]) / 10, "B3": sum(cl[-20:]) / 20}


def weekly_ma_check(history_w, d_date):
    """완료 주만으로 직전 두 완료 주의 5주 단순이동평균 비교.
    진행 중인 주(예: 2026-12-28 월요일 1일치)는 뺀다. D 가 주 마지막 거래일이고 장이 끝났으면 그 주 포함."""
    rows = []
    for r in (history_w or []):
        if isinstance(r, (list, tuple)) and len(r) >= 2 and _is_num(r[1]):
            try:
                rows.append((str(r[0])[:10], float(r[1])))
            except Exception:  # noqa: BLE001
                continue
    rows.sort(key=lambda x: x[0])
    if not rows:
        return {"ok": False, "reason": "주봉 자료 없음", "weeks": 0}
    d = _d(d_date)
    d_wk = d.isocalendar()[:2]
    nxt_wk = next_trading_day(d).isocalendar()[:2]
    week_done = nxt_wk != d_wk              # D 가 이번 주 마지막 거래일이면 이번 주도 완료 주
    by_week = {}
    for ds, c in rows:
        dd = _d(ds)
        if dd > d:
            continue
        wk = dd.isocalendar()[:2]
        if wk == d_wk and not week_done:
            continue                         # 진행 중인 주 제외
        by_week[wk] = (ds, c)                # 같은 주는 마지막 거래일 종가로
    comp = [by_week[k] for k in sorted(by_week)]
    if len(comp) < W5_MIN_WEEKS:
        return {"ok": False, "reason": f"완료 주 {W5_MIN_WEEKS}개 미만 ({len(comp)}개)", "weeks": len(comp),
                "prev_date": comp[-2][0] if len(comp) >= 2 else None, "curr_date": comp[-1][0] if comp else None}
    w5_curr = sum(c for _, c in comp[-W5_WEEKS:]) / W5_WEEKS
    w5_prev = sum(c for _, c in comp[-W5_WEEKS - 1:-1]) / W5_WEEKS
    return {"ok": w5_curr > w5_prev, "weeks": len(comp), "w5_prev": w5_prev, "w5_curr": w5_curr,
            "prev_date": comp[-2][0], "curr_date": comp[-1][0],
            "reason": None if w5_curr > w5_prev else f"5주선 하락 ({w5_prev:,.0f} → {w5_curr:,.0f})"}


def weekly_from_daily(daily_rows):
    """일봉 [{date, close}] → 주봉 [(그 주 마지막 거래일, 종가)]"""
    wk = {}
    for r in sorted(daily_rows or [], key=lambda x: str(x.get("date"))):
        c = r.get("close")
        if not _is_num(c) or not r.get("date"):
            continue
        d = _d(r["date"])
        wk[d.isocalendar()[:2]] = [str(r["date"])[:10], float(c)]
    return [wk[k] for k in sorted(wk)]


def evaluate_d_row(row, prev_closes, weekly, d_date, daily_meta=None, weekly_meta=None):
    """leaders.json 한 행 → ('candidate' | 'rejected', dict).
    prev_closes: D 이전 일봉 종가 리스트(오름차순), weekly: history_w."""
    T = _num(row.get("close"))
    amt = int(row.get("amt") or 0)
    code, name = str(row.get("code")), str(row.get("name") or row.get("code"))
    base = {"code": code, "name": name, "T": T, "amt": amt, "chg": row.get("chg"),
            "gd": row.get("gd"), "bb": row.get("bb")}
    mas = daily_mas(prev_closes, T)
    w = weekly_ma_check(weekly, d_date) if weekly is not None else {"ok": False, "reason": "주봉 자료 없음", "weeks": 0}
    wpart = {"w5_prev": round(w["w5_prev"], 2) if w.get("w5_prev") is not None else None,
             "w5_curr": round(w["w5_curr"], 2) if w.get("w5_curr") is not None else None,
             "w5_prev_date": w.get("prev_date"), "w5_curr_date": w.get("curr_date"),
             "w5_weeks": w.get("weeks")}
    if mas is None:
        return "rejected", {**base, **wpart, "B1": None, "B2": None, "B3": None,
                            "reason": "일봉 20일선 계산 불가", "detail": "D 이전 일봉이 19개보다 적습니다.",
                            "checks": {"daily": False, "weekly": False}}
    B1, B2, B3 = mas["B1"], mas["B2"], mas["B3"]
    dpart = {"B1": B1, "B2": B2, "B3": B3}

    def _r1(x):
        return int(round(x))

    align_ok = T > B1 > B2 > B3
    checks = {"above_amt": amt >= AMT_MIN, "daily": align_ok, "weekly": bool(w["ok"])}
    if not align_ok:
        if not (B2 > B3):
            detail = f"10일선 {_r1(B2):,} < 20일선 {_r1(B3):,} ({_r1(B3) - _r1(B2):,}원 차이)"
            reason = "정배열 미충족"
        elif not (B1 > B2):
            detail = f"5일선 {_r1(B1):,} < 10일선 {_r1(B2):,} ({_r1(B2) - _r1(B1):,}원 차이)"
            reason = "정배열 미충족"
        else:
            detail = f"종가 {_r1(T):,} ≤ 5일선 {_r1(B1):,}"
            reason = "종가가 5일선 아래"
        return "rejected", {**base, **dpart, **wpart, "reason": reason, "detail": detail, "checks": checks}
    if not w["ok"]:
        reason = "5주선 하락" if w.get("w5_curr") is not None else (w.get("reason") or "주봉 확인 불가")
        detail = (f"5주선 {w['w5_prev']:,.0f} → {w['w5_curr']:,.0f}" if w.get("w5_curr") is not None
                  else w.get("reason") or "완료 주 부족")
        return "rejected", {**base, **dpart, **wpart, "reason": reason, "detail": detail, "checks": checks}

    cand = {
        **base, **dpart, **wpart,
        "d_date": d_date,
        "reason": ("경고·스팩·점상 제외 · 일봉 황금봉 흔적 · 볼린저 상단 이상 마감 · 거래대금 500억↑ · "
                   "종가 > 5일선 > 10일선 > 20일선 · 5주선 상승"),
        "checks": checks,
    }
    return "candidate", cand


def build_d_candidates(leaders, prev_closes_by_code, weekly_by_code, now=None):
    """data/leaders.json → D 후보/탈락/근접 요약 (순수 함수 — 네트워크 없음).
    prev_closes_by_code: {code: [종가...] (D 이전)}, weekly_by_code: {code: history_w}"""
    now = now_kst(now)
    rows = list((leaders or {}).get("rows") or [])
    d_date = str((leaders or {}).get("as_of") or "")
    d_next = next_trading_day(_d(d_date)).isoformat() if d_date else None
    source_ts = (leaders or {}).get("updated_at")

    kept = [r for r in rows if not (r.get("excl") or []) and "buyvent" in (r.get("c") or [])
            and r.get("gd") and isinstance(r.get("bb"), dict)]
    brk = [r for r in kept if r["bb"].get("state") == "break"]
    near = [r for r in kept if r["bb"].get("state") == "near"]
    amt_ok = [r for r in brk if (_num(r.get("amt")) or 0) >= AMT_MIN]

    candidates, rejected = [], []
    for r in amt_ok:
        code = str(r.get("code"))
        prev = (prev_closes_by_code or {}).get(code)
        weekly = (weekly_by_code or {}).get(code)
        verdict, item = evaluate_d_row(r, prev, weekly, d_date)
        item["source_ts"] = source_ts
        item["source"] = {
            "price": {"kind": "D 정규장 종가", "unit": "원", "via": "data/leaders.json close"},
            "amount": {"kind": "D 정규장 거래대금", "unit": "원", "via": "data/leaders.json amt"},
            "daily": {"kind": "일봉 종가 (D 이전)", "unit": "원", "via": "네이버 siseJson 일봉",
                      "ts": now.isoformat(timespec="seconds")},
            "weekly": {"kind": "완료 주 주봉 종가", "unit": "원",
                       "via": f"data/companies/{code}.json history_w", "ts": d_date},
        }
        if verdict == "candidate":
            candidates.append(item)
        else:
            rejected.append(item)

    candidates.sort(key=lambda x: -(x.get("amt") or 0))
    rejected.sort(key=lambda x: -(x.get("amt") or 0))
    near_rows = [{"code": str(r.get("code")), "name": r.get("name"), "close": r.get("close"),
                  "chg": r.get("chg"), "amt": r.get("amt"),
                  "gap": ((r.get("bb") or {}).get("gap"))} for r in near]
    near_rows.sort(key=lambda x: -(x.get("amt") or 0))

    counts = {
        "leaders_rows": len(rows), "buyvent": len(kept), "break": len(brk), "near": len(near),
        "break_amt500": len(amt_ok), "candidates": len(candidates), "rejected": len(rejected),
    }
    return {"d_date": d_date, "d_next": d_next, "candidates": candidates, "rejected": rejected,
            "near": {"count": len(near_rows), "rows": near_rows}, "counts": counts,
            "leaders_source_ts": source_ts}


# ================================================================ v57 비교군 (+12% · 500억↑) · 장중 포착 이력
def _name_map(stocks):
    """data/stocks.json([[이름, 코드, 시장, 업종], ...]) → {코드: 이름} (v57: 영문 혼합 코드 포함)"""
    out = {}
    for r in stocks or []:
        if isinstance(r, (list, tuple)) and len(r) >= 2:
            c = normalize_code(r[1])
            if is_stock_code(c):
                out[c] = str(r[0])
    return out


def regular_quotes(d_date, live_doc=None, market_all_doc=None):
    """D 날짜의 **정규장(KRX)** 저장값 → ({code: {close, chg, amt, exchange, quote_ts, source}}, meta).

    - live.json 이 그 날짜의 정규장(session == "regular")이면 우선 쓴다 (KIS 멀티종목 시세 15:35·15:47).
    - 20:12 NXT 마감 뒤처럼 live.json 이 NXT 면 정규장 조건에 쓰지 않고,
      market_all.json(as_of == d_date)의 정규장 일봉 종가·등락률·거래대금을 쓴다.
    - chg 는 비율(0.2639 = +26.39%), amt 는 원.
    """
    live_doc = live_doc or {}
    market_all_doc = market_all_doc or {}
    out = {}
    if live_doc.get("date") == d_date and live_doc.get("session") == "regular" and live_doc.get("rows"):
        ts = live_doc.get("updated_at")
        src = f"data/live.json · 정규장 시세 ({live_doc.get('source') or 'KIS/네이버'})"
        for code, v in (live_doc.get("rows") or {}).items():
            c = normalize_code(code)
            if not is_stock_code(c) or not isinstance(v, (list, tuple)) or len(v) < 3:
                continue
            out[c] = {"close": _num(v[0]), "chg": _num(v[1]), "amt": _num(v[2]),
                      "exchange": "KRX", "quote_ts": ts, "source": src}
        if out:
            return out, {"kind": "live_regular", "exchange": "KRX", "source": src, "quote_ts": ts, "rows": len(out)}
    if market_all_doc.get("as_of") == d_date and market_all_doc.get("rows"):
        fields = market_all_doc.get("fields") or []
        try:
            ic, ih, ia = fields.index("close"), fields.index("chg"), fields.index("amount")
        except ValueError:
            ic = ih = ia = None
        ts = f"{d_date}T15:30:00+09:00"
        src = "data/market_all.json · 정규장 일봉 종가"
        if ic is not None:
            for code, v in (market_all_doc.get("rows") or {}).items():
                c = normalize_code(code)
                if not is_stock_code(c) or not isinstance(v, (list, tuple)) or len(v) <= max(ic, ih, ia):
                    continue
                out[c] = {"close": _num(v[ic]), "chg": _num(v[ih]), "amt": _num(v[ia]),
                          "exchange": "KRX", "quote_ts": ts, "source": src}
    if out:
        return out, {"kind": "market_all", "exchange": "KRX", "source": src, "quote_ts": ts, "rows": len(out)}
    return {}, {"kind": "none", "exchange": None, "source": None, "quote_ts": None, "rows": 0}


def classify_wide_quote(q):
    """비교군 조건 판정 → ('match' | 'below' | 'missing_data', 사유).
    자료(등락률·거래대금)가 없으면 '조건 미달'이 아니라 '자료 부족(missing_data)'으로 구분한다."""
    chg = _num((q or {}).get("chg"))
    amt = _num((q or {}).get("amt"))
    if chg is None or amt is None:
        return "missing_data", "등락률 또는 거래대금 자료 없음"
    if chg * 100.0 >= WIDE_CHG_MIN and amt >= WIDE_AMT_MIN:
        return "match", None
    bits = []
    if chg * 100.0 < WIDE_CHG_MIN:
        bits.append(f"등락률 {chg * 100:+.2f}% < +{WIDE_CHG_MIN:g}%")
    if amt < WIDE_AMT_MIN:
        bits.append(f"거래대금 {amt / 1e8:,.0f}억 < {WIDE_AMT_MIN / 1e8:,.0f}억")
    return "below", " · ".join(bits)


def build_wide_group(quotes, d_date, d_next, prev_by_code=None, name_of=None, warnings_doc=None,
                     jeom_today=None, now=None, quote_meta=None, old_records=None, polled_at=None):
    """비교군(+12% · 500억↑ · 근사) 순수 함수 — 네트워크 없음.
    메인 5·10일선 눌림 후보군과 완전히 분리된 dict 를 만든다(메인 후보·탈락·근접은 건드리지 않는다).
    동일한 위험 필터(screen_leaders.exclusions → excl 빈 배열)와 같은 T·B1·B2·B3 로 D+1 P→Q→R 판정을 받는다."""
    now = now_kst(now)
    polled_at = polled_at or now.isoformat(timespec="seconds")
    quote_meta = quote_meta or {}
    quotes = quotes or {}
    names = name_of or {}
    warns = (warnings_doc or {}).get("w") or {}
    ok_src = bool(warns)
    try:
        import screen_leaders
        excl_fn = screen_leaders.exclusions
    except Exception:  # noqa: BLE001
        excl_fn = None

    matched, below, missing = [], 0, []
    for code, q in sorted(quotes.items()):
        st, why = classify_wide_quote(q)
        if st == "match":
            matched.append((code, q))
        elif st == "below":
            below += 1
        else:
            missing.append({"code": code, "name": names.get(code, code), "data_status": "missing_data",
                            "reason": "자료 부족", "detail": why})

    candidates, excluded = [], []
    for code, q in matched:
        name = names.get(code) or code
        chg = _num(q.get("chg")) or 0.0
        amt = _num(q.get("amt")) or 0.0
        T = _num(q.get("close"))
        excl, wl = [], []
        if ok_src and excl_fn is not None:
            wl = list(warns.get(code) or [])
            excl = excl_fn(code, name, warns, jeom_today or set())
        rr = {"checked_at": polled_at, "ok": True if ok_src else None, "excl": excl, "warnings": wl,
              "source": f"data/warnings.json updated_at {(warnings_doc or {}).get('updated_at')} · as_of {(warnings_doc or {}).get('as_of')}"}
        item = {
            "code": code, "name": name, "group": WIDE_KEY, "approx": True, "label": WIDE_LABEL,
            "d_date": d_date, "d_next": d_next,
            "T": T, "close": T, "amt": int(round(amt)), "chg": round(chg * 100, 2), "chg_ratio": chg,
            "exchange": q.get("exchange") or "KRX", "quote_ts": q.get("quote_ts"), "polled_at": polled_at,
            "source": q.get("source"), "source_ts": q.get("quote_ts"), "risk_recheck": rr,
            "wide_reason": f"등락률 {chg * 100:+.2f}% ≥ +{WIDE_CHG_MIN:g}% · 거래대금 {amt / 1e8:,.0f}억 ≥ {WIDE_AMT_MIN / 1e8:,.0f}억",
        }
        if excl:
            item.update({"reason": "위험 지정 제외", "detail": " · ".join(excl),
                         "status": "excluded", "status_label": STATUS_LABEL["excluded"],
                         "status_text": "위험 지정 종목(" + "·".join(excl) + ")으로 비교군에서 제외합니다."})
            excluded.append(item)
            continue
        mas = daily_mas((prev_by_code or {}).get(code), T)
        if mas is None:
            item.update({"B1": None, "B2": None, "B3": None, "data_status": "missing_data",
                         "status": "insufficient", "status_label": STATUS_LABEL["insufficient"],
                         "status_text": TXT_INSUFF,
                         "detail": "일봉 20개 미만으로 5·10·20일선을 계산할 수 없습니다 (자료 부족).",
                         "checks": {"chg": True, "amt": True, "daily_ma": False, "risk": bool(ok_src)}})
        else:
            item.update({"B1": mas["B1"], "B2": mas["B2"], "B3": mas["B3"], "data_status": "ok",
                         "reason": f"등락률 +{WIDE_CHG_MIN:g}%↑ · 거래대금 {WIDE_AMT_MIN / 1e8:,.0f}억↑ · 위험 필터 통과 (근사)",
                         "checks": {"chg": True, "amt": True, "daily_ma": True, "risk": bool(ok_src)}})
        candidates.append(item)

    candidates.sort(key=lambda x: -(x.get("amt") or 0))
    excluded.sort(key=lambda x: -(x.get("amt") or 0))
    n_ok = sum(1 for c in candidates if c.get("data_status") == "ok")
    n_md = sum(1 for c in candidates if c.get("data_status") == "missing_data")
    return {
        "key": WIDE_KEY, "title": WIDE_TITLE, "label": WIDE_LABEL, "approx": True,
        "d_date": d_date, "d_next": d_next,
        "params": {"chg_min_pct": WIDE_CHG_MIN, "amt_min": WIDE_AMT_MIN, "rr_min": RR_MIN, "hold_days": HOLD_DAYS,
                   "ma": [5, 10, 20], "bar_slots": list(FULL_SLOTS), "short_slot": SHORT_SLOT,
                   "risk_excl": WARN_EXCL, "fees": "비용 미반영", "label": WIDE_LABEL},
        "note": WIDE_NOTE, "disclaimer": DISCLAIMER,
        "exchange": quote_meta.get("exchange") or "KRX",
        "quote_ts": quote_meta.get("quote_ts"), "polled_at": polled_at,
        "source": {"quotes": {"kind": quote_meta.get("kind"), "file": quote_meta.get("source"),
                              "quote_ts": quote_meta.get("quote_ts"), "rows": quote_meta.get("rows")},
                   "daily": {"via": "네이버 siseJson 일봉 (D 이전 종가)", "ts": polled_at},
                   "note": "정규장(KRX) 저장값 기준 · 원본 캡처(S봉·124)는 수동 대조 자료"},
        "counts": {"universe": len(quotes), "matched": len(matched), "risk_excluded": len(excluded),
                   "candidates": len(candidates), "candidates_ok": n_ok, "candidates_missing_data": n_md,
                   "below": below, "missing_quote": len(missing)},
        "status_counts": {},
        "candidates": candidates, "excluded": excluded, "missing": missing[:50],
        "records": list(old_records or []), "stats": {},
    }


def _build_compare_group(d_date, d_next, now, daily_fetcher=None, live_doc=None, market_all_doc=None,
                         warnings_doc=None, stocks=None, jeom_today=None, old_records=None):
    """비교군 생성 — D 정규장 저장값에서 +12%·500억↑ 종목만 골라 일봉 이전 종가로 B1·B2·B3 를 계산."""
    now = now_kst(now)
    quotes, meta = regular_quotes(
        d_date,
        live_doc if live_doc is not None else (load(DATA / "live.json", {}) or {}),
        market_all_doc if market_all_doc is not None else (load(DATA / "market_all.json", {}) or {}))
    names = _name_map(stocks if stocks is not None else (load(DATA / "stocks.json", []) or []))
    fetcher = daily_fetcher or fetch_daily_prev_closes
    matched = [c for c, q in quotes.items() if classify_wide_quote(q)[0] == "match"]
    prev = {}
    if matched:
        with ThreadPoolExecutor(max_workers=6) as ex:
            for c, p in zip(matched, ex.map(lambda c: fetcher(c, d_date), matched)):
                prev[c] = p
    return build_wide_group(
        quotes, d_date, d_next, prev_by_code=prev, name_of=names,
        warnings_doc=(warnings_doc if warnings_doc is not None else (load(DATA / "warnings.json", {}) or {})),
        jeom_today=jeom_today, now=now, quote_meta=meta, old_records=old_records,
        polled_at=now.isoformat(timespec="seconds"))


def capture_observations(quotes, name_of=None):
    """정규장 시세 → 포착 이력 병합용 (matches, missing)."""
    names = name_of or {}
    matches, missing = [], []
    for code, q in sorted((quotes or {}).items()):
        st, _ = classify_wide_quote(q)
        nm = names.get(code) or code
        if st == "match":
            matches.append({"code": code, "name": nm, "close": q.get("close"), "chg": q.get("chg"),
                            "amt": q.get("amt"), "quote_ts": q.get("quote_ts")})
        elif st == "missing_data":
            missing.append({"code": code, "name": nm, "quote_ts": q.get("quote_ts")})
    return matches, missing


def merge_capture_log(entries, d_date, polled_at, matches, group=WIDE_KEY, exchange="KRX",
                      missing=None, quote_ts_now=None):
    """장중 포착 이력 vs 현재 조건 유지 — 순수 병합 함수.

    - 한 항목(id = group:d_date:code) 안에서 first_seen_at(시세 기준 시각)과 first_polled_at(조회 시각)을 따로 둔다.
    - 최초 포착 시각(first_seen_at)은 반복 조회·재진입에도 **절대 덮어쓰지 않는다**.
    - 유지 → 이탈: active=False · left_at=시세 기준 시각 · event 'left'
    - 이탈 → 재진입: active=True · left_at=None · last_reentered_at=시세 기준 시각 · event 'reentered'
    - 같은 시세 기준 시각(quote_ts)으로 반복 조회하면 변화가 없다(멱등).
    - 시세·거래대금을 확인하지 못한 종목(자료 부족)은 active 를 바꾸지 않고 data_status='missing_data' 로 둔다.
    """
    ts_now = quote_ts_now or (matches[0].get("quote_ts") if matches else None) or polled_at
    by_key = {(e.get("group"), e.get("d_date"), e.get("code")): e for e in entries}
    m_codes = set()
    for m in matches or []:
        code = normalize_code(m.get("code"))
        if not is_stock_code(code):
            continue
        m_codes.add(code)
        qts = m.get("quote_ts") or ts_now
        key = (group, d_date, code)
        snap = {"close": _num(m.get("close")), "amt": _num(m.get("amt")),
                "chg": round((_num(m.get("chg")) or 0.0) * 100, 2) if _num(m.get("chg")) is not None else None}
        e = by_key.get(key)
        if e is None:
            e = {"id": f"{group}:{d_date}:{code}", "group": group, "code": code, "name": m.get("name") or code,
                 "d_date": d_date, "exchange": exchange, "active": True, "data_status": "ok",
                 "first_seen_at": qts, "first_polled_at": polled_at,
                 "last_quote_ts": qts, "last_polled_at": polled_at,
                 "last_reentered_at": None, "left_at": None, "snapshot": snap,
                 "events": [{"kind": "entered", "at": qts, "polled_at": polled_at}]}
            entries.append(e)
            by_key[key] = e
        elif not e.get("active"):
            e["name"] = m.get("name") or e.get("name")
            e["active"] = True
            e["left_at"] = None
            e["last_reentered_at"] = qts
            e["data_status"] = "ok"
            e["last_quote_ts"] = qts
            e["last_polled_at"] = polled_at
            e["snapshot"] = snap
            e.setdefault("events", []).append({"kind": "reentered", "at": qts, "polled_at": polled_at})
        else:
            e["name"] = m.get("name") or e.get("name")
            if e.get("data_status") != "ok":
                e["data_status"] = "ok"
            if qts != e.get("last_quote_ts"):
                e["last_quote_ts"] = max(str(e.get("last_quote_ts") or ""), str(qts))
            if polled_at != e.get("last_polled_at"):
                e["last_polled_at"] = polled_at
            e["snapshot"] = snap

    # 자료 부족 — 이전에 포착된 항목 중 이번 조회에서 시세/거래대금을 확인하지 못한 종목(조건 미달로 치지 않는다)
    for m in missing or []:
        code = normalize_code(m.get("code"))
        e = by_key.get((group, d_date, code))
        if e is None:
            continue
        qts = m.get("quote_ts") or ts_now
        if e.get("data_status") != "missing_data":
            e["data_status"] = "missing_data"
            e.setdefault("events", []).append({"kind": "missing_data", "at": qts, "polled_at": polled_at})
        if polled_at != e.get("last_polled_at"):
            e["last_polled_at"] = polled_at
        if e.get("active") and qts:
            e["last_quote_ts"] = max(str(e.get("last_quote_ts") or ""), str(qts))

    missing_codes = {normalize_code(x.get("code")) for x in (missing or [])}
    for e in entries:
        if e.get("group") != group or e.get("d_date") != d_date:
            continue
        code = e.get("code")
        if code in m_codes or code in missing_codes:
            continue
        if not e.get("active"):
            continue
        if ts_now and e.get("last_quote_ts") == ts_now:
            continue  # 같은 시세 기준 시각으로 반복 조회 → 변화 없음(멱등)
        e["active"] = False
        e["left_at"] = ts_now
        e["last_polled_at"] = polled_at
        if ts_now:
            e["last_quote_ts"] = max(str(e.get("last_quote_ts") or ""), str(ts_now))
        e.setdefault("events", []).append({"kind": "left", "at": ts_now, "polled_at": polled_at})
    return entries


def _prune_capture(entries, keep_days=CAPTURE_KEEP_DAYS):
    days = sorted({e.get("d_date") for e in entries if e.get("d_date")})
    if len(days) <= keep_days:
        return entries
    keep = set(days[-keep_days:])
    return [e for e in entries if e.get("d_date") in keep]


def _update_capture(doc, now, live_doc=None, market_all_doc=None, stocks=None):
    """정규장 저장값이 있으면 +12%·500억↑ 조건 충족 변화를 capture_log 에 기록한다.

    대상 날짜 = 오늘(장중 포착 기록) + doc["d_date"](고정된 D — v57 첫 스캔이면 마감 저장값으로 씨앗 기록).
    날짜별로 그 날의 마지막 시세 기준 시각(quote_ts)보다 오래된 자료로는 다시 계산하지 않는다.
    """
    now = now_kst(now)
    today = now.date().isoformat()
    live_doc = live_doc if live_doc is not None else (load(DATA / "live.json", {}) or {})
    market_all_doc = market_all_doc if market_all_doc is not None else (load(DATA / "market_all.json", {}) or {})
    names = _name_map(stocks if stocks is not None else (load(DATA / "stocks.json", []) or []))
    prev_log = doc.get("capture_log") or {}
    entries = list(prev_log.get("entries") or [])
    days = dict(prev_log.get("days") or {})
    targets = [today] + ([doc["d_date"]] if doc.get("d_date") and doc.get("d_date") != today else [])
    changed = False
    for d in targets:
        quotes, meta = regular_quotes(d, live_doc, market_all_doc)
        if not quotes or meta.get("kind") == "none":
            continue
        qts = meta.get("quote_ts")
        prev_q = (days.get(d) or {}).get("quote_ts")
        if prev_q and qts and str(qts) < str(prev_q):
            continue  # 더 오래된 시세 기준 시각으로는 다시 계산하지 않는다
        matches, missing = capture_observations(quotes, names)
        qcodes = set(quotes.keys())
        for e in entries:
            if e.get("group") == WIDE_KEY and e.get("d_date") == d and e.get("active") and e.get("code") not in qcodes:
                missing.append({"code": e["code"], "name": e.get("name"), "quote_ts": qts})
        entries = merge_capture_log(entries, d, now.isoformat(timespec="seconds"), matches,
                                    group=WIDE_KEY, exchange="KRX", missing=missing, quote_ts_now=qts)
        days[d] = {"quote_ts": qts, "polled_at": now.isoformat(timespec="seconds"), "source": meta.get("source")}
        changed = True
    if not changed:
        return False
    entries = _prune_capture(entries)
    day_keys = sorted(days)
    days = {k: days[k] for k in day_keys[-CAPTURE_KEEP_DAYS:]}
    last_day = max(days) if days else today
    log = {"version": 1, "group": WIDE_KEY, "exchange": "KRX", "d_date": last_day,
           "quote_ts": days.get(last_day, {}).get("quote_ts"),
           "polled_at": days.get(last_day, {}).get("polled_at"),
           "source": days.get(last_day, {}).get("source"),
           "days": days, "entries": entries}
    doc["capture_log"] = log
    return True


# ================================================================ 1분봉 → 60분봉 (실제 OHLC)
def parse_naver_ohlc_json(rows):
    """api.stock.naver.com/chart/domestic/item/{code}/minute 응답
    [{localDateTime, openPrice, highPrice, lowPrice, currentPrice, accumulatedTradingVolume}]
    → [{ts:'YYYYMMDDHHMM', o,h,l,c,v}] · 정규장 09:00~15:30 만 (NXT 시간외 제외)"""
    out, day, prev_acc = [], None, 0.0
    for r in (rows or []):
        lt = str(r.get("localDateTime") or "")
        if len(lt) < 12 or not lt[:12].isdigit():
            continue
        ts = lt[:12]
        hhmm = ts[8:12]
        if not ("0900" <= hhmm <= "1530"):
            continue
        o, h, l, c = (_num(r.get("openPrice")), _num(r.get("highPrice")),
                      _num(r.get("lowPrice")), _num(r.get("currentPrice")))
        if None in (o, h, l, c) or c <= 0:
            continue
        acc = _num(r.get("accumulatedTradingVolume")) or 0.0
        if ts[:8] != day:
            day, prev_acc = ts[:8], 0.0
        v = max(0.0, acc - prev_acc)
        prev_acc = acc
        out.append({"ts": ts, "o": float(o), "h": float(h), "l": float(l), "c": float(c), "v": v})
    return out


def parse_fchart_minutes(text):
    """네이버 fchart 1분봉(xml) — f[1]·f[2]·f[3] 은 null 이라 종가만 있다(근사).
    → [{ts, o=h=l=c=종가, v, approx:True}] · 정규장 09:00~15:30 만"""
    out, day, prev_acc = [], None, 0.0
    for d in re.findall(r'data="([^"]+)"', text or ""):
        f = d.split("|")
        if len(f) < 6 or len(f[0]) != 12 or f[4] in ("", "null"):
            continue
        ts = f[0]
        hhmm = ts[8:12]
        if not ("0900" <= hhmm <= "1530"):
            continue
        c = _num(f[4])
        if c is None or c <= 0:
            continue
        total = _num(f[5]) or 0.0
        if ts[:8] != day:
            day, prev_acc = ts[:8], 0.0
        v = max(0.0, total - prev_acc)
        prev_acc = total
        out.append({"ts": ts, "o": c, "h": c, "l": c, "c": c, "v": v, "approx": True})
    return out


def classify_quality(mins):
    """실제 OHLC 인지 검사 — 시·고·저가 모두 없거나 전부 종가 복제면 approx."""
    if not mins:
        return None
    if all(m.get("approx") for m in mins):
        return "approx"
    varied = sum(1 for m in mins if (m["h"] > m["l"]) or (m["h"] > m["o"]) or (m["l"] < m["o"]) or (m["o"] != m["c"]))
    if varied == 0:
        return "approx"
    return "actual"


def build_hour_bars(mins, fetched_at, quality="actual"):
    """1분봉 → 정규장 60분봉 (09:00 ~ 14:00 시작 봉 + 15:00~15:30 짧은 봉).
    각 봉: slot · start_ts · end_ts · is_complete(수신>=종료 AND 온전한 60분봉) · short · done · o/h/l/c · mins."""
    fetched_at = now_kst(fetched_at)
    groups, order = {}, []
    for m in sorted(mins or [], key=lambda x: x["ts"]):
        ts = m["ts"]
        slot = int(ts[8:10])
        if slot < 9 or slot > 15:
            continue
        key = (ts[:8], slot)
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(m)
    bars = []
    for date_c, slot in sorted(order):
        g = groups[(date_c, slot)]
        start = dt.datetime(int(date_c[:4]), int(date_c[4:6]), int(date_c[6:8]), slot, 0, tzinfo=KST)
        short = slot == SHORT_SLOT
        end = (dt.datetime(int(date_c[:4]), int(date_c[4:6]), int(date_c[6:8]), 15, 30, tzinfo=KST)
               if short else start + dt.timedelta(hours=1))
        done = fetched_at >= end
        bars.append({
            "slot": slot, "date": f"{date_c[:4]}-{date_c[4:6]}-{date_c[6:8]}",
            "start_ts": start.isoformat(), "end_ts": end.isoformat(),
            "is_complete": bool(done and not short), "short": short, "done": bool(done),
            "o": g[0]["o"], "h": max(x["h"] for x in g), "l": min(x["l"] for x in g),
            "c": g[-1]["c"], "v": sum(x.get("v") or 0.0 for x in g), "n": len(g),
            "quality": quality, "mins": g,
        })
    return bars


def slim_bars(bars):
    """저장용 봉 요약 (1분봉 mins 제외)"""
    out = []
    for b in bars:
        out.append({k: b[k] for k in ("slot", "date", "start_ts", "end_ts", "is_complete", "short",
                                       "done", "o", "h", "l", "c", "n", "quality")})
    return out


# ================================================================ D+1 P → Q → R 판정
def _bar_ohlc(b):
    return {"ts": b.get("start_ts"), "end_ts": b.get("end_ts"), "o": b["o"], "h": b["h"], "l": b["l"], "c": b["c"]}


def _fmt_won(v):
    return f"{int(round(v)):,}"


def evaluate_d1(cand, bars, fetched_at, d1_date):
    """D+1 완성 60분봉으로 P→Q→R 판정 (순수 함수).
    bars: build_hour_bars 결과 (여러 날 포함 가능) · fetched_at: 수신 시각(KST) · d1_date: 'YYYY-MM-DD'
    반환: status · status_label · status_text · detail · levels · phase · record · bars(요약) · last_bar_start
    """
    fetched_at = now_kst(fetched_at)
    T, B1, B2, B3 = float(cand["T"]), float(cand["B1"]), float(cand["B2"]), float(cand["B3"])
    day_bars = sorted([b for b in bars if b["date"] == d1_date], key=lambda x: x["slot"])
    full = [b for b in day_bars if b["is_complete"] and not b["short"]]
    last_complete = full[-1]["start_ts"] if full else None
    d1 = _d(d1_date)
    session_over = fetched_at.date() > d1 or (fetched_at.date() == d1 and fetched_at >= _session_close_dt(d1_date))

    out = {"status": "waiting", "status_label": STATUS_LABEL["waiting"], "status_text": TXT_WAIT,
           "detail": None, "levels": None, "phase": {"P": None, "Q": None, "R": None},
           "record": None, "bars": slim_bars(day_bars), "last_bar_start": last_complete,
           "data_quality": (day_bars[0].get("quality") if day_bars else None)}

    def done(status, text, detail=None):
        out.update({"status": status, "status_label": STATUS_LABEL[status], "status_text": text, "detail": detail})
        return out

    if not full:
        if session_over:
            if not day_bars:
                return done("insufficient", TXT_INSUFF, "D+1 정규장 60분봉 자료가 없습니다.")
            return done("excluded", "장 마감까지 완성된 60분봉이 없어 오늘 관찰을 끝냅니다.")
        return done("waiting", TXT_WAIT, "장 시작 전 — 60분봉이 마감(정시)할 때마다 확인합니다.")

    state = "search_p"
    P = Q = R = None
    E = S = None
    for b in full:
        if state == "search_p":
            if b["c"] < B2:
                out["phase"]["P"] = None
                return done("excluded", TXT_EXCL_B2,
                            f"{b['slot']:02d}:00 봉 종가 {_fmt_won(b['c'])}원 < 10일선 {_fmt_won(B2)}원")
            if b["c"] < b["o"] and B2 <= b["c"] <= B1:
                E, S = float(b["h"]), float(b["l"])
                if E == S:
                    return done("excluded", "눌림 봉의 고가와 저가가 같아 제외합니다.",
                                f"{b['slot']:02d}:00 봉 고가=저가 {_fmt_won(E)}원")
                P = b
                out["phase"]["P"] = _bar_ohlc(b)
                out["levels"] = {"E": E, "S": S, "T": T, "gain": T - E, "loss": E - S,
                                 "rr": round((T - E) / (E - S), 2) if E > S else None}
                state = "wait_q"
        elif state == "wait_q":
            if b["slot"] != P["slot"] + 1:
                return done("insufficient", TXT_INSUFF,
                            f"P({P['slot']:02d}:00) 다음 60분봉이 자료 공백입니다 — 두 봉을 이어 붙이지 않습니다.")
            fails = []
            if not (b["c"] > b["o"]):
                fails.append("음봉")
            if not (b["c"] > E):
                fails.append(f"종가 {_fmt_won(b['c'])}원 ≤ E {_fmt_won(E)}원")
            if not (b["l"] > S):
                fails.append(f"저가 {_fmt_won(b['l'])}원 ≤ S {_fmt_won(S)}원")
            if not (b["h"] < T):
                fails.append(f"고가 {_fmt_won(b['h'])}원 ≥ T {_fmt_won(T)}원")
            if fails:
                out["phase"]["Q"] = _bar_ohlc(b)
                return done("excluded", "반등 확인 봉이 조건을 채우지 못해 오늘 관찰을 끝냅니다.",
                            f"{b['slot']:02d}:00 봉 — " + " · ".join(fails))
            if not (T > E > S):
                return done("excluded", "목표·진입가·손절선 순서가 맞지 않아 제외합니다.",
                            f"T {_fmt_won(T)} · E {_fmt_won(E)} · S {_fmt_won(S)}")
            gain, loss = T - E, E - S
            if gain + 1e-9 < RR_MIN * loss:
                out["phase"]["Q"] = _bar_ohlc(b)
                return done("excluded", "손익비 2배 미만이라 오늘 관찰을 끝냅니다.",
                            f"이익폭 {_fmt_won(gain)}원 ÷ 손실폭 {_fmt_won(loss)}원 = {gain / loss:.2f}배")
            Q = b
            out["phase"]["Q"] = _bar_ohlc(b)
            state = "wait_r"
        elif state == "wait_r":
            if b["slot"] != Q["slot"] + 1:
                return done("insufficient", TXT_INSUFF,
                            f"Q({Q['slot']:02d}:00) 다음 60분봉이 자료 공백입니다 — 두 봉을 이어 붙이지 않습니다.")
            R = b
            out["phase"]["R"] = _bar_ohlc(b)
            break

    if state == "wait_r" and R is None:
        # Q 확인 뒤 R 봉이 아직 완성되지 않음
        if session_over:
            rec = _make_record(cand, P, Q, None, d1_date, fetched_at, status="미체결",
                               reason="시간 만료 — R 되돌림 봉이 없어 미체결", levels=out["levels"])
            out["record"] = rec
            return done("review", "과거 복기 — R 되돌림 봉이 없어 미체결로 남겼습니다.", rec.get("exit_reason"))
        return done("confirm", TXT_CONFIRM.format(E=_fmt_won(E)),
                    f"Q {Q['slot']:02d}:00 봉이 {_fmt_won(Q['c'])}원에 마감 — 다음 한 봉(R)만 봅니다.")

    if state == "wait_q":
        # P 뒤 Q 봉이 아직 마감 전
        if session_over:
            return done("excluded", "장 마감 — 반등 확인(Q) 봉이 없어 오늘 관찰을 끝냅니다.",
                        f"P {P['slot']:02d}:00 봉 마감 뒤 다음 60분봉이 없었습니다.")
        return done("waiting", f"눌림 음봉이 {_fmt_won(P['c'])}원에 마감했습니다. 다음 한 봉이 {_fmt_won(E)}원 위에서 마감하는지 봅니다.",
                    f"P {P['slot']:02d}:00 봉 — 고가 {_fmt_won(E)}원 · 저가 {_fmt_won(S)}원")

    if state == "search_p":
        if session_over:
            return done("excluded", "장 마감까지 5일선·10일선 사이 음봉이 나오지 않아 오늘 관찰을 끝냅니다.")
        return done("waiting", TXT_WAIT,
                    f"마지막 완성 봉 {full[-1]['slot']:02d}:00 종가 {_fmt_won(full[-1]['c'])}원 · "
                    f"확인 구간 {_fmt_won(B2)}~{_fmt_won(B1)}원")

    # R 완성 → 체결 판정
    assert R is not None
    o, h, l, c = R["o"], R["h"], R["l"], R["c"]
    if not (E <= o < T):
        rec = _make_record(cand, P, Q, R, d1_date, fetched_at, status="미체결", levels=out["levels"],
                           reason=("R 봉 시가가 E 아래로 출발해 건너뜀" if o < E else "R 봉 시가가 T 이상으로 출발해 건너뜀"))
        out["record"] = rec
        return done("review", f"과거 복기 — {rec['exit_reason']} (미체결).", rec["exit_reason"])
    if not (l < E):
        rec = _make_record(cand, P, Q, R, d1_date, fetched_at, status="미체결", levels=out["levels"],
                           reason="R 봉 저가가 E 에 닿지 않았거나 딱 닿기만 함 — 미체결")
        out["record"] = rec
        return done("review", f"과거 복기 — {rec['exit_reason']}.", rec["exit_reason"])

    # R 봉에서 E 에 가상 1주 체결 — 진입봉 규칙: L <= S → 손실(S), L > S 이고 C >= T 일 때만 진입봉 목표 인정
    r_ts = R["start_ts"]
    rec = _make_record(cand, P, Q, R, d1_date, fetched_at, status="보유", reason=None, levels=out["levels"])
    rec["entry"] = {"price": E, "ts": r_ts, "date": d1_date}
    if l <= S:
        _close_record(rec, "손실", S, r_ts, d1_date, "진입봉 저가가 손절선 S 이하")
        out["record"] = rec
        return done("review", f"과거 복기 — 진입봉에서 손절선 {_fmt_won(S)}원 이하로 내려가 손실로 기록했습니다.",
                    rec["exit_reason"])
    if c >= T:
        rec["entry_bar_target"] = True
        _close_record(rec, "목표", T, r_ts, d1_date, "진입봉 종가가 목표 T 이상 — 진입봉 목표 달성(별도 표시)")
        out["record"] = rec
        return done("review", f"과거 복기 — 진입봉 종가가 목표 {_fmt_won(T)}원 이상이라 목표로 기록했습니다(진입봉 목표).",
                    rec["exit_reason"])
    out["record"] = rec
    return done("review", f"과거 복기 — R 봉에서 {_fmt_won(E)}원에 모의 1주를 기록했습니다. 보유 중.",
                f"R {R['slot']:02d}:00 봉 시가 {_fmt_won(o)}원 · 저가 {_fmt_won(l)}원 · 종가 {_fmt_won(c)}원")


def _make_record(cand, P, Q, R, d1_date, now, status="보유", reason=None, quality="actual", levels=None):
    lv = levels or cand.get("levels") or {}
    p_ts = P["start_ts"][:16].replace("-", "").replace(":", "").replace("T", "") if P else ""
    q_ts = Q["start_ts"][:16].replace("-", "").replace(":", "").replace("T", "") if Q else ""
    r_ts = R["start_ts"][:16].replace("-", "").replace(":", "").replace("T", "") if R else "none"
    key = f"{cand['code']}_{cand['d_date']}_{p_ts or 'none'}_{q_ts or 'none'}_{r_ts}"
    rec = {
        "key": key, "code": str(cand["code"]), "name": cand.get("name"), "d_date": cand["d_date"],
        "entry_date": d1_date, "P_ts": p_ts, "Q_ts": q_ts, "R_ts": r_ts if R else None,
        "E": lv.get("E"), "S": lv.get("S"),
        "T": cand["T"], "B1": cand["B1"], "B2": cand["B2"], "B3": cand["B3"],
        "status": status, "entry": None, "exit": None, "exit_reason": reason,
        "entry_bar_target": False, "gap": False,
        "fees": "비용 미반영", "ohlc_quality": quality,
        "in_stats": quality == "actual",
        "pnl_pct": None,
        "created_at": now.isoformat(timespec="seconds"), "updated_at": now.isoformat(timespec="seconds"),
    }
    return rec


def _close_record(rec, status, price, ts, date_iso, reason, gap=False):
    rec["status"] = status
    rec["exit"] = {"price": price, "ts": ts, "date": date_iso, "reason": reason, "gap": gap}
    rec["exit_reason"] = reason
    rec["gap"] = bool(gap)
    if rec.get("E"):
        rec["pnl_pct"] = round((price / rec["E"] - 1) * 100, 2)


# ================================================================ 모의 종료 감시 (진입 이후)
def _resolve_bar_exit(bar, S, T):
    """봉 안에서 S·T 중 무엇이 먼저 닿았나 — 1분봉(더 짧은 주기)으로 순서 확인, 같은 분이면 S 우선."""
    mins = bar.get("mins") or []
    if mins:
        for m in sorted(mins, key=lambda x: x["ts"]):
            hit_s = m["l"] <= S
            hit_t = m["h"] >= T
            if hit_s and hit_t:
                return {"kind": "loss", "price": S, "ts": _ts_iso_min(m["ts"]), "note": "같은 분에 S·T 동시 → S 우선"}
            if hit_s:
                return {"kind": "loss", "price": S, "ts": _ts_iso_min(m["ts"]), "note": "1분봉에서 S 먼저"}
            if hit_t:
                return {"kind": "target", "price": T, "ts": _ts_iso_min(m["ts"]), "note": "1분봉에서 T 먼저"}
        return None
    hit_s = bar["l"] <= S
    hit_t = bar["h"] >= T
    if hit_s:   # 함께 닿았는데 순서를 모르면 S 우선
        return {"kind": "loss", "price": S, "ts": bar["start_ts"], "note": "S 우선(순서 불명확)" if hit_t else None}
    if hit_t:
        return {"kind": "target", "price": T, "ts": bar["start_ts"], "note": None}
    return None


def evaluate_exit(rec, bars, fetched_at):
    """진입(R) 이후 완성봉으로 목표·손실·기간 종료를 판정해 rec 를 갱신한다 (순수 함수).
    - 진입일(entry_date) 봉 이후 ~ 진입일 포함 3번째 거래일(D+3) 정규장 종가까지.
    - 완성 봉만 사용(done): 60분봉 is_complete + 15:00~15:30 짧은 봉(done).
    - 시가 < S 갭하락 → 그 시가 손실 · 시가 > T 갭상승 → T 목표. 봉 안은 1분봉 순서 → 같으면 S 우선.
    - 3거래일 종가까지 아무 쪽도 안 닿으면 '기간 종료'. 자료가 없어 확인 못 하면 '미결'."""
    fetched_at = now_kst(fetched_at)
    if rec.get("status") in ("목표", "손실", "기간 종료", "미체결"):
        return rec
    S, T = float(rec["S"]), float(rec["T"])
    entry_date = _d(rec["entry_date"])
    d2 = next_trading_day(entry_date)
    d3 = next_trading_day(d2)
    allowed = [entry_date.isoformat(), d2.isoformat(), d3.isoformat()]
    r_ts = rec.get("R_ts")
    r_start = None
    if r_ts and len(str(r_ts)) == 12:
        r_start = _ts_iso_min(str(r_ts))

    by_date = {}
    for b in bars or []:
        if not b.get("done"):
            continue
        by_date.setdefault(b["date"], []).append(b)
    for v in by_date.values():
        v.sort(key=lambda x: x["slot"])

    for di, date in enumerate(allowed):
        day_bars = by_date.get(date, [])
        close_dt = _session_close_dt(date)
        closed = fetched_at >= close_dt
        if not day_bars:
            if closed:
                later = [x for x in allowed[di + 1:] if by_date.get(x)]
                if later:      # 이미 지난 날의 봉이 빠져 있어도 뒤 날짜 봉이 있으면 그날 판정은 건너뛴다
                    continue
                rec["status"] = "미결"
                rec["exit_reason"] = f"{date} 봉 자료가 없어 청산을 확인하지 못했습니다 (미결)"
                rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
                return rec
            rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
            return rec
        for b in day_bars:
            if r_start and b["start_ts"] <= r_start:   # R(진입) 봉 자체는 evaluate_d1 에서 판정
                continue
            if b.get("short") and not b.get("done"):
                continue
            if b["o"] < S:            # 시가 갭하락 → 그 시가로 손실
                _close_record(rec, "손실", b["o"], b["start_ts"], date, "시가가 S 아래로 갭하락 → 시가 손실", gap=True)
                rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
                return rec
            if b["o"] > T:            # 시가 갭상승 → 목표는 T 로 제한
                _close_record(rec, "목표", T, b["start_ts"], date, "시가가 T 위로 갭상승 → T 로 제한", gap=True)
                rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
                return rec
            r = _resolve_bar_exit(b, S, T)
            if r and r["kind"] == "loss":
                note = f"{b['slot']:02d}:00 봉에서 S 이하" + (f" ({r['note']})" if r.get("note") else "")
                _close_record(rec, "손실", r["price"], r["ts"], date, note)
                rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
                return rec
            if r and r["kind"] == "target":
                note = f"{b['slot']:02d}:00 봉에서 T 이상" + (f" ({r['note']})" if r.get("note") else "")
                _close_record(rec, "목표", r["price"], r["ts"], date, note)
                rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
                return rec
        if di == 2:   # 3번째 거래일
            if closed:
                last = day_bars[-1]
                _close_record(rec, "기간 종료", last["c"], last["start_ts"], date,
                              "진입일 포함 3거래일 정규장 종가로 종료")
            rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
            return rec
    rec["updated_at"] = fetched_at.isoformat(timespec="seconds")
    return rec


# ================================================================ 네트워크 자료
def fetch_minute_ohlc(code, fetched_at, count=2400):
    """네이버 모바일 분봉 API(실제 OHLC) 우선 → 실패하면 fchart 1분봉(근사) → 그것도 없으면 None.
    반환: {quality:'actual'|'approx'|None, mins:[...], source:'...', fetched_at}"""
    fetched_at = now_kst(fetched_at)
    try:
        r = get(NAVER_MINUTE_API.format(code=code, count=count))
        rows = r.json()
        mins = parse_naver_ohlc_json(rows)
        q = classify_quality(mins)
        if mins and q == "actual":
            return {"quality": "actual", "mins": mins, "raw": len(rows),
                    "source": "api.stock.naver.com/chart/domestic/item/minute (실제 시·고·저·종)",
                    "fetched_at": fetched_at}
        if mins:  # 0/종가 복제뿐 → 근사로 강등
            return {"quality": "approx", "mins": mins, "raw": len(rows),
                    "source": "api.stock.naver.com 분봉 (고저가 미확인 — 근사)",
                    "fetched_at": fetched_at}
    except Exception as e:  # noqa: BLE001
        print(f"  [눌림510] 모바일 분봉 실패 {code}: {str(e)[:100]}")
    try:
        txt = get(FCHART_MINUTE.format(code=code, count=count)).text
        mins = parse_fchart_minutes(txt)
        if mins:
            return {"quality": "approx", "mins": mins, "raw": len(mins),
                    "source": "fchart 1분봉 (f[1]·f[2]·f[3]=null — 종가 근사)",
                    "fetched_at": fetched_at}
    except Exception as e:  # noqa: BLE001
        print(f"  [눌림510] fchart 1분봉 실패 {code}: {str(e)[:100]}")
    return {"quality": None, "mins": [], "raw": 0, "source": None, "fetched_at": fetched_at}


def fetch_daily_prev_closes(code, d_date, days=120):
    """D 이전 일봉 종가 리스트(오름차순) — screen_leaders.naver_daily_closes 재사용(네트워크)."""
    try:
        import screen_leaders
        rows = screen_leaders.naver_daily_closes(code, d_date, days=days)
        if rows:
            return [c for _, c in rows]
    except Exception as e:  # noqa: BLE001
        print(f"  [눌림510] 일봉 실패 {code}: {str(e)[:100]}")
    return None


def load_weekly(code, d_date):
    """data/companies/{code}.json history_w → 없으면 네이버 일봉으로 주봉 구성."""
    try:
        comp = load(DATA / "companies" / f"{code}.json", None)
        if isinstance(comp, dict) and comp.get("history_w"):
            return comp["history_w"]
    except Exception:  # noqa: BLE001
        pass
    try:
        from update_data import history
        rows = history(code, days=200)
        if rows:
            return weekly_from_daily(rows)
    except Exception:  # noqa: BLE001
        pass
    return None


# ================================================================ 문서 조립 · 갱신
def _new_d_doc(leaders, now, old_records=None, daily_fetcher=None, old_compare_records=None,
               capture_log=None, jeom_today=None, live_doc=None, market_all_doc=None,
               warnings_doc=None, stocks=None):
    daily_fetcher = daily_fetcher or fetch_daily_prev_closes
    d_date = str(leaders.get("as_of"))
    brk = [r for r in (leaders.get("rows") or [])
           if not (r.get("excl") or []) and "buyvent" in (r.get("c") or []) and r.get("gd")
           and isinstance(r.get("bb"), dict) and r["bb"].get("state") == "break"
           and (_num(r.get("amt")) or 0) >= AMT_MIN]
    prev_map, week_map = {}, {}
    codes = [str(r.get("code")) for r in brk]
    if codes:
        with ThreadPoolExecutor(max_workers=6) as ex:
            for c, prev in zip(codes, ex.map(lambda c: daily_fetcher(c, d_date), codes)):
                prev_map[c] = prev
        for c in codes:
            week_map[c] = load_weekly(c, d_date)
    built = build_d_candidates(leaders, prev_map, week_map, now)
    doc = {
        "title": TITLE, "version": 1, "disclaimer": DISCLAIMER,
        "created_at": now.isoformat(timespec="seconds"),
        "updated_at": now.isoformat(timespec="seconds"),
        "as_of": built["d_date"], "d_date": built["d_date"], "d_next": built["d_next"],
        "params": PARAMS,
        "counts": built["counts"],
        "status_counts": {k: 0 for k in STATUS_LABEL},
        "candidates": built["candidates"],
        "rejected": built["rejected"],
        "near": built["near"],
        "records": list(old_records or []),
        "stats": {},
        "bar_marker": None,
        "source": {
            "leaders": {"file": "data/leaders.json", "as_of": built["d_date"],
                        "updated_at": built["leaders_source_ts"]},
            "daily": {"via": "네이버 siseJson 일봉 (D 이전 종가)", "ts": now.isoformat(timespec="seconds")},
            "weekly": {"via": "data/companies/{code}.json history_w (완료 주만)"},
            "minute_ohlc": {"via": "네이버 증권 모바일 분봉 API — 실제 시·고·저·종", "quality": "actual"},
            "unit": {"price": "원", "amt": "원", "volume": "주"},
        },
    }
    # 위험 지정 재확인 상태 초기값 (D+1 에 다시 갱신)
    _recheck_risk(doc, warnings_doc if warnings_doc is not None else (load(DATA / "warnings.json", {}) or {}), None, now)
    # v57: 비교군(+12% · 500억↑ · 근사) — 메인 후보군과 별도 그룹. 같은 위험 필터 · 같은 D+1 P→Q→R 규칙.
    doc["compare_group"] = _build_compare_group(
        built["d_date"], built["d_next"], now, daily_fetcher=daily_fetcher, live_doc=live_doc,
        market_all_doc=market_all_doc, warnings_doc=warnings_doc, stocks=stocks, jeom_today=jeom_today,
        old_records=old_compare_records)
    # v57: 장중 포착 이력(capture_log)는 새 D 에도 그대로 이어 간다.
    doc["capture_log"] = capture_log if capture_log is not None else {"version": 1, "entries": []}
    return doc


def _recheck_risk(doc, warnings_doc, jeom_today, now):
    """D+1 위험 지정 재확인 — 경고·스팩·점상 등 기존 제외 조건."""
    try:
        import screen_leaders
    except Exception:  # noqa: BLE001
        screen_leaders = None
    warns = (warnings_doc or {}).get("w") or {}
    ok_src = bool(warns)
    groups = [doc.get("candidates") or []]
    if isinstance(doc.get("compare_group"), dict):
        groups.append(doc["compare_group"].get("candidates") or [])
    for grp in groups:
        for c in grp:
            excl, wl = [], []
            if ok_src and screen_leaders is not None:
                wl = list(warns.get(str(c["code"])) or [])
                excl = screen_leaders.exclusions(str(c["code"]), c.get("name"), warns, jeom_today or set())
            c["risk_recheck"] = {
                "checked_at": now.isoformat(timespec="seconds"),
                "ok": True if ok_src else None,
                "excl": excl, "warnings": wl,
                "source": f"data/warnings.json updated_at {warnings_doc.get('updated_at')} · as_of {warnings_doc.get('as_of')}",
            }


def _upsert_record(records, rec):
    for i, r in enumerate(records):
        if r.get("key") == rec.get("key"):
            records[i] = rec
            return rec
    records.append(rec)
    return rec


def _apply_candidate_result(cand, res, records, now):
    for k in ("status", "status_label", "status_text", "detail", "levels", "phase", "bars",
              "last_bar_start", "data_quality"):
        cand[k] = res.get(k)
    cand["evaluated_at"] = now.isoformat(timespec="seconds")
    rec = res.get("record")
    if rec:
        existing = next((r for r in records if r.get("key") == rec["key"]), None)
        if existing:
            # 이미 있던 기록은 진입·종료 결과를 유지 (R 봉 기준은 다시 만들지 않는다)
            cand["record_key"] = existing["key"]
            cand["record"] = existing
        else:
            _upsert_record(records, rec)
            cand["record_key"] = rec["key"]
            cand["record"] = rec
    else:
        cand["record_key"] = None
        cand["record"] = None


def _update_candidates(doc, now, records, get_bars):
    """현재 D 후보들의 D+1 상태를 갱신."""
    _update_candidate_list(doc.get("candidates") or [], doc.get("d_next"), now, records, get_bars)


def _update_candidate_list(cands, d_next, now, records, get_bars):
    """후보 목록의 D+1 상태를 갱신 (메인 후보군·비교군 공통 — 같은 P→Q→R 규칙)."""
    if not d_next:
        return
    today = now.date().isoformat()
    for cand in cands:
        rr = cand.get("risk_recheck") or {}
        if cand.get("data_status") == "missing_data":
            # 자료 부족(등락률·거래대금·일봉 없음)은 '조건 미달'과 구분해 판정을 보류한다.
            cand.update({"status": "insufficient", "status_label": STATUS_LABEL["insufficient"],
                         "status_text": TXT_INSUFF,
                         "detail": cand.get("detail") or "일봉 20개 미만으로 5·10·20일선을 계산할 수 없습니다 (자료 부족).",
                         "levels": None, "phase": {"P": None, "Q": None, "R": None},
                         "evaluated_at": now.isoformat(timespec="seconds")})
            continue
        if rr.get("ok") is None:
            cand.update({"status": "insufficient", "status_label": STATUS_LABEL["insufficient"],
                         "status_text": TXT_INSUFF, "detail": "위험 지정 자료(warnings.json)가 없어 판정을 보류합니다.",
                         "evaluated_at": now.isoformat(timespec="seconds")})
            continue
        if rr.get("excl"):
            cand.update({"status": "excluded", "status_label": STATUS_LABEL["excluded"],
                         "status_text": "위험 지정 종목(" + "·".join(rr["excl"]) + ")으로 제외해 오늘 관찰을 끝냅니다.",
                         "detail": "D+1 위험 지정 재확인 — " + "·".join(rr["excl"]),
                         "levels": None, "phase": {"P": None, "Q": None, "R": None},
                         "evaluated_at": now.isoformat(timespec="seconds")})
            continue
        if today < d_next:
            # D 마감 직후 ~ D+1 전날 밤: 아직 D+1 장이 열리지 않음
            cand.update({"status": "waiting", "status_label": STATUS_LABEL["waiting"], "status_text": TXT_WAIT,
                         "detail": f"D+1({d_next}) 정규장이 열리면 09:00부터 60분봉이 마감할 때마다 확인합니다.",
                         "levels": None, "phase": {"P": None, "Q": None, "R": None},
                         "bars": [], "last_bar_start": None, "data_quality": None,
                         "record_key": None, "record": None,
                         "evaluated_at": now.isoformat(timespec="seconds")})
            continue
        fb = get_bars(str(cand["code"]))
        quality = (fb or {}).get("quality")
        if quality != "actual":
            cand.update({"status": "insufficient", "status_label": STATUS_LABEL["insufficient"],
                         "status_text": TXT_INSUFF,
                         "detail": ("근사 데이터(1분 종가)만 있어 판정을 보류합니다." if quality == "approx"
                                    else "네이버 분봉 OHLC 자료를 받지 못했습니다."),
                         "data_quality": quality, "bars": [], "last_bar_start": None,
                         "evaluated_at": now.isoformat(timespec="seconds")})
            continue
        bars = fb["bars"]
        res = evaluate_d1(cand, bars, now, d_next)
        _apply_candidate_result(cand, res, records, now)
        cand["bars_source"] = fb.get("source")
        cand["fetched_at"] = fb.get("fetched_at").isoformat(timespec="seconds") if fb.get("fetched_at") else None


def _update_active_records(records, now, get_bars):
    """보유·미결 기록의 종료 감시 갱신."""
    for rec in records:
        if rec.get("status") not in ("보유", "미결"):
            continue
        fb = get_bars(str(rec["code"]))
        if not fb or fb.get("quality") != "actual":
            continue
        evaluate_exit(rec, fb["bars"], now)
        rec["ohlc_quality"] = "actual"
        rec["in_stats"] = True


def _stats(records):
    in_stats = [r for r in records if r.get("in_stats", True) and (r.get("ohlc_quality") or "actual") == "actual"]
    cnt = {k: 0 for k in ("미체결", "보유", "목표", "손실", "기간 종료", "미결")}
    for r in records:
        cnt[r.get("status")] = cnt.get(r.get("status"), 0) + 1
    closed = [r for r in in_stats if r.get("status") in ("목표", "손실", "기간 종료") and r.get("pnl_pct") is not None]
    return {
        "records_total": len(records), "in_stats": len(in_stats),
        "excluded_from_stats": len(records) - len(in_stats),
        "counts": cnt,
        "filled": cnt.get("보유", 0) + cnt.get("목표", 0) + cnt.get("손실", 0) + cnt.get("기간 종료", 0),
        "closed": len(closed),
        "avg_pnl_pct": round(sum(r["pnl_pct"] for r in closed) / len(closed), 2) if closed else None,
        "fees": "비용 미반영",
        "profitability": "수익성 미검증",
        "note": "모의값 — 실제 체결가·손실과 다를 수 있고, 매수·매도 비용·세금은 반영하지 않았습니다. ohlc_quality != actual 기록은 제외.",
    }


def _finalize(doc, records, now):
    doc["records"] = records
    doc["updated_at"] = now.isoformat(timespec="seconds")
    sc = {k: 0 for k in STATUS_LABEL}
    for c in doc.get("candidates") or []:
        sc[c.get("status", "waiting")] = sc.get(c.get("status", "waiting"), 0) + 1
    doc["status_counts"] = sc
    st = _stats(records)
    doc["stats"] = st
    counts = dict(doc.get("counts") or {})
    counts.update({
        "candidates": len(doc.get("candidates") or []),
        "rejected": len(doc.get("rejected") or []),
        "near": (doc.get("near") or {}).get("count", len((doc.get("near") or {}).get("rows") or [])),
        "records": len(records),
        "records_open": st["counts"]["보유"] + st["counts"]["미결"],
    })
    doc["counts"] = counts


def _finalize_compare(cmp, now):
    """비교군 요약 — 메인 후보군 counts·stats 는 건드리지 않는다 (별도 dict)."""
    sc = {k: 0 for k in STATUS_LABEL}
    for c in cmp.get("candidates") or []:
        sc[c.get("status", "waiting")] = sc.get(c.get("status", "waiting"), 0) + 1
    cmp["status_counts"] = sc
    st = _stats(cmp.get("records") or [])
    cmp["stats"] = st
    counts = dict(cmp.get("counts") or {})
    counts.update({
        "candidates": len(cmp.get("candidates") or []),
        "records": len(cmp.get("records") or []),
        "records_open": st["counts"]["보유"] + st["counts"]["미결"],
    })
    cmp["counts"] = counts
    cmp["updated_at"] = now.isoformat(timespec="seconds")
    return cmp


# ================================================================ 스캔 · 자동 실행
def latest_complete_bar_start(now):
    """오늘 완성된 정규장 60분봉 중 가장 늦게 시작한 봉의 시작 시각(ISO). 없으면 None.
    마감 정시(10:00·11:00·…·15:00) + 2분 뒤부터 그 봉을 '새 봉'으로 인정한다 (정시+2분)."""
    now = now_kst(now)
    if not is_trading(now.date()):
        return None
    mins = now.hour * 60 + now.minute
    slot = None
    for close_h in (10, 11, 12, 13, 14, 15):
        if mins >= close_h * 60 + BAR_CLOSE_AFTER_MIN:
            slot = close_h - 1
    if slot is None:
        return None
    return dt.datetime(now.year, now.month, now.day, slot, 0, tzinfo=KST).isoformat()


def is_due(now, doc):
    """정시+2분 새 봉이 아직 안 찍혔으면 쿨다운 무시 · 아니면 45분 쿨다운."""
    now = now_kst(now)
    marker = latest_complete_bar_start(now)
    if marker is not None and doc.get("bar_marker") != marker and doc.get("d_next") == now.date().isoformat():
        return True, "새 60분봉 마감 직후(정시+2분) — 쿨다운 무시"
    cur = doc.get("updated_at")
    if cur:
        try:
            t = dt.datetime.fromisoformat(str(cur))
            if t.tzinfo is None:
                t = t.replace(tzinfo=KST)
            age = (now - t).total_seconds() / 60.0
            if 0 <= age < COOLDOWN_MIN:
                return False, f"{age:.0f}분 전 갱신 → {COOLDOWN_MIN}분 쿨다운"
        except Exception:  # noqa: BLE001
            pass
    return True, "쿨다운 지남"


def _should_accept_new_d(leaders_as_of, now):
    """leaders.json 의 as_of(D) 를 새 D 로 받아들일지 — 장 마감 전에는 받지 않는다."""
    if not leaders_as_of:
        return False
    d = _d(leaders_as_of)
    if d < now.date():
        return True
    if d == now.date() and now >= _session_close_dt(leaders_as_of):
        return True
    return False


def scan(now=None, fetch_minutes=None, daily_fetcher=None, save_file=True):
    """한 번 스캔 — 새 D 가 있으면 명단 고정, D+1 후보 상태·모의 기록 갱신 → data/pullback.json 저장."""
    now = now_kst(now)
    fetch_minutes = fetch_minutes or fetch_minute_ohlc
    leaders = load(DATA / "leaders.json", None) or {}
    doc = load(OUT, None) or {}
    records = list(doc.get("records") or [])
    warnings_doc = load(DATA / "warnings.json", {}) or {}
    golden_doc = load(DATA / "golden.json", {}) or {}
    live_doc = load(DATA / "live.json", {}) or {}
    market_all_doc = load(DATA / "market_all.json", {}) or {}
    stocks = load(DATA / "stocks.json", []) or []
    try:
        import screen_leaders
        jeom_today = screen_leaders.daily_golden_traces(golden_doc)[1]
    except Exception:  # noqa: BLE001
        jeom_today = set()

    bar_cache = {}

    def get_bars(code):
        if code not in bar_cache:
            fb = fetch_minutes(code, now)
            fb = fb or {"quality": None, "mins": [], "source": None, "fetched_at": now}
            fb["bars"] = build_hour_bars(fb.get("mins") or [], now, fb.get("quality") or "approx")
            bar_cache[code] = fb
        return bar_cache[code]

    # 1) 기존 후보의 D+1 상태를 먼저 마무리 (새 D 로 넘어가기 전에 오늘 봉까지 반영)
    if doc.get("d_date") and doc.get("candidates") is not None:
        _update_candidates(doc, now, records, get_bars)
        if isinstance(doc.get("compare_group"), dict) and doc["compare_group"].get("d_next"):
            cmp0 = doc["compare_group"]
            cmp0["records"] = list(cmp0.get("records") or [])
            _update_candidate_list(cmp0.get("candidates") or [], cmp0.get("d_next"), now, cmp0["records"], get_bars)

    # 2) leaders.json 에 새 D 가 있으면 명단 새로 고정 (D 고정값을 다른 날 자료로 덮어쓰지 않는다)
    ld_date = str(leaders.get("as_of") or "")
    if ld_date and ld_date != doc.get("d_date") and ld_date > str(doc.get("d_date") or "") \
            and _should_accept_new_d(ld_date, now):
        old_cmp = doc.get("compare_group") if isinstance(doc.get("compare_group"), dict) else {}
        doc = _new_d_doc(leaders, now, old_records=records, daily_fetcher=daily_fetcher,
                         old_compare_records=old_cmp.get("records"), capture_log=doc.get("capture_log"),
                         jeom_today=jeom_today, live_doc=live_doc, market_all_doc=market_all_doc,
                         warnings_doc=warnings_doc, stocks=stocks)

    # 3) 현재 후보 상태 · 위험 재확인 (메인 후보군 + v57 비교군 — 서로 분리된 목록·기록)
    if doc.get("d_date"):
        _recheck_risk(doc, warnings_doc, jeom_today, now)
        _update_candidates(doc, now, records, get_bars)
        cmp = doc.get("compare_group")
        if not isinstance(cmp, dict) or cmp.get("d_date") != doc.get("d_date"):
            # v57 이전 저장본이거나 비교군이 비어 있으면 현재 D 의 정규장 저장값으로 채운다 (메인 후보군은 그대로)
            doc["compare_group"] = _build_compare_group(
                doc["d_date"], doc.get("d_next"), now, daily_fetcher=daily_fetcher, live_doc=live_doc,
                market_all_doc=market_all_doc, warnings_doc=warnings_doc, stocks=stocks, jeom_today=jeom_today,
                old_records=(cmp.get("records") if isinstance(cmp, dict) else None))
            cmp = doc["compare_group"]
        cmp["records"] = list(cmp.get("records") or [])
        _update_candidate_list(cmp.get("candidates") or [], cmp.get("d_next"), now, cmp["records"], get_bars)

    # 4) 보유·미결 기록 종료 감시 (메인 · 비교군 각자의 기록 목록에서 따로)
    _update_active_records(records, now, get_bars)
    if isinstance(doc.get("compare_group"), dict):
        _update_active_records(doc["compare_group"].get("records") or [], now, get_bars)

    # 4-b) v57 장중 포착 이력 vs 현재 조건 유지 — 오늘 정규장 저장값이 있으면 갱신
    try:
        _update_capture(doc, now, live_doc=live_doc, market_all_doc=market_all_doc, stocks=stocks)
    except Exception as e:  # noqa: BLE001
        print(f"  [눌림510] 포착 이력 갱신 건너뜀: {str(e)[:120]}")

    doc["bar_marker"] = latest_complete_bar_start(now)
    _finalize(doc, records, now)
    if isinstance(doc.get("compare_group"), dict):
        _finalize_compare(doc["compare_group"], now)
    if save_file:
        save(OUT, doc, compact=True)
    return doc


def collect_and_save_if_stale(now=None, force=False):
    """자동 갱신 진입점 — 장중 live_update · 장 마감 update_data/screen_golden 이 try/except 로 부른다.
    정시+2분에 새 60분봉이 아직 안 찍혔으면 45분 쿨다운을 무시하고 즉시 스캔한다."""
    now = now_kst(now)
    try:
        if not is_trading(now.date()):
            return False
    except Exception:  # noqa: BLE001
        if now.weekday() >= 5:
            return False
    doc = load(OUT, None) or {}
    if not force:
        due, why = is_due(now, doc)
        if not due:
            print(f"[눌림510] {why} → 건너뜀")
            return False
        print(f"[눌림510] {why}")
    doc = scan(now)
    _report(doc)
    return True


def _report(doc):
    c = doc.get("counts") or {}
    print(f"[눌림510] {doc.get('title')} · D {doc.get('d_date')} → D+1 {doc.get('d_next')}")
    print(f"  후보 {c.get('candidates', 0)} · 탈락 {c.get('rejected', 0)} · 근접(near) {c.get('near', 0)} · "
          f"보이벤토 {c.get('buyvent', 0)} (break {c.get('break', 0)} / near {c.get('near', 0)}) · 거래대금 500억↑ {c.get('break_amt500', 0)}")
    for x in doc.get("candidates") or []:
        lv = x.get("levels") or {}
        print(f"   [{x.get('status_label')}] {x.get('name')}({x.get('code')}) T {x.get('T'):,} · B1 {x.get('B1'):,.1f} · "
              f"B2 {x.get('B2'):,.1f} · B3 {x.get('B3'):,.1f} · 5주선 {x.get('w5_prev'):,.0f}→{x.get('w5_curr'):,.0f}"
              + (f" · E {lv.get('E'):,} S {lv.get('S'):,} RR {lv.get('rr')}" if lv else "")
              + f" — {x.get('status_text')}")
        if x.get("detail"):
            print(f"      · {x.get('detail')}")
    for x in doc.get("rejected") or []:
        print(f"   [탈락] {x.get('name')}({x.get('code')}) — {x.get('reason')} · {x.get('detail')}")
    st = doc.get("stats") or {}
    if st.get("records_total"):
        print(f"  모의 기록 {st.get('records_total')}건 {st.get('counts')} · 비용 미반영 · 수익성 미검증")
    cmp = doc.get("compare_group") or {}
    if isinstance(cmp, dict) and cmp:
        cc = cmp.get("counts") or {}
        print(f"  [비교군 · 근사] {cmp.get('title')} · 후보 {cc.get('candidates', 0)} (자료 부족 {cc.get('candidates_missing_data', 0)}) · "
              f"위험 제외 {cc.get('risk_excluded', 0)} · 조건 미달 {cc.get('below', 0)} · 시세 {cmp.get('quote_ts')} ({cmp.get('exchange')}) · 조회 {cmp.get('polled_at')}")
        for x in cmp.get("candidates") or []:
            lv = x.get("levels") or {}
            chg = x.get("chg")
            print(f"   [{x.get('status_label')}] {x.get('name')}({x.get('code')}) "
                  + (f"{chg:+.2f}% · 거래대금 {(x.get('amt') or 0) / 1e8:,.0f}억 · " if chg is not None else "")
                  + f"data {x.get('data_status')}" + (f" · E {lv.get('E'):,} S {lv.get('S'):,}" if lv else "")
                  + f" — {x.get('status_text')}")
    cap = doc.get("capture_log") or {}
    if isinstance(cap, dict) and cap.get("entries"):
        act = sum(1 for e in cap["entries"] if e.get("d_date") == cap.get("d_date") and e.get("active"))
        print(f"  [포착 이력] {cap.get('d_date')} 항목 {len(cap['entries'])} · 현재 유지 {act} · 시세 기준 {cap.get('quote_ts')} · 조회 {cap.get('polled_at')}")
    print(f"  저장: {OUT.relative_to(DATA.parent)}")


if __name__ == "__main__":
    t0 = time.time()
    out = scan()
    _report(out)
    print(f"완료 {time.time() - t0:.1f}초")
