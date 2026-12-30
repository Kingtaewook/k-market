"""60분봉 매수 타점 스캐너 (태욱님 확정 전략 · 2026-12-23)

두 가지 핵심 패턴을 분리해서 찾는다.

■ 패턴 A — 「5·10·20선 안/위 황금봉」 (ma_band_golden)
  ① 기준 이동평균은 **일봉 종가** 기준 SMA(5) · SMA(10) · SMA(20)  (60분봉 이평선 절대 금지!)
  ② 60분봉 황금봉 (V > V(1)×3 and C > O×1.02) 이 최근 10거래일(60분봉 약 65봉) 안에 출현
     - 황금봉 종가 C > 세 선 중 가장 높은 선(ma_max)              → 「3선 위」  (above_all)
     - 또는 종가가 세 선 사이(ma_min ≤ C ≤ ma_max)이거나
       봉의 저가~고가가 세 선 중 하나 이상을 관통               → 「3선 안」  (in_band)
  ③ 그 뒤 60분봉에서
     - RSI 과매도 터치(최근 5봉 내 ≤ 30) AND 스토캐스틱·MACD 골든크로스 동시(±2봉) → trigger (타점)
     - RSI 과매도 터치 or 둘 중 하나만 먼저 골든크로스                       → near (임박)
     - 아직 아무것도 안 오면                                               → watching (대기)
     - 이후 60분봉 종가가 일봉 20일선 아래로 이탈                            → broken (제외 표시)

■ 패턴 B — 「20일선 아래 과매도 반등」 (below_ma20_rebound)
  일봉 20일선 아래(C < MA20)라도 절대 탈락시키지 않고 따로 포착한다.
     - 일봉 20일선 아래  AND  최근 5봉 안에 60분봉 RSI ≤ 30 (과매도 터치, RSI ≤ 14 엄격 충족도 함께 표시)
     - 최근 2봉 안 스토캐스틱·MACD 골든크로스 동시 → trigger / 하나만 먼저 또는 과매도 터치 직후 → near

두 패턴에 모두 해당하면 pattern = "AB".

■ v50 (2026-12-27) — A/B 독립 상태 · 교차 구분 · 엄격 조건 분리
  - a_state : 패턴 A 독립 상태 ("trigger" | "near" | "watching" | "broken" | "none").
              60분 확정 종가(last_close)가 일봉 20일선(ma20)을 하향 이탈하면 B 조건 성립 여부와 무관하게
              a_broken = True · a_state = "broken" 을 유지한다 (B 가 A 이탈 기록을 덮어쓰지 않는다).
  - b_state : 패턴 B 독립 상태 ("trigger" | "near" | "watching" | "none"). 20일선 아래 과매도 반등 관찰 목록.
  - pattern_states = {"A": a_state, "B": b_state}
  - cross_mode : 스토캐스틱과 MACD 가 같은 60분 확정봉(cross_ago == 0)에서 동시 상향 교차 → "sync",
                 1~2봉(cross_within) 차이 → "seq", 그 외 → "none".
  - strict_trigger : rsi.strict_hit(최근 rsi_touch_bars 봉 안 RSI(rsi_period) ≤ rsi_strict) 이고
                     cross_mode == "sync" 일 때만 True. (rsi_period 14 와 rsi_strict_threshold 14 를 구분해 저장)
  - 기존 키(status · broken · pattern · patterns · rsi · stoch · macd · reason)는 그대로 유지한다.

숫자를 바꿀 때는 아래 PARAMS 만 고치면 된다 (영웅문 수식 숫자가 오면 1줄씩 교체).

■ v59 (2026-12-30) — 「내 조건으로 좁히기」용 필드 추가 (기존 키 그대로 · 하위 호환)
  화면(assets/conditions.js)이 종목별 조건을 따로 판정할 수 있게 아래를 더한다. 기존 필드는 하나도 바꾸지 않는다.
  - gold_bar.above_3ma : 황금봉이 「3선 위」(pos == "above_all": 종가 > 5·10·20선 최댓값이고 봉이 선을 관통하지 않음)에서 났는지
  - bar_complete       : 마지막 60분봉이 기준 시각까지 완성됐는지 (09~14시 봉 = 다음 정시, 15시 봉 = 15:30 마감)
  - pullback           : 일봉 종가 SMA 5·10·20 기준 눌림 정보 — 5≥현재가≥10 여부, 현재가와 각 선의 가격 차이·이격률
  - orange             : 주황땡땡이 — 60분봉 RSI(14) 현재·최근 5봉 최저·최저가 났던 봉(min_ago)·기준 14 이하 여부 (일반 과매도 30과 구분)
  - yellow             : 노란신호 근사 — 스토캐스틱·MACD 상향 교차 각각 여부, 같은 봉 동시(sync)·순차(seq) 구분,
                         교차가 미완성 봉에서 났으면 provisional=True (음봉의달인 원본 수식 미확인 — K-Market 자체 근사)
  - rsi.min_ago        : 최근 5봉 최저 RSI 가 몇 봉 전 봉에서 나왔는지 (0 = 마지막 봉)

■ v60 (2026-12-30) — 노란신호 동시 교차 엄격화 · 복기 기록 연결
  - yellow: 최근 마감한 같은 60분봉에서 스토캐스틱·MACD 가 동시 상향 교차할 때만 확정(pass).
            미완성 봉 교차 = provisional · 순차 교차(seq) = 제외(fail) · 봉이 끝 분까지 안 찼으면 unknown.
  - last_minute / prev_minute : 마지막 봉·직전 봉의 끝 1분 시각(YYYYMMDDHHMM). conditions.js 가 봉 마감을 확인.
  - entry.json 을 저장할 때 scripts/formula_journal.py 가 홈 후보 최대 3종목을 data/formula_review.json 에 기록.
            기존 타점 분류(a_state·b_state·cross_mode·strict_trigger)는 그대로다.

저장: data/entry.json  (화면 #/entry 가 읽음)
실행: python scripts/screen_entry.py                 # 실제 스캔 → data/entry.json
      ENTRY_LIMIT=5 python scripts/screen_entry.py   # 시험용: 앞 5종목만
자동: live_update.py · update_data.py(장 마감) 가 collect_and_save_if_stale(now) 를 try/except 로 불러
      45분 쿨다운으로 다시 스캔한다 (실패해도 시세·황금봉·뉴스 갱신은 그대로).
"""
from __future__ import annotations

import datetime as dt
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from update_data import DATA, KST, get, history, load, save  # noqa: E402

# ---------------------------------------------------------------- 표준 파라미터
# (영웅문 수식 숫자가 나중에 오면 여기 값만 바꿔 다시 실행하면 된다)
PARAMS = {
    # 후보 종목 풀 — 과도한 API 호출 방지: 최대 120종목
    "pool_max": 120,
    "pool_gold60_top": 80,     # data/golden.json 60분봉 황금봉 종목 중 거래대금 상위
    "pool_amt_top": 25,        # data/live.json 오늘 거래대금 상위
    "pool_gold5_top": 15,      # data/golden.json 5분봉 황금봉 종목 중 거래대금 상위
    "min_bars60": 30,          # 60분봉 지표(RSI14 · 스토캐스틱 12,5,5 · MACD 12,26,9)에 필요한 최소 봉 수
    # ① 1단계 — 일봉 종가 이동평균 (60분봉 이평선 아님!)
    "ma5": 5,
    "ma10": 10,
    "ma20": 20,
    # ① 1단계 — 60분봉 황금봉 (키움 수식 그대로: V > V(1)×3 and C > O×1.02)
    "gold_vx": 3.0,
    "gold_rise": 2.0,
    "valid_days": 10,          # 최근 10거래일 안 발생 건
    "valid_bars": 65,          # 또는 60분봉 약 65봉 안 (네이버 1분봉 한도상 실제로는 약 7거래일 ≈ 49봉)
    # ② 2단계 — 60분봉 지표 (여기 숫자만 교체)
    "rsi_period": 14,          # RSI 기간 (짧게 RSI 2~6 로 바꿔도 됨)
    "rsi_oversold": 30,        # 과매도 기준: 최근 5봉 안 RSI ≤ 30
    "rsi_strict": 14,          # 태욱님이 말한 RSI ≤ 14 엄격 조건 — 충족 여부를 함께 저장·표시
    "rsi_touch_bars": 5,       # 최근 몇 봉 안에 과매도 터치를 볼지
    "stoch_k": 12,             # Stochastic Slow (12, 5, 5)
    "stoch_slow_k": 5,
    "stoch_slow_d": 5,
    "macd_fast": 12,           # MACD (12, 26, 9)
    "macd_slow": 26,
    "macd_signal": 9,
    "cross_within": 2,         # 골든크로스 "최근 N봉 이내" 기준 (동시 발생 ±N봉)
    "cross_lookback": 10,      # 교차가 없을 때 몇 봉까지 거슬러 볼지
    "minute_count": 2400,      # 네이버 1분봉 개수 (약 7거래일 → 정규장 60분봉 약 49봉)
    # 자동 갱신
    "cooldown_min": 45,
}

ENTRY = DATA / "entry.json"
LIVE_ROWS: dict = {}           # data/live.json rows {code: [close, chg, amount]}
GOLD_DEF = {"60": (3.0, 2.0), "5": (3.0, 2.0)}   # 후보 풀을 고를 때 쓰는 키움 황금봉 수식
NOW: dt.datetime | None = None  # 이번 스캔의 기준 시각 (run_scan 이 채움 — 봉 완성 여부 판정용)


# ---------------------------------------------------------------- 수학 · 지표
def sma(vals, n, end):
    """vals[end-n+1 .. end] 단순평균 (모자라면 None)"""
    if end - n + 1 < 0 or end < 0:
        return None
    return sum(vals[end - n + 1:end + 1]) / n


def rsi_series(closes, period=14):
    """Wilder RSI 전체 시계열 (앞 period개는 None)."""
    out = [None] * len(closes)
    if len(closes) <= period:
        return out
    gains = [max(closes[i] - closes[i - 1], 0.0) for i in range(1, len(closes))]
    losses = [max(closes[i - 1] - closes[i], 0.0) for i in range(1, len(closes))]
    ag = sum(gains[:period]) / period
    al = sum(losses[:period]) / period
    out[period] = 100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)
    for i in range(period + 1, len(closes)):
        ag = (ag * (period - 1) + gains[i - 1]) / period
        al = (al * (period - 1) + losses[i - 1]) / period
        out[i] = 100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)
    return out


def stoch_slow(highs, lows, closes, k=12, slow_k=5, slow_d=5):
    """Stochastic Slow — %K = SMA(Fast %K, slow_k), %D = SMA(%K, slow_d)."""
    n = len(closes)
    fast = [None] * n
    for i in range(k - 1, n):
        hh = max(highs[i - k + 1:i + 1])
        ll = min(lows[i - k + 1:i + 1])
        fast[i] = 50.0 if hh == ll else (closes[i] - ll) / (hh - ll) * 100.0
    kk = [None] * n
    for i in range(k - 1 + slow_k - 1, n):
        seg = fast[i - slow_k + 1:i + 1]
        if all(x is not None for x in seg):
            kk[i] = sum(seg) / slow_k
    dd = [None] * n
    for i in range(k - 1 + slow_k - 1 + slow_d - 1, n):
        seg = kk[i - slow_d + 1:i + 1]
        if all(x is not None for x in seg):
            dd[i] = sum(seg) / slow_d
    return kk, dd


def ema_series(vals, n):
    a = 2.0 / (n + 1)
    out = []
    for i, v in enumerate(vals):
        out.append(v if i == 0 else out[-1] + a * (v - out[-1]))
    return out


def macd_series(closes, fast=12, slow=26, sig=9):
    ef, es = ema_series(closes, fast), ema_series(closes, slow)
    macd = [a - b for a, b in zip(ef, es)]
    signal = ema_series(macd, sig)
    return macd, signal


def last_golden_cross(a, b, lookback=10):
    """a 가 b 를 아래에서 위로 뚫은 가장 최근 봉까지의 거리 (0 = 이번 봉). 없으면 None."""
    n = min(len(a), len(b))
    for i in range(n - 1, max(0, n - 1 - lookback), -1):
        if a[i] is None or b[i] is None or a[i - 1] is None or b[i - 1] is None:
            continue
        if a[i] > b[i] and a[i - 1] <= b[i - 1]:
            return n - 1 - i
    return None


def judge_cross(stoch_ago, macd_ago, cross_within=None):
    """(v50) 스토캐스틱·MACD 상향 교차 구분.
    sync = 같은 60분 확정봉(cross_ago == 0)에서 둘 다 상향 교차 · seq = 1~N봉 차이 · none = 교차 없음/범위 밖."""
    w = PARAMS["cross_within"] if cross_within is None else cross_within
    if stoch_ago is None or macd_ago is None:
        return "none"
    if stoch_ago > w or macd_ago > w:
        return "none"
    if stoch_ago == 0 and macd_ago == 0:
        return "sync"
    if abs(stoch_ago - macd_ago) <= w:
        return "seq"
    return "none"


def judge_states(is_a, below_ma20, a_broken, rsi_touch, rsi_strict_hit,
                 cross_mode, stoch_recent, macd_recent):
    """(v50) A(추세 눌림)·B(과매도 반등) 상태를 서로 독립적으로 판정한다.
    - A: 60분 확정 종가가 20일선 아래로 이탈(a_broken)하면 B 조건과 무관하게 a_state='broken' 유지.
    - B: 20일선 아래 과매도 반등 관찰 목록 — A 상태를 덮어쓰지 않는다.
    - strict_trigger: RSI ≤ rsi_strict(strict_hit) 이고 같은 봉 동시 교차(sync)일 때만 True.
    """
    both_cross = cross_mode != "none"
    if is_a:
        if a_broken:
            a_state = "broken"
        elif rsi_touch and both_cross:
            a_state = "trigger"
        elif rsi_touch or stoch_recent or macd_recent:
            a_state = "near"
        else:
            a_state = "watching"
    else:
        a_state = "none"
    if below_ma20:
        if rsi_touch and both_cross:
            b_state = "trigger"
        elif rsi_touch:
            b_state = "near"
        else:
            b_state = "watching"
    else:
        b_state = "none"
    strict_trigger = bool(rsi_strict_hit and cross_mode == "sync")
    return a_state, b_state, strict_trigger


# ---------------------------------------------------------------- v59: 내 조건으로 좁히기용 판정 (순수 함수)
def bar_complete(bar_key, now):
    """60분봉 키("YYYYMMDDHH00") 가 now 기준으로 완성됐는지.
    09~14시 봉은 다음 정시, 15시 봉은 15:30 마감. 날짜가 지났으면 완성."""
    try:
        y, m, d, hh = int(bar_key[:4]), int(bar_key[4:6]), int(bar_key[6:8]), int(bar_key[8:10])
        if now.tzinfo is None:
            now = now.replace(tzinfo=KST)
        if not (9 <= hh <= 15):
            return True
        end = dt.datetime(y, m, d, 15, 30, tzinfo=KST) if hh == 15 else dt.datetime(y, m, d, hh + 1, 0, tzinfo=KST)
        return now >= end
    except Exception:  # noqa: BLE001
        return False


def pullback_info(price, ma5, ma10, ma20, below_ma20):
    """눌림목 — 일봉 종가 SMA 5·10·20 기준 (60분봉 이평선 금지). 5일선 ≥ 현재가 ≥ 10일선."""
    return {
        "ma5": round(ma5), "ma10": round(ma10), "ma20": round(ma20),
        "between_5_10": bool(ma5 >= price >= ma10),
        "diff5": round(price - ma5), "diff10": round(price - ma10), "diff20": round(price - ma20),
        "gap5_pct": round((price / ma5 - 1) * 100, 2) if ma5 else None,
        "gap10_pct": round((price / ma10 - 1) * 100, 2) if ma10 else None,
        "gap20_pct": round((price / ma20 - 1) * 100, 2) if ma20 else None,
        "below_ma20": bool(below_ma20),
    }


def orange_info(rsi_now, rsi_min, rsi_min_ago, last_complete):
    """주황땡땡이 — 60분봉 RSI(14) 최근 5봉 최저 ≤ 14. 일반 과매도(≤30)와 구분."""
    hit = rsi_min is not None and rsi_min <= PARAMS["rsi_strict"]
    provisional = bool(hit and rsi_min_ago == 0 and not last_complete)
    return {
        "rsi_period": PARAMS["rsi_period"],
        "current": round(rsi_now, 1) if rsi_now is not None else None,
        "min5": round(rsi_min, 1) if rsi_min is not None else None,
        "min_ago": rsi_min_ago,
        "threshold": PARAMS["rsi_strict"],
        "hit": bool(hit),
        "provisional": provisional,
        "oversold30": bool(rsi_min is not None and rsi_min <= PARAMS["rsi_oversold"]),
        "lookback_bars": PARAMS["rsi_touch_bars"],
    }


def yellow_info(stoch_ago, macd_ago, cross_mode, last_complete, end_known=True):
    """노란신호 근사 (v60 확정 엄격화) — 스토캐스틱(12,5,5)과 MACD(12,26,9)의 상향 교차가
    **최근 마감한 같은 60분봉**에서 동시에 나야 확정.
    - 장중 새 봉이 진행 중이면 직전 마감봉(cross_ago == 1)의 동시 교차를 본다. 진행 중인 봉(cross_ago == 0, 미완성)은 「잠정」.
    - 1~2봉 차이의 순차 교차(seq)는 확정 충족이 아니다(제외).
    - end_known: 그 봉의 1분봉이 끝 분(:59 · 15시 봉은 15:30)까지 찼는지 (last_minute/prev_minute).
      false 면 「unknown(마감 미확인)」. 기본 True.
    ⚠ 음봉의달인 원본 수식 미확인 — K-Market 자체 근사 기준."""
    cw = PARAMS["cross_within"]
    s_ok = bool(stoch_ago is not None and stoch_ago <= cw)
    m_ok = bool(macd_ago is not None and macd_ago <= cw)
    both = s_ok and m_ok
    sync = bool(both and stoch_ago == macd_ago)
    seq = bool(both and not sync)
    sync_ago = stoch_ago if sync else None
    provisional = bool(sync and sync_ago == 0 and last_complete is False)
    eligible = bool(sync and sync_ago == (0 if last_complete else 1))
    if provisional:
        state = "provisional"
    elif sync and (last_complete is None or (eligible and not end_known)):
        state = "unknown"
    elif eligible:
        state = "pass"
    else:
        state = "fail"
    return {
        "stoch_cross": s_ok, "macd_cross": m_ok,
        "stoch_ago": stoch_ago, "macd_ago": macd_ago,
        "sync": sync, "seq": seq, "mode": "sync" if sync else ("seq" if seq else "none"),
        "provisional": provisional, "state": state,
        "cross_within": cw,
        "approx": True,
    }


def minute_tail_ok(stamp):
    """v60: 1분봉 시각(YYYYMMDDHHMM)이 그 60분봉의 마지막 분인지 — 09~14시 봉은 :59, 15시 봉은 15:30."""
    s = str(stamp or "")
    if not re.fullmatch(r"\d{12}", s):
        return False
    return s[-2:] == ("30" if s[8:10] == "15" else "59")


# ---------------------------------------------------------------- 네이버 1분봉 → 60분봉
def minutes_60(code):
    """네이버 1분봉(fchart) → [(YYYYMMDDHHMM, 종가, 그 분 거래량)] · 정규장 09:00~15:30만.
    네이버 1분봉 거래량은 그날 누적값이라 앞 분과의 차이를 그 분 거래량으로 쓴다 (screen_golden 과 같은 방식)."""
    t = get(f"https://fchart.stock.naver.com/sise.nhn?symbol={code}&timeframe=minute"
            f"&count={PARAMS['minute_count']}&requestType=0").text
    out, day, cum = [], None, 0.0
    for d in re.findall(r'data="([^"]+)"', t):
        f = d.split("|")
        if len(f) < 6 or len(f[0]) != 12 or f[4] in ("", "null"):
            continue
        ts, hhmm = f[0], f[0][8:12]
        if not ("0900" <= hhmm <= "1530"):     # 시간외(넥스트레이드·시간외단일가)는 봉에서 제외
            continue
        c = float(f[4])
        total = float(f[5]) if f[5] not in ("", "null") else 0.0
        if ts[:8] != day:                      # 날짜가 바뀌면 누적 거래량 초기화
            day, cum = ts[:8], 0.0
        out.append((ts, c, max(0.0, total - cum)))
        cum = total
    return out


def bars60(mins):
    """1분봉 → 60분봉 (09시대, 10시대 … 15시대 7봉/일).
    시가 = 그 봉 첫 1분 종가, 고·저 = 봉 안 1분 종가의 최대·최소, 거래량 = 봉 안 거래량 합.
    t = 그 봉의 마지막 1분 시각(YYYYMMDDHHMM) — v60: 봉이 끝 분까지 찼는지 확인용."""
    out, order = {}, []
    for ts, c, v in mins:
        k = ts[:8] + ts[8:10] + "00"
        b = out.get(k)
        if b is None:
            out[k] = {"k": k, "o": c, "h": c, "l": c, "c": c, "v": v, "t": ts}
            order.append(k)
        else:
            b["h"] = max(b["h"], c)
            b["l"] = min(b["l"], c)
            b["c"] = c
            b["v"] += v
            b["t"] = ts
    return [out[k] for k in order]


# ---------------------------------------------------------------- 종목 하나
def analyze(pair):
    name, code = pair
    r = {"code": code, "name": name, "item": None, "err": None, "skip": None}
    try:
        drows = [x for x in history(code, days=120) if x.get("close")]
        if len(drows) < PARAMS["ma20"] + 5:
            r["skip"] = "일봉 부족"
            return r
        b = bars60(minutes_60(code))
    except Exception as e:  # noqa: BLE001
        r["err"] = str(e)[:90]
        return r
    if len(b) < PARAMS["min_bars60"]:
        r["skip"] = f"60분봉 부족({len(b)})"
        return r

    n = len(b)
    closes = [x["c"] for x in b]
    highs = [x["h"] for x in b]
    lows = [x["l"] for x in b]
    last60 = closes[-1]

    # ---- 일봉 종가 이동평균 (현재)
    dcl = [x["close"] for x in drows]
    last_di = len(drows) - 1
    didx = {x["date"]: i for i, x in enumerate(drows)}
    ma5 = sma(dcl, PARAMS["ma5"], last_di)
    ma10 = sma(dcl, PARAMS["ma10"], last_di)
    ma20 = sma(dcl, PARAMS["ma20"], last_di)
    if ma5 is None or ma10 is None or ma20 is None:
        r["skip"] = "일봉 이평 계산 불가"
        return r
    ma_min, ma_max = min(ma5, ma10, ma20), max(ma5, ma10, ma20)
    live = LIVE_ROWS.get(code)
    cur_price = float(live[0]) if live and live[0] else dcl[-1]      # 현재가(정규장 종가) — 네이버 일봉 종가는 시간외가 섞여서
    above_all_now = cur_price > ma_max
    below_ma20 = cur_price < ma20

    # ---- 60분봉 지표 (2단계)
    rsi_all = rsi_series(closes, PARAMS["rsi_period"])
    rsi_win_idx = [i for i in range(max(0, n - PARAMS["rsi_touch_bars"]), n) if rsi_all[i] is not None]
    rsi_win = [rsi_all[i] for i in rsi_win_idx]
    rsi_now = rsi_all[-1]
    rsi_min = min(rsi_win) if rsi_win else None
    rsi_min_ago = (n - 1 - max(i for i in rsi_win_idx if rsi_all[i] == rsi_min)) if rsi_win else None   # v59: 최저가 난 봉
    rsi_prev = next((x for x in reversed(rsi_all[:-1]) if x is not None), None)
    rsi_touch = rsi_min is not None and rsi_min <= PARAMS["rsi_oversold"]
    rsi_strict_hit = rsi_min is not None and rsi_min <= PARAMS["rsi_strict"]
    last_complete = bar_complete(b[-1]["k"], NOW or dt.datetime.now(KST))   # v59: 마지막 봉 완성 여부
    last_minute = b[-1].get("t")                      # v60: 마지막 봉의 끝 1분 시각
    prev_minute = b[-2].get("t") if n > 1 else None   # v60: 직전 봉의 끝 1분 시각

    slowk, slowd = stoch_slow(highs, lows, closes, PARAMS["stoch_k"], PARAMS["stoch_slow_k"], PARAMS["stoch_slow_d"])
    stoch_ago = last_golden_cross(slowk, slowd, PARAMS["cross_lookback"])
    macd, signal = macd_series(closes, PARAMS["macd_fast"], PARAMS["macd_slow"], PARAMS["macd_signal"])
    macd_ago = last_golden_cross(macd, signal, PARAMS["cross_lookback"])
    stoch_recent = stoch_ago is not None and stoch_ago <= PARAMS["cross_within"]
    macd_recent = macd_ago is not None and macd_ago <= PARAMS["cross_within"]
    cross_mode = judge_cross(stoch_ago, macd_ago)          # (v50) sync / seq / none
    both_cross = cross_mode != "none"
    # v60 노란신호 엄격화 — 최근 마감한 같은 봉(동시 교차)만 확정. 봉이 끝 분까지 찼는지(end_known)도 본다.
    sync_ago = stoch_ago if (stoch_ago is not None and macd_ago is not None and stoch_ago == macd_ago) else None
    if sync_ago == 0:
        y_end_known = True if last_minute is None else minute_tail_ok(last_minute)   # t 가 없는 합성·구형 봉은 예전처럼 통과
    elif sync_ago == 1:
        y_end_known = minute_tail_ok(prev_minute)
    else:
        y_end_known = False

    # ---- 1단계 · 60분봉 황금봉 (최근 valid_days 거래일 · valid_bars 봉 안)
    #      모든 황금봉을 gold_bars 에 누적(gold_count · first_gold_bar)하고,
    #      그중 「3선 위 / 3선 안」인 가장 최근 봉을 패턴 A 적격(gold)으로 삼는다.
    gold_bars = []
    for i in range(max(1, n - PARAMS["valid_bars"]), n):
        cur, prev = b[i], b[i - 1]
        if not (cur["v"] > 0 and prev["v"] > 0 and cur["o"] > 0 and cur["c"] > 0):
            continue
        vx = cur["v"] / prev["v"]
        rise = (cur["c"] / cur["o"] - 1) * 100
        if not (vx >= PARAMS["gold_vx"] - 1e-9 and rise >= PARAMS["gold_rise"] - 1e-9):
            continue
        date_iso = f"{cur['k'][:4]}-{cur['k'][4:6]}-{cur['k'][6:8]}"
        di = didx.get(date_iso)
        if di is None:
            if date_iso >= drows[-1]["date"]:      # 오늘 봉이 아직 일봉에 없으면 마지막 일봉 사용
                di = last_di
            else:
                continue
        days_ago = last_di - di
        if days_ago > PARAMS["valid_days"]:
            continue
        g5 = sma(dcl, PARAMS["ma5"], di)
        g10 = sma(dcl, PARAMS["ma10"], di)
        g20 = sma(dcl, PARAMS["ma20"], di)
        if g5 is None or g10 is None or g20 is None:
            continue
        gmin, gmax = min(g5, g10, g20), max(g5, g10, g20)
        above = cur["c"] > gmax                                   # 3선 위
        in_band = (gmin <= cur["c"] <= gmax) or any(cur["l"] <= m <= cur["h"] for m in (g5, g10, g20))  # 3선 안(관통 포함)
        pos = "in_band" if in_band else ("above_all" if above else "below")
        gold_bars.append({
            "bar": cur["k"], "date": date_iso, "time": f"{cur['k'][8:10]}:{cur['k'][10:12]}",
            "ago_bar": n - 1 - i, "days_ago": days_ago,
            "open": round(cur["o"], 2), "high": round(cur["h"], 2), "low": round(cur["l"], 2), "close": round(cur["c"], 2),
            "vx": round(vx, 2), "rise": round(rise, 2),
            "amt": round((cur["o"] + cur["h"] + cur["l"] + cur["c"]) / 4 * cur["v"]),
            "above_all": above, "in_band": in_band, "pos": pos,
            "above_3ma": bool(pos == "above_all"),   # v59: 「3선 위」 — 종가가 3선 모두 위이고 봉이 선을 관통하지 않음
            "band": "3선 안" if in_band else ("3선 위" if above else "3선 아래"),
            "ma_at_gold": {"ma5": round(g5), "ma10": round(g10), "ma20": round(g20), "ma_min": round(gmin), "ma_max": round(gmax)},
            "qualifies": bool(above or in_band),
        })
    gold_count = len(gold_bars)
    first_gold = gold_bars[0] if gold_bars else None
    first_gold_bar = None if first_gold is None else {
        k: first_gold[k] for k in ("bar", "date", "time", "close", "pos", "band", "vx", "rise", "days_ago")
    }
    qual = [g for g in gold_bars if g["qualifies"]]
    gold = None
    if qual:
        gold = {k: v for k, v in qual[-1].items() if k != "qualifies"}   # 가장 최근 적격(3선 위/3선 안) 황금봉

    # ---- 패턴 판정 (v50 — A/B 독립 상태 · 교차 구분 · 엄격 조건 분리)
    is_a = gold is not None
    is_b = below_ma20 and rsi_touch
    a_broken = bool(is_a and last60 < ma20)   # 60분 확정 종가가 일봉 20일선 아래로 이탈
    a_state, b_state, strict_trigger = judge_states(
        is_a, below_ma20, a_broken, rsi_touch, rsi_strict_hit, cross_mode, stoch_recent, macd_recent)
    if not (is_a or is_b):
        r["skip"] = "패턴 A·B 모두 아님"
        return r
    # legacy status — 하위 호환: A 이탈은 B 조건이 있어도 'broken'(B 가 A 이탈을 덮어쓰지 않는다)
    if a_state == "broken":
        status = "broken"
    elif a_state != "none":
        status = a_state
    elif b_state in ("trigger", "near"):
        status = b_state
    else:
        status = "watching"
    pattern = "AB" if (is_a and is_b) else ("A" if is_a else "B")

    # ---- 현재가 · 등락률
    price = cur_price
    if live and len(live) > 1 and live[1] is not None:
        rise_today = float(live[1]) * 100
    else:
        rise_today = (dcl[-1] / dcl[-2] - 1) * 100 if len(dcl) > 1 else 0.0

    # ---- 한 줄 설명 (v50 — A/B 독립 상태 · 교차 구분 · 엄격 조건)
    when = f"{int(gold['date'][5:7])}/{int(gold['date'][8:10])} {gold['time']}" if gold else ""
    if is_a and is_b:
        head = f"일봉 20일선 아래 · 60분봉 황금봉({when}) {gold['band']} · RSI {rsi_min:.1f} 과매도 터치"
    elif is_a:
        head = f"60분봉 황금봉({when}) {gold['band']}에서 발생"
    else:
        head = f"일봉 20일선 아래 · 60분봉 RSI {rsi_min:.1f} 과매도 터치"
    cross_note = []
    if stoch_recent:
        cross_note.append(f"스토캐스틱 골든{' (이번 봉)' if stoch_ago == 0 else f' {stoch_ago}봉 전'}")
    if macd_recent:
        cross_note.append(f"MACD 골든{' (이번 봉)' if macd_ago == 0 else f' {macd_ago}봉 전'}")
    cross_txt = " · ".join(cross_note)
    if cross_mode == "sync":
        cross_txt = (cross_txt + " → 동시 교차").strip()
    elif cross_mode == "seq":
        cross_txt = (cross_txt + " → 순차 교차").strip()
    parts = []
    if is_a:
        if a_state == "broken":
            parts.append("60분 확정 종가가 일봉 20일선 아래로 이탈 → A 추세 눌림 후보 제외")
        elif a_state == "trigger":
            parts.append(f"{cross_txt} → A 매수 타점" + (" (엄격 충족)" if strict_trigger else " (일반 조건)"))
        elif a_state == "near":
            bits = []
            if rsi_touch:
                bits.append(f"RSI {rsi_min:.1f} 과매도 터치")
            if cross_txt:
                bits.append(cross_txt)
            if not bits:
                bits.append("과매도 터치 후 반등 대기")
            parts.append(" · ".join(bits) + " → A 발사 임박")
        else:
            parts.append("A 대기 — RSI 과매도·골든크로스 대기")
    if b_state != "none":
        if b_state == "trigger":
            parts.append("B 과매도 반등 관찰" + (f" — {cross_txt} → 반등 신호(관찰)" if cross_txt else ""))
        elif b_state == "near":
            parts.append(f"B 과매도 반등 관찰 — RSI {rsi_min:.1f} 과매도 터치" if rsi_min is not None else "B 과매도 반등 관찰")
        else:
            parts.append("B 관찰 대기 — 일봉 20일선 아래 · 60분 RSI 과매도 터치 대기")
    reason = f"{head} · " + " · ".join(parts)

    item = {
        "code": code, "name": name,
        "price": round(price),
        "rise": round(rise_today, 2),
        "status": status,
        "pattern": pattern,
        "patterns": [p for p in ("A", "B") if p in pattern],
        "a_state": a_state,
        "b_state": b_state,
        "a_broken": a_broken,
        "pattern_states": {"A": a_state, "B": b_state},
        "cross_mode": cross_mode,
        "strict_trigger": strict_trigger,
        "broken": a_broken,
        "gold_bar": gold,
        "gold_count": gold_count,
        "first_gold_bar": first_gold_bar,
        "daily_ma": {"ma5": round(ma5), "ma10": round(ma10), "ma20": round(ma20),
                     "ma_min": round(ma_min), "ma_max": round(ma_max),
                     "above_all": above_all_now, "below_ma20": below_ma20,
                     "vs_ma20": round((cur_price / ma20 - 1) * 100, 2)},
        "rsi": {"value": round(rsi_now, 1) if rsi_now is not None else None,
                "rsi_min": round(rsi_min, 1) if rsi_min is not None else None,
                "min_ago": rsi_min_ago,   # v59: 최근 5봉 최저 RSI 가 난 봉까지의 거리 (0 = 마지막 봉)
                "prev": round(rsi_prev, 1) if rsi_prev is not None else None,
                "touch": rsi_touch, "strict_hit": rsi_strict_hit,
                "period": PARAMS["rsi_period"], "strict_threshold": PARAMS["rsi_strict"],
                "touch_bars": PARAMS["rsi_touch_bars"]},
        "stoch": {"k": round(slowk[-1], 1) if slowk[-1] is not None else None,
                  "d": round(slowd[-1], 1) if slowd[-1] is not None else None,
                  "cross_ago": stoch_ago, "recent": stoch_recent},
        "macd": {"macd": round(macd[-1], 2), "signal": round(signal[-1], 2),
                 "cross_ago": macd_ago, "recent": macd_recent},
        "last_bar": b[-1]["k"], "last_close": round(last60),
        # ---- v59: 「내 조건으로 좁히기」용 필드 (기존 키 그대로 · 하위 호환) ----
        "bar_complete": bool(last_complete),
        "pullback": pullback_info(cur_price, ma5, ma10, ma20, below_ma20),
        "orange": orange_info(rsi_now, rsi_min, rsi_min_ago, last_complete),
        "yellow": yellow_info(stoch_ago, macd_ago, cross_mode, last_complete, end_known=y_end_known),
        # ---- v60: 마지막 봉·직전 봉의 끝 1분 시각 (있을 때만 — conditions.js endKnown 확인용) ----
        **({"last_minute": last_minute} if last_minute else {}),
        **({"prev_minute": prev_minute} if prev_minute else {}),
        "reason": reason,
    }
    r["item"] = item
    return r


# ---------------------------------------------------------------- 후보 종목 풀
def build_pool():
    """data/golden.json 의 60분봉·5분봉 황금봉 종목 + data/live.json 거래대금 상위 → 최대 pool_max(120)종목."""
    listing = load(DATA / "stocks.json", []) or []
    by = {r[1]: r[0] for r in listing if len(r) > 1}
    g = load(DATA / "golden.json", {}) or {}
    rows = [x for x in (g.get("rows") or []) if x.get("code") in by]

    def pick(tf, top):
        vx, rise = GOLD_DEF[tf]
        c = [x for x in rows if x.get("tf") == tf and (x.get("vx") or 0) >= vx and (x.get("rise") or 0) >= rise]
        c.sort(key=lambda x: (-(x.get("amt") or 0), x.get("days") if x.get("days") is not None else 99,
                              x.get("ago") if x.get("ago") is not None else 99))
        return c[:top], len(c)

    p60, n60 = pick("60", PARAMS["pool_gold60_top"])
    p5, _ = pick("5", PARAMS["pool_gold5_top"])
    live = load(DATA / "live.json", {}) or {}
    amt_ranked = sorted(((c, v[2]) for c, v in (live.get("rows") or {}).items()
                         if c in by and isinstance(v, list) and len(v) > 2 and v[2]), key=lambda kv: -kv[1])
    pamt = amt_ranked[:PARAMS["pool_amt_top"]]

    out, seen = [], set()
    info = {"gold60": 0, "amt": 0, "gold5": 0, "gold60_all": n60}
    for key, codes in (("gold60", [x["code"] for x in p60]),
                       ("amt", [c for c, _ in pamt]),
                       ("gold5", [x["code"] for x in p5])):
        for code in codes:
            if code in seen or len(out) >= PARAMS["pool_max"]:
                continue
            seen.add(code)
            info[key] += 1
            out.append((by[code], code))
    return out, info


# ---------------------------------------------------------------- 집계 · 저장
STATUS_ORDER = {"trigger": 0, "near": 1, "watching": 2, "broken": 3}


def _count(items):
    st = {"trigger": 0, "near": 0, "watching": 0, "broken": 0}
    for it in items:
        st[it["status"]] = st.get(it["status"], 0) + 1
    return st


def count_all(items):
    tot = _count(items)
    a_items = [x for x in items if "A" in x["pattern"]]
    b_items = [x for x in items if "B" in x["pattern"]]
    ca, cb = _count(a_items), _count(b_items)
    a_states = {"trigger": 0, "near": 0, "watching": 0, "broken": 0, "none": 0}
    b_states = {"trigger": 0, "near": 0, "watching": 0, "none": 0}
    for x in items:
        a_states[x.get("a_state", "none")] = a_states.get(x.get("a_state", "none"), 0) + 1
        b_states[x.get("b_state", "none")] = b_states.get(x.get("b_state", "none"), 0) + 1
    return {
        "watching": tot["watching"], "near": tot["near"], "trigger": tot["trigger"], "broken": tot["broken"],
        "total": tot["trigger"] + tot["near"] + tot["watching"],
        "A": {"total": ca["trigger"] + ca["near"] + ca["watching"], **ca},
        "B": {"total": cb["trigger"] + cb["near"] + cb["watching"], **cb},
        "A_broken": a_states["broken"],
        "B_only": sum(1 for x in items if x.get("pattern") == "B"),
        "B_observe": b_states["trigger"] + b_states["near"],
        "below_ma20": sum(1 for x in items if (x.get("daily_ma") or {}).get("below_ma20")),
        "strict_trigger": sum(1 for x in items if x.get("strict_trigger")),
        "cross_mode": {m: sum(1 for x in items if x.get("cross_mode") == m) for m in ("sync", "seq", "none")},
        "states": {"A": a_states, "B": b_states},
    }


def run_scan(now=None, save_file=True):
    t0 = time.time()
    now = now or dt.datetime.now(KST)
    global LIVE_ROWS, NOW
    NOW = now
    LIVE_ROWS = (load(DATA / "live.json", {}) or {}).get("rows") or {}
    pool, pinfo = build_pool()
    limit = int(os.environ.get("ENTRY_LIMIT", "0") or 0)
    if limit:
        pool = pool[:limit]
    print(f"[타점] 후보 {len(pool)}종목 (60분 황금봉 {pinfo['gold60']} · 거래대금 {pinfo['amt']} · 5분 황금봉 {pinfo['gold5']})"
          f" · RSI {PARAMS['rsi_period']}({PARAMS['rsi_oversold']}) · Stoch {PARAMS['stoch_k']},{PARAMS['stoch_slow_k']},{PARAMS['stoch_slow_d']}"
          f" · MACD {PARAMS['macd_fast']},{PARAMS['macd_slow']},{PARAMS['macd_signal']}")
    with ThreadPoolExecutor(int(os.environ.get("ENTRY_WORKERS", "8"))) as ex:
        res = list(ex.map(analyze, pool))
    errs = [x for x in res if x.get("err")]
    for x in errs[:8]:
        print(f"  [오류] {x['name']}({x['code']}): {x['err']}")
    items = [x["item"] for x in res if x.get("item")]
    items.sort(key=lambda it: (STATUS_ORDER.get(it["status"], 9),
                               it["rsi"]["rsi_min"] if it["rsi"]["rsi_min"] is not None else 999,
                               (it["gold_bar"] or {}).get("days_ago", 99)))
    counts = count_all(items)
    out = {
        "as_of": now.isoformat(timespec="seconds"),
        "closed": (now.hour * 60 + now.minute >= 15 * 60 + 35),
        "params": PARAMS,
        "counts": counts,
        "pool": {"total": len(pool), **pinfo},
        "scanned": sum(1 for x in res if not x.get("err") and not x.get("skip")),
        "errors": len(errs),
        "items": items,
    }
    if save_file:
        save(ENTRY, out, compact=True)
        # v60: entry.json 을 새로 저장한 시점의 홈 후보(최대 3)를 공통 복기 기록에 남긴다 — 실패해도 스캔은 정상.
        try:
            import formula_journal
            formula_journal.record(out, live=load(DATA / "live.json", {}) or {}, now=now)
        except Exception as e:  # noqa: BLE001
            print(f"  [검색식 복기] 기록 건너뜀: {e}")
        # v61: 홈 후보(최대 3종목)가 바뀌면 그 종목의 수급·뉴스·공시를 자동으로 따라가 수집한다.
        #    관심 종목 등록과 무관 · 대상이 그대로이고 오늘이면 건너뜀 · 실패해도 스캔은 정상.
        try:
            import home_analysis
            if getattr(home_analysis, "suspended", False):
                pass  # update_data.main 이 직접(더 넓은 자료로) 수집한다
            else:
                # 저장 위치는 ENTRY 와 같은 폴더 기준 — 보통 data/companies · data/home_analysis.json,
                # 테스트에서 ENTRY 를 임시 파일로 바꿔도 실제 data/ 를 건드리지 않는다.
                r = home_analysis.maybe_collect(now, entry=out, comp_dir=ENTRY.parent / "companies",
                                                state_path=ENTRY.parent / "home_analysis.json")
                if r and not r.get("skipped"):
                    print(f"  [기업분석] 홈 후보 {len(r['targets'])}종목 수집 — " + ", ".join(t["code"] for t in r["targets"]))
        except Exception as e:  # noqa: BLE001
            print(f"  [기업분석] 자동 수집 건너뜀: {e}")
    print(f"[타점] 결과 — 활성 {counts['total']}종목 · 타점(trigger) {counts['trigger']} · 임박(near) {counts['near']}"
          f" · 대기(watching) {counts['watching']} · 제외(broken) {counts['broken']}"
          f" | 패턴 A {counts['A']['total']} (타점 {counts['A']['trigger']}·임박 {counts['A']['near']}·대기 {counts['A']['watching']}·제외 {counts['A']['broken']})"
          f" · A 이탈 {counts['A_broken']} · 패턴 B {counts['B']['total']} (타점 {counts['B']['trigger']}·임박 {counts['B']['near']}·관찰 {counts['B_observe']}·B단독 {counts['B_only']})"
          f" · 엄격 충족 {counts['strict_trigger']} · 교차 동시 {counts['cross_mode']['sync']}/순차 {counts['cross_mode']['seq']}"
          f" · 오류 {len(errs)} · {time.time() - t0:.0f}초")
    for it in items:
        if it["status"] in ("trigger", "near"):
            print(f"  [{it['status']}] {it['name']}({it['code']}) {it['pattern']} · {it['price']:,}원 {it['rise']:+.2f}% — {it['reason']}")
    if save_file:
        print(f"[저장] {ENTRY.relative_to(ENTRY.parent.parent)} {ENTRY.stat().st_size / 1024:.0f}KB · "
              f"{time.time() - t0:.0f}초")
    return out


def collect_and_save_if_stale(now=None, force=False):
    """자동 갱신용 — 마지막 스캔이 쿨다운(45분)보다 오래됐을 때만 다시 스캔해 data/entry.json 저장.
    force=True 면 장 마감(close) 뒤 한 번 더 — 쿨다운을 건너뛰고 마감 확정 데이터로 스캔한다.
    실패해도 호출한 쪽(시세·황금봉·뉴스 갱신)을 막지 않도록 호출부에서 try/except 로 감싼다."""
    now = now or dt.datetime.now(KST)
    if now.tzinfo is None:
        now = now.replace(tzinfo=KST)
    cur = load(ENTRY, {}) or {}
    if not force and cur.get("as_of"):
        try:
            t = dt.datetime.fromisoformat(str(cur["as_of"]))
            if t.tzinfo is None:
                t = t.replace(tzinfo=KST)
            age = (now - t).total_seconds() / 60.0
            if 0 <= age < PARAMS["cooldown_min"]:
                print(f"[타점] {age:.0f}분 전 갱신({cur['as_of']}) → {PARAMS['cooldown_min']}분 쿨다운, 건너뜀")
                return False
        except Exception:  # noqa: BLE001
            pass
    try:
        from review import is_trading
        if not is_trading(now.date()):
            print(f"[타점] {now.date()} 휴장일 → 건너뜀")
            return False
    except Exception:  # noqa: BLE001
        if now.weekday() >= 5:
            print(f"[타점] 주말({now.date()}) → 건너뜀")
            return False
    run_scan(now=now, save_file=True)
    return True


if __name__ == "__main__":
    run_scan(save_file=os.environ.get("ENTRY_FILE", "1") != "0")
