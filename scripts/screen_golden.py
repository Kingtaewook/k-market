"""황금봉 검색기 (태욱 키움 조건검색식, 2026-12-16)

키움 「황금봉」 수식 — 공통
    V > V(1) × (1 + V비율/100)   and   C > O × (1 + 상승률/100)
  [일봉 황금봉]   V비율 500 · 상승률 5  →  거래량이 전일의 6.0배 초과  and  종가 > 시가 × 1.05
  [60분봉 황금봉] V비율 200 · 상승률 2  →  거래량이 전 봉의 3.0배 초과  and  종가 > 시가 × 1.02
  [5분봉 황금봉]  확정 수식 (2026-12-30, 음달 「핵심전략」 #20834 — 위 공통식에서 바뀜)
      B = (((L + H + O + C) / 4 * V) / 100000000);   // 억 원 단위 거래대금 근사 — amt(원) ÷ 1e8 = amt5_b
      B > 90  and  C > O  and  C > O * 1.02  and  V > V(1) * 2  and  O * 1.10 >= C
      [지표변수: 거래대금 90 · 상승 1.02 · 배수 2]
      → 거래대금 90억 초과 · 시가 대비 +2% 초과 ~ +10% 이하 · 전 봉 대비 거래량 2배 초과

화면에서 기준을 바꿔 볼 수 있게 느슨하게(거래량 2배·+1%) 모으고, 실제 배수·상승률을 함께 남긴다.
화면 기본값은 위 수식 그대로(일봉 6.0배·+5%, 60분봉 3.0배·+2%, 5분봉 2배 초과·+2% 초과~+10% 이하·90억 초과).

데이터
  · 일봉: 네이버 일봉(최근 150일) → 최근 20거래일 안의 일봉 황금봉
  · 분봉: 네이버 1분봉(장 시간 09:00~15:30만) → 5분봉·60분봉으로 묶어서 판정.
          1분봉은 종가와 누적 거래량만 주므로, 봉 시가는 그 봉 첫 1분의 종가,
          고·저는 봉 안 1분 종가의 최대·최소로 계산한다(1분 이내 오차).

저장: data/golden.json (화면이 읽음) · golden_result.json (실행 기록, 아티팩트용)
       종목·시간봉마다 '가장 최근 황금봉 한 줄'만 남기고, 그 안에서 몇 번 나왔는지(n)를 함께 남긴다.

1순위 필터 (2026-12-25) — 줄마다 아래 필드를 더 붙인다(기존 필드는 그대로, 화면에서 기본 제외 토글로 숨김)
  warn      data/warnings.json 의 지정(관리종목·투자경고·투자위험·단기과열·거래정지·투자주의 …)
  excl      제외 사유 — 경고 중 관리종목·거래정지·단기과열·투자경고·투자위험 + 스팩 + 점상 (투자주의는 표시만)
  spac      종목명에 스팩·SPAC 포함 · jeomsang 최근 일봉이 점상한가(시=고=저=종, 전일 대비 +25%↑)
  day_amt   당일(최근 거래일) 거래대금 (원) · day_amt_src live|market_all · amt1000 ≥ 1,000억 원
  pos52 52주 위치(0~1) · hi52 52주 고가(원) · hi52_flag "break"(돌파, pos52≥0.995 또는 종가≥hi52) | "near"(근접, ≥0.95) | null

황돌매 2단계 · 5분 거래대금 하한 (v58 · 2026-12-29)
  음봉의달인 「황금봉 돌파 매매」 — 5분봉 황금봉이 확정된 뒤 그 봉의 고가(h)를 이후 봉이 상향 돌파하면
  '돌파 확인'(2차), 반대로 저가(l)를 깨면 무효.
  h · l       봉 고가·저가(원) — 기존 1분봉 묶기 방식 그대로(1분 종가 기준, 1분 이내 오차)
  breakout    최신 5분봉 황금봉 뒤 처음 일어난 사건 — "breakout"(고가 > h) | "invalid"(저가 < l) | null
  breakout_at 사건이 난 봉 시각(YYYYMMDDHHMM) · breakout_c 그 봉 종가 · breakout_amt 그 봉 5분 거래대금(원)
  amt5_b      tf="5" 행의 키움 수식 B (억 원) = ((L+H+O+C)/4 × V) / 1e8 — 기존 amt(원)와 같은 식, 단위만 억 원
  hit5        tf="5" 행이 확정 5분봉 수식(2배 초과 · +2% 초과 ~ +10% 이하 · 90억 초과)을 충족하는지 (반올림 전 값으로 판정)
  amt5_ok     tf="5" 행의 봉 거래대금 > AMT5_MIN(기본 90억 원) — 키움 수식 B > 90
  AMT5_MIN    기본 90억 원(환경변수 G_AMT5_MIN) — 알림(check.sh)과 같은 값, 바꾸려면 이 상수 하나만.
  CAP5        5분봉 상단 캡 +10% (키움 수식 O(0) * 1.10 >= C)
  최상위 hwangdol — 황돌매 집계(strict · strict_amt · breakout · invalid)

실행: python scripts/screen_golden.py                # 장중에도 돌 수 있음(오늘 봉은 미완성 표시)
      G_MODE=close python scripts/screen_golden.py   # 장 마감 뒤: 일봉 확정

⚡ 고속 모드 (G_FAST=1 또는 --fast) — 장중 5분마다 돌리기 위한 좁힌 스캔
  전 종목(2,773)을 다 돌리면 오래 걸려서, 신호가 나올 만한 종목만 골라 돌린다.
    🟣 보라봉  : 최근 20봉 안 보라봉(고가 +15% · 몸통 +9% · 폭 +15%) · 거래대금 500억↑  (member_data 'purple')
    💰 거래대금 : 오늘(장중이면 지금까지) 거래대금 상위 50종목 또는 500억↑            (data/live.json)
  보라봉 자료·장중 시세를 못 읽으면 data/market_all.json 거래대금 상위 100종목으로 대신한다.
  저장은 '고속 풀 종목만' 갱신하고, 풀 밖 종목 줄은 기존 결과(data/golden.json · 회원용 golden) 그대로 둔다.
  회원용 기존 값을 못 읽으면(열쇠 없음·오류) 덮어써서 회원 화면이 줄어들지 않도록 저장을 건너뛴다.
  G_FAST_TOP(50) · G_FAST_AMT(500억) · G_FAST_PWIN(20) · G_FAST_PAMT(500억) · G_FAST_FALLBACK(100) 로 조절.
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
#   5분봉은 2026-12-30 확정 수식: vx > 2.0(초과) · rise > 2.0(초과) · rise <= CAP5(10%) · amt > AMT5_MIN(90억 초과)
DEF = {"d": {"vx": 6.0, "rise": 5.0}, "60": {"vx": 3.0, "rise": 2.0}, "5": {"vx": 2.0, "rise": 2.0}}
CAP5 = 10.0                                                         # 5분봉 상단 캡: O(0) * 1.10 >= C → 시가 대비 +10% 이하
EPS = 1e-9                                                          # 경계값 부동소수점 오차 방지 (1020/1000→2.0000000000000018 등)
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

# ---------------------------------------------------------------- ⚡ 고속 모드 (장중 5분마다)
FAST = os.environ.get("G_FAST", "0") == "1" or "--fast" in sys.argv
F_PWIN = int(os.environ.get("G_FAST_PWIN", "20"))          # 보라봉: 최근 몇 봉 안
F_PAMT = float(os.environ.get("G_FAST_PAMT", "500"))       # 보라봉: 거래대금 하한(억)
F_TOP = int(os.environ.get("G_FAST_TOP", "50"))            # 오늘 거래대금 상위 몇 종목까지
F_AMT = float(os.environ.get("G_FAST_AMT", "500"))         # 오늘 거래대금 하한(억)
F_FALLBACK = int(os.environ.get("G_FAST_FALLBACK", "100"))  # 보라봉·장중 시세가 없을 때: 거래대금 상위 몇 종목

# ---------------------------------------------------------------- 1순위 필터 (2026-12-25)
# 「거·신·황」 1순위 3종: 경고 종목 제외 · 스팩·점상 제외 · 1,000억↑ / 52주 신고가 표시
WARN_EXCL = ("관리종목", "거래정지", "단기과열", "투자경고", "투자위험")   # excl 에 넣는 경고 지정
WARN_TAG_ONLY = ("투자주의",)                                              # warn 에만 남기고 제외하지 않음
AMT_1000 = 1_000 * 100_000_000          # 1,000억 원 (day_amt 는 원 단위)
HI52_BREAK = 0.995                      # 52주 신고가 돌파: pos52 ≥ 0.995 또는 종가 ≥ hi52
HI52_NEAR = 0.95                        # 52주 신고가 근접: pos52 ≥ 0.95
JEOM_CHG = 0.25                         # 점상한가: 전일 종가 대비 +25% 이상 (상한가 +30% 잠금을 보수적으로)
SPAC_RE = re.compile(r"스팩|spac", re.I)

# ---------------------------------------------------------------- 황돌매 2단계 · 5분 거래대금 하한 (v58, 2026-12-29)
# 음봉의달인 「황금봉 돌파 매매」 — 5분봉 황금봉이 확정된 뒤 그 봉 고가(h)를 이후 봉이 넘으면 돌파 확인,
# 저가(l)를 깨면 무효. 5분봉 거래대금 하한은 확정 수식(2026-12-30) B > 거래대금 90 → 기본 90억 원,
# 환경변수 G_AMT5_MIN 으로 바꿀 수 있다(알림 check.sh 의 MIN_AMT 와 같은 값).
AMT5_MIN = int(os.environ.get("G_AMT5_MIN", str(9_000_000_000)))   # 90억 원 (키움 수식 B > 거래대금 90)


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


def golden5_shape(vx, rise):
    """5분봉 확정 수식(2026-12-30) 중 거래대금을 뺀 모양 — V > V(1)*2 (초과) · C > O*1.02 (초과) · C <= O*1.10 (이하).
    C > O 는 C > O*1.02 에 들어 있다. 경계값은 부동소수점 오차(EPS)를 뺀 값으로 비교한다."""
    return (vx is not None and rise is not None
            and vx > DEF["5"]["vx"] + EPS and rise > DEF["5"]["rise"] + EPS and rise <= CAP5 + EPS)


def golden5_hit(vx, rise, amt):
    """5분봉 확정 수식 그대로 — golden5_shape and B > 거래대금 90억 (amt 는 원 단위: B = amt / 1e8).
    반올림 전 값으로 판정한다."""
    return golden5_shape(vx, rise) and amt is not None and amt > AMT5_MIN


def strict_hit(h):
    """행이 그 시간봉의 확정 키움 수식을 충족하는지.
    일봉 6배 이상·+5% 이상 / 60분봉 3배 이상·+2% 이상 / 5분봉 2배 초과·+2% 초과~+10% 이하·거래대금 90억 초과."""
    tf = h.get("tf")
    if tf == "5":
        if isinstance(h.get("hit5"), bool):        # 스캐너가 반올림 전 값으로 판정한 결과 (golden())
            return h["hit5"]
        return golden5_hit(_finite(h.get("vx")), _finite(h.get("rise")), _finite(h.get("amt")))
    d = DEF.get(tf)
    if not d:
        return False
    vx, rise = _finite(h.get("vx")), _finite(h.get("rise"))
    return vx is not None and rise is not None and vx >= d["vx"] and rise >= d["rise"]


def golden(bars_, tf):
    """황금봉 판정 — 최근 WINDOW[tf]봉 안에서 느슨한 기준을 넘은 봉을 모아
    가장 최근 봉 한 줄 + 그 안에서 몇 번 나왔는지(n)를 돌려준다.
    봉 고가·저가(h·l)도 함께 남기고, 5분봉이면 그 뒤의 고가 돌파/저가 이탈(breakout)과
    키움 수식 B(억 원, amt5_b) · 확정 수식 충족(hit5)까지 붙인다."""
    hits, last, hit_i = [], len(bars_) - 1, None
    lo = max(1, last - WINDOW[tf] + 1)
    for i in range(lo, len(bars_)):
        b, p = bars_[i], bars_[i - 1]
        if not (b["c"] and b["o"] and b["v"] > 0) or not p["v"] > 0:
            continue
        vx = b["v"] / p["v"]
        rise = (b["c"] / b["o"] - 1) * 100
        if vx >= LOOSE["vx"] and rise >= LOOSE["rise"]:
            amt_raw = (b["o"] + b["h"] + b["l"] + b["c"]) / 4 * b["v"]
            hit = {"bar": b["k"], "ago": last - i, "c": b["c"], "h": b["h"], "l": b["l"],
                   "vx": round(vx, 2), "rise": round(rise, 2), "amt": round(amt_raw)}
            if tf == "5":
                hit["amt5_b"] = round(amt_raw / 1e8, 2)      # 키움 수식 B (억 원) — amt(원) ÷ 1e8
                hit["hit5"] = golden5_hit(vx, rise, amt_raw)  # 확정 5분봉 수식 (반올림 전 값)
            hits.append(hit)
            hit_i = i
    if not hits:
        return None
    h = hits[-1]
    h.update({"tf": tf, "n": len(hits)})
    if tf == "5":
        h.update(breakout_state(bars_, hit_i, h["h"], h["l"]))
    return h


def breakout_state(bars_, idx, hi, lo):
    """5분봉 황금봉(bars_[idx]) 뒤의 봉을 차례로 보며 **처음** 일어난 사건을 판정한다.
    돌파 = 이후 봉의 고가 > 황금봉 고가(hi)   ·   무효 = 이후 봉의 저가 < 황금봉 저가(lo)
    같은 봉에서 둘 다면 종가가 hi 위일 때만 돌파, 아니면 무효. 아직 아무 일도 없으면 모두 None.
    (돌파가 = hi · 무효가 = lo)"""
    for b in bars_[idx + 1:]:
        up, down = b["h"] > hi, b["l"] < lo
        if not (up or down):
            continue
        state = "breakout" if (up and not down) or (up and down and b["c"] > hi) else "invalid"
        amt = round((b["o"] + b["h"] + b["l"] + b["c"]) / 4 * b["v"])
        return {"breakout": state, "breakout_at": b["k"], "breakout_c": b["c"], "breakout_amt": amt}
    return {"breakout": None, "breakout_at": None, "breakout_c": None, "breakout_amt": None}


# ---------------------------------------------------------------- 종목 하나
def run(row):
    name, code = row[0], row[1]
    out = {"code": code, "name": name, "d": None, "h60": None, "m5": None,
           "last_close": None, "last_date": None, "nbars5": 0, "nbars60": 0, "days": [], "daysd": [], "err": [],
           "jeomsang": False, "jeom_date": None}
    try:
        rows = [r for r in history(code, days=DAYS) if r.get("close")]
        if len(rows) >= 3:
            db = [{"k": r["date"], "o": r["open"], "h": r["high"], "l": r["low"], "c": r["close"],
                   "v": r.get("volume") or 0} for r in rows]
            out["d"] = golden(db, "d")
            out["last_close"], out["last_date"] = rows[-1]["close"], rows[-1]["date"]
            out["daysd"] = [r["date"] for r in rows[-WINDOW["d"]:]]
            out["jeomsang"], out["jeom_date"] = jeomsang_of(rows)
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


# ---------------------------------------------------------------- ⚡ 고속 스캔 종목 풀
# 장중 5분마다 전 종목을 돌릴 수 없으니, 신호가 나올 만한 종목만 골라 "황금봉 자리"를 확인한다.
# 화면의 황금봉 '종목 풀' 필터(assets/app.js · purpleSet/amtSet)와 같은 기준을 쓴다.
P_HI, P_BODY, P_RANGE = 15, 9, 15      # 보라봉 기본 기준 (고가 · 몸통 · 폭, %)


def _purple_codes(by):
    """🟣 보라봉 500억↑·20봉 안 종목 (member_data 'purple'). 열쇠가 없거나 오류면 빈 집합."""
    try:
        import member_store
        p = member_store.get("purple", {}) or {}
    except Exception as e:  # noqa: BLE001
        print(f"[고속] 보라봉 자료 못 읽음(건너뜀): {str(e)[:80]}")
        return set(), 0
    out = set()
    for e in p.get("events") or []:
        ago, amt = e.get("ago"), e.get("amt") or 0
        if ago is None or ago >= F_PWIN or amt < F_PAMT * 1e8:
            continue
        if (e.get("high_pct") or 0) < P_HI or (e.get("body_pct") or 0) < P_BODY or (e.get("range_pct") or 0) < P_RANGE:
            continue
        c = str(e.get("code") or "")
        if c in by:
            out.add(c)
    return out, len(p.get("events") or [])


def fast_pool(listing):
    """⚡ 고속 스캔 대상 종목과 고른 근거.
    🟣 보라봉(20봉 안·500억↑) ∪ 💰 오늘 거래대금 상위 50 / 500억↑
    둘 다 못 읽으면 data/market_all.json 거래대금 상위 100종목으로 대신한다."""
    by = {r[1]: r for r in listing}
    purple, n_purple_all = _purple_codes(by)
    amt: dict[str, float] = {}
    live = load(DATA / "live.json", {}) or {}
    for c, v in (live.get("rows") or {}).items():
        if isinstance(v, list) and len(v) > 2 and v[2] and str(c) in by:
            amt[str(c)] = float(v[2])
    info = {"src": "live.json", "live_date": live.get("date"), "purple_all": n_purple_all}
    if not amt:                                        # 장중 시세가 없으면 일별 전 종목 시세로 폴백
        ma = load(DATA / "market_all.json", {}) or {}
        flds = ma.get("fields") or []
        ai = flds.index("amount") if "amount" in flds else None
        if ai is not None:
            amt = {str(c): float(v[ai]) for c, v in (ma.get("rows") or {}).items()
                   if isinstance(v, list) and len(v) > ai and v[ai] and str(c) in by}
        info.update({"src": f"market_all.json 상위 {F_FALLBACK}", "live_date": ma.get("as_of")})
    ranked = sorted(amt.items(), key=lambda kv: (-kv[1], kv[0]))
    if info["src"].startswith("market_all"):          # 폴백: 거래대금 상위 100종목
        picked = {c for c, _ in ranked[:F_FALLBACK]}
    else:                                             # 상위 50종목 ∪ 거래대금 500억↑
        picked = {c for c, _ in ranked[:F_TOP]} | {c for c, a in ranked if a >= F_AMT * 1e8}
    codes = purple | picked
    info.update({"purple": len(purple), "amt": len(picked), "total": len(codes),
                 "top": len(ranked), "min": F_AMT})
    return [by[c] for c in sorted(codes)], info


def restate(d):
    """rows 로부터 줄 수·기준별 개수를 다시 센다 (병합한 결과용)."""
    rows = d.get("rows") or []
    d["counts"] = {tf: sum(1 for h in rows if h["tf"] == tf) for tf in ("d", "60", "5")}
    d["strict"] = {tf: sum(1 for h in rows if h["tf"] == tf and strict_hit(h)) for tf in ("d", "60", "5")}
    return d


def merge_fast(out, base, pool):
    """고속 스캔 결과를 기존 전 종목 결과에 병합 — 고속 풀 밖 종목 줄은 그대로 둔다."""
    if not base or not (base.get("rows") is not None):
        return dict(out)
    keep = [h for h in (base.get("rows") or []) if h.get("code") not in pool]
    d = dict(out)
    d["rows"] = sorted(keep + out["rows"],
                       key=lambda h: (h["tf"] != "d", h["days"] if h.get("days") is not None else 99,
                                      h["ago"], -h["vx"]))
    d["scanned"] = max(int(base.get("scanned") or 0), int(out.get("scanned") or 0))
    d["full_at"] = base.get("updated_at")          # 마지막 전 종목 스캔 시각
    d["kept"] = len(keep)
    return restate(d)


# ---------------------------------------------------------------- 1순위 필터 (2026-12-25)
def jeomsang_of(rows):
    """최근 거래일 일봉이 점상한가인지 — 시가=고가=저가=종가 이고 전일 종가 대비 +25% 이상.

    거래가 없어 시·고·저·종이 같은 봉(전일과 같은 값)은 상승률 조건에서 걸러진다.
    분봉의 1틱 횡보 봉은 여기서 보지 않는다(일봉만).
    """
    if not rows or len(rows) < 2:
        return False, None
    last, prev = rows[-1], rows[-2]
    try:
        o, h, l, c = (float(last[k]) for k in ("open", "high", "low", "close"))
        pc = float(prev["close"])
    except (KeyError, TypeError, ValueError):
        return False, None
    if o > 0 and o == h == l == c and pc > 0 and (c / pc - 1) >= JEOM_CHG:
        return True, last.get("date")
    return False, None


def _finite(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    f = float(v)
    return f if f == f and abs(f) != float("inf") else None


def filter_context():
    """1순위 필터에 쓸 자료 — 경고 지정 · 전 종목 시세(52주 위치·거래대금) · 장중 시세 · 상장 목록."""
    wd = load(DATA / "warnings.json", {}) or {}
    ma = load(DATA / "market_all.json", {}) or {}
    lv = load(DATA / "live.json", {}) or {}
    listing = load(DATA / "stocks.json", []) or []
    fields = [str(f) for f in (ma.get("fields") or [])]
    return {
        "warn": wd.get("w") or {}, "warn_as_of": wd.get("as_of"),
        "ma": ma.get("rows") or {}, "ma_idx": {f: i for i, f in enumerate(fields)}, "ma_as_of": ma.get("as_of"),
        "live": lv,
        "spac": {str(r[1]) for r in listing if len(r) > 1 and SPAC_RE.search(str(r[0] or ""))},
    }


def attach_filters(doc, ctx):
    """golden.json 문서의 모든 줄에 1순위 필터 필드를 붙인다 (기존 필드는 그대로 둔다).

    warn      그 종목에 지정된 경고 배열 (없으면 []) — 투자주의 포함
    excl      제외 사유: 경고 중 WARN_EXCL + "스팩" + "점상"  (투자주의는 넣지 않음)
    spac      종목명에 스팩·SPAC 포함 여부 · jeomsang 최근 거래일 일봉이 점상한가
    day_amt   당일(최근 거래일) 거래대금 — 원 단위. 장중(live.json session=regular)은 live, 그 밖에는 market_all
    day_amt_src  "live" | "market_all" · amt1000  day_amt ≥ 1,000억 원
    pos52 52주 위치(0~1) · hi52 52주 고가(원) · hi52_flag "break" | "near" | None
    """
    rows = doc.get("rows") or []
    ctx = ctx or {}
    live = ctx.get("live") or {}
    lv_rows = live.get("rows") or {}
    days = {str(doc.get("today") or ""), str(doc.get("last_day") or "")}
    # 장중 누적 거래대금은 session=regular 일 때만 그날 전체 누적값이다 (session=nxt 는 NXT 시간외만)
    live_ok = live.get("session") == "regular" and str(live.get("date") or "") in days
    ma, mi = ctx.get("ma") or {}, ctx.get("ma_idx") or {}
    ia, ip, ih, ic = mi.get("amount"), mi.get("pos52"), mi.get("hi52"), mi.get("close")
    warns, spacs = ctx.get("warn") or {}, ctx.get("spac") or set()

    def ma_val(v, i):
        return _finite(v[i]) if (i is not None and isinstance(v, list) and i < len(v)) else None

    for h in rows:
        code = str(h.get("code") or "")
        w = [str(x) for x in (warns.get(code) or [])]
        h["warn"] = w
        h["spac"] = code in spacs or bool(SPAC_RE.search(str(h.get("name") or "")))
        h["jeomsang"] = bool(h.get("jeomsang"))
        excl = [x for x in w if x in WARN_EXCL]
        if h["spac"]:
            excl.append("스팩")
        if h["jeomsang"]:
            excl.append("점상")
        h["excl"] = excl

        day_amt, src = None, None
        lv = lv_rows.get(code)
        if live_ok and isinstance(lv, list) and len(lv) > 2 and _finite(lv[2]) is not None:
            day_amt, src = _finite(lv[2]), "live"
        else:
            amt = ma_val(ma.get(code), ia)
            if amt is not None:
                day_amt, src = amt, "market_all"
            elif isinstance(lv, list) and len(lv) > 2 and _finite(lv[2]) is not None:
                day_amt, src = _finite(lv[2]), "live"
        h["day_amt"] = round(day_amt) if day_amt is not None else None
        h["day_amt_src"] = src
        h["amt1000"] = day_amt is not None and day_amt >= AMT_1000

        v = ma.get(code)
        pos, hi, close = ma_val(v, ip), ma_val(v, ih), ma_val(v, ic)
        h["pos52"] = round(pos, 4) if pos is not None else None
        h["hi52"] = hi
        flag = None
        if (pos is not None and pos >= HI52_BREAK) or (close is not None and hi is not None and hi > 0 and close >= hi):
            flag = "break"
        elif pos is not None and pos >= HI52_NEAR:
            flag = "near"
        h["hi52_flag"] = flag

        # 5분봉 거래대금 하한(황돌매 · 확정 수식 2026-12-30) — tf="5" 행에만 붙인다
        if h.get("tf") == "5":
            a5 = _finite(h.get("amt"))
            if _finite(h.get("amt5_b")) is None:
                h["amt5_b"] = round(a5 / 1e8, 2) if a5 is not None else None   # 키움 수식 B (억 원)
            if not isinstance(h.get("hit5"), bool):
                h["hit5"] = golden5_hit(_finite(h.get("vx")), _finite(h.get("rise")), a5)
            h["amt5_ok"] = a5 is not None and a5 > AMT5_MIN          # B > 90억 (확정 수식)

    doc["filters"] = {
        "warn_excl": list(WARN_EXCL), "warn_tag_only": list(WARN_TAG_ONLY),
        "spac": "종목명에 스팩 또는 SPAC(대소문자 무관)",
        "jeomsang": f"최근 거래일 일봉 시가=고가=저가=종가 이고 전일 종가 대비 +{int(JEOM_CHG * 100)}% 이상",
        "amt1000": AMT_1000, "day_amt_unit": "원",
        "hi52_break": HI52_BREAK, "hi52_near": HI52_NEAR,
        "amt5_min": AMT5_MIN, "amt5_gt": True,
        "golden5": {"vx_gt": DEF["5"]["vx"], "rise_gt": DEF["5"]["rise"], "cap": CAP5,
                    "amt_gt": AMT5_MIN, "b_formula": "((L+H+O+C)/4*V)/100000000 (억 원)",
                    "b_field": "amt5_b", "hit_field": "hit5"},
        "amt5_note": "5분봉 확정 수식 — B(억)>90 · C>O*1.02 · V>V(1)*2 · O*1.10>=C · tf=\"5\" 행의 hit5/amt5_ok",
    }
    doc["filter_as_of"] = {"warnings": ctx.get("warn_as_of"), "market_all": ctx.get("ma_as_of"), "live": live.get("date")}
    return doc


def filter_summary(rows):
    """로그용 1순위 필터 집계 — 사유별 줄 수."""
    kinds = ("관리종목", "거래정지", "단기과열", "투자경고", "투자위험", "스팩", "점상")
    out = {k: sum(1 for h in rows if k in (h.get("excl") or [])) for k in kinds}
    out["제외"] = sum(1 for h in rows if h.get("excl"))
    out["투자주의"] = sum(1 for h in rows if "투자주의" in (h.get("warn") or []))
    out["1000억↑"] = sum(1 for h in rows if h.get("amt1000"))
    out["52주돌파"] = sum(1 for h in rows if h.get("hi52_flag") == "break")
    out["52주근접"] = sum(1 for h in rows if h.get("hi52_flag") == "near")
    out[f"5분{AMT5_MIN // 100_000_000}억↑"] = sum(1 for h in rows if h.get("tf") == "5" and h.get("amt5_ok"))
    return out


def hwangdol_rows(rows, amt_min=None):
    """황돌매 1차 후보 — tf="5" 확정 수식(거래량 2배 초과 · +2% 초과 ~ +10% 이하) · excl 없음 ·
    봉 거래대금 > amt_min(기본 AMT5_MIN = 90억). 알림(check.sh)의 1차 황금봉 기준과 같은 값."""
    m = AMT5_MIN if amt_min is None else amt_min
    out = []
    for h in rows:
        if h.get("tf") != "5" or (h.get("excl") or []):
            continue
        vx, rise, amt = _finite(h.get("vx")), _finite(h.get("rise")), _finite(h.get("amt"))
        if not golden5_shape(vx, rise) or amt is None or amt <= m:
            continue
        out.append(h)
    return out


def hwangdol_summary(rows, amt_min=None):
    """황돌매 집계 — 알림 기준과 같은 값 (확정 5분봉 수식 2026-12-30).
    strict     tf="5" · vx > 2.0 · 2.0 < rise <= 10.0 · excl 없음 (거래대금 하한 전)
    strict_amt 위 + 봉 거래대금 > AMT5_MIN (90억)  ← 확정 수식 전체
    breakout   strict_amt 중 이후 봉이 고가(h)를 넘은 행 중 돌파 봉 거래대금도 > AMT5_MIN
    invalid    strict_amt 중 이후 봉이 저가(l)를 깬 행
    """
    m = AMT5_MIN if amt_min is None else amt_min
    base = [h for h in rows if h.get("tf") == "5" and not (h.get("excl") or [])
            and golden5_shape(_finite(h.get("vx")), _finite(h.get("rise")))]
    liq = [h for h in base if (_finite(h.get("amt")) or 0) > m]
    brk = [h for h in liq if h.get("breakout") == "breakout" and (_finite(h.get("breakout_amt")) or 0) > m]
    inv = [h for h in liq if h.get("breakout") == "invalid"]
    return {"amt5_min": m, "amt5_gt": True, "cap5": CAP5, "strict": len(base), "strict_amt": len(liq),
            "breakout": len(brk), "invalid": len(inv),
            "note": f"돌파=이후 5분봉 고가>황금봉 고가(h) · 무효=저가<황금봉 저가(l) · 돌파 확인은 돌파 봉 거래대금도 {m // 100_000_000}억 초과"}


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
        h["jeomsang"] = bool(res.get("jeomsang"))   # 최근 거래일 일봉이 점상한가 → attach_filters 가 excl 에 넣음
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
    pool: set[str] = set()
    pinfo = None
    full_scanned = len(listing)
    if FAST:
        listing, pinfo = fast_pool(listing)
        pool = {r[1] for r in listing}
        print(f"[고속] 대상 {len(listing)}종목 · 🟣 보라봉 {pinfo['purple']} · 💰 거래대금 {pinfo['amt']} · "
              f"근거 {pinfo['src']}{'(' + str(pinfo['live_date']) + ')' if pinfo.get('live_date') else ''}")
        if not listing:
            print("[고속] 고른 종목이 없어 마침 (전 종목 스캔은 15분 주기 쪽에서 돌아요)")
            return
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
    print(f"{'[고속] ' if FAST else ''}대상 {len(listing)} · 일봉 {sum(1 for r in res if r['last_date'])} · 분봉 {len(nbars)} · 오류 {len(errs)} · "
          f"5분봉 개수 중간값 {nbars[len(nbars) // 2] if nbars else 0} · {time.time() - t0:.0f}초")
    last_day = max((r["last_date"] for r in res if r["last_date"]), default=None)
    print(f"마지막 거래일 {last_day} · {'확정' if closed else '장중(오늘 봉 미완성)'} · "
          f"느슨한 기준(V {LOOSE['vx']}배·+{LOOSE['rise']}%) {len(rows)}줄")

    strict = {tf: [h for h in rows if h["tf"] == tf and strict_hit(h)] for tf in ("d", "60", "5")}
    print(f"키움 수식 그대로 — 일봉 {len(strict['d'])} · 60분봉 {len(strict['60'])} · 5분봉 {len(strict['5'])}종목")
    conds = {"d": f"거래량 {DEF['d']['vx']}배↑ · 시가대비 +{DEF['d']['rise']}%↑",
             "60": f"거래량 {DEF['60']['vx']}배↑ · 시가대비 +{DEF['60']['rise']}%↑",
             "5": f"거래량 {DEF['5']['vx']}배 초과 · 시가대비 +{DEF['5']['rise']}% 초과~+{CAP5:g}% 이하 · 거래대금 {AMT5_MIN // 100_000_000}억 초과"}
    for tf, label in (("d", "일봉 황금봉"), ("60", "60분봉 황금봉"), ("5", "5분봉 황금봉 (확정 수식)")):
        pick = sorted(strict[tf], key=lambda h: (h["ago"], -h["vx"]))
        print(f"\n=== {label} ({conds[tf]}) : {len(pick)}종목 ===")
        for h in pick[:20]:
            print(f"{h['name']}({h['code']}) {why(h)} · {h['ago']}봉 전 · 종가 {h['c']:,.0f}원"
                  + (f" (지금 {h['vs']:+.1f}%)" if h.get("vs") is not None else ""))

    out = {"updated_at": now.isoformat(timespec="seconds"), "mode": MODE, "closed": closed,
           "today": f"{today[:4]}-{today[4:6]}-{today[6:]}", "last_day": last_day,
           "def": DEF, "loose": LOOSE, "window": WINDOW, "scanned": len(listing) if not FAST else full_scanned,
           "errors": len(errs),
           "counts": {tf: sum(1 for h in rows if h["tf"] == tf) for tf in ("d", "60", "5")},
           "strict": {tf: len(strict[tf]) for tf in ("d", "60", "5")},
           "rows": sorted(rows, key=lambda h: (h["tf"] != "d", h["days"] if h["days"] is not None else 99, h["ago"], -h["vx"]))}
    if FAST:
        out["fast"] = {"pool": len(pool), **(pinfo or {})}

    # 1순위 필터 — 경고·스팩·점상(제외) · 1,000억↑ · 52주 신고가 (기존 필드는 그대로 두고 필드만 더한다)
    fctx = filter_context()
    attach_filters(out, fctx)
    out["hwangdol"] = hwangdol_summary(out["rows"])
    print("1순위 필터(고속 풀) — " + " · ".join(f"{k} {v}" for k, v in filter_summary(out["rows"]).items()))
    print("황돌매 — " + " · ".join(f"{k} {v}" for k, v in out["hwangdol"].items() if k != "note"))

    # 회원용 기존 값 — 고속 모드에서 보라봉/거래대금 풀 밖 종목을 지우지 않으려고 먼저 읽는다
    save_member, base_member = G_MEMBER, None
    if FAST and G_MEMBER:
        try:
            import member_store
            base_member = member_store.get("golden", None)
        except Exception as e:  # noqa: BLE001
            save_member = False
            print(f"[고속] 회원용 기존 값 못 읽음 → 회원용 저장 건너뜀: {str(e)[:80]}")

    file_out = out
    if FAST:
        file_out = merge_fast(out, load(DATA / "golden.json", None), pool)
        attach_filters(file_out, fctx)          # 그대로 둔 옛 줄에도 필드를 붙인다 (다 없던 줄은 기본값으로)
        file_out["hwangdol"] = hwangdol_summary(file_out["rows"])
        if file_out.get("kept") is not None:
            print(f"[고속] 병합 — 고속 {len(out['rows'])}줄 + 그대로 둔 {file_out['kept']}줄 = {len(file_out['rows'])}줄 "
                  f"(마지막 전 종목 스캔 {file_out.get('full_at')})")
            print("1순위 필터(병합) — " + " · ".join(f"{k} {v}" for k, v in filter_summary(file_out["rows"]).items()))
    blob = json.dumps(file_out, ensure_ascii=False, separators=(",", ":"))
    if G_FILE:
        DATA.mkdir(parents=True, exist_ok=True)
        (DATA / "golden.json").write_text(blob, encoding="utf-8")
        print(f"\n[저장] data/golden.json {len(file_out['rows'])}줄 · {len(blob.encode()) / 1024:.0f}KB · {time.time() - t0:.0f}초")
    else:
        print(f"\n[저장] data/golden.json 생략(G_FILE=0) · {len(blob.encode()) / 1024:.0f}KB · {time.time() - t0:.0f}초")
    Path("golden_result.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    if save_member:
        try:
            import member_store
            mem_out = merge_fast(out, base_member, pool) if FAST else out
            attach_filters(mem_out, fctx)
            mem_out["hwangdol"] = hwangdol_summary(mem_out["rows"])
            if FAST and mem_out.get("kept") is not None:
                print(f"[회원 전용] 고속 병합 — 고속 {len(out['rows'])}줄 + 그대로 둔 {mem_out['kept']}줄 = {len(mem_out['rows'])}줄")
            member_store.put("golden", mem_out)
        except Exception as e:  # noqa: BLE001
            print(f"[회원 전용 golden 저장] 실패: {e}")

    # 주도주 근사 필터 (v55, 2026-12-28) — 장 마감 확정본(data/golden.json)을 저장한 뒤에만 다시 계산한다.
    #   황금봉 검색과 같은 실행(close·full)에서 이어 돌아 별도 워크플로 없이 매일 갱신된다.
    #   실패해도 황금봉 저장은 그대로 둔다. (G_LEADERS=0 으로 끌 수 있다)
    if G_FILE and MODE == "close" and not FAST and os.environ.get("G_LEADERS", "1") == "1":
        try:
            import screen_leaders
            doc = screen_leaders.build(fetch=True)
            screen_leaders.save(doc)
            screen_leaders.report(doc)
        except Exception as e:  # noqa: BLE001
            print(f"[주도주 근사 필터] 건너뜀(오류): {str(e)[:160]}")
        # 5·10일선 눌림 | K-Market 모의 (v56) — leaders.json 저장 뒤 새 D 명단을 고정하고, 어제 D+1 기록을 마무리한다.
        #   실패해도 황금봉·주도주 저장은 그대로. (G_PULLBACK=0 으로 끌 수 있다)
        if os.environ.get("G_PULLBACK", "1") == "1":
            try:
                import pullback510
                pullback510.collect_and_save_if_stale(dt.datetime.now(KST), force=True)
            except Exception as e:  # noqa: BLE001
                print(f"[눌림510] 건너뜀(오류): {str(e)[:160]}")

    # 죠스바 (60분봉 · 전일 상한가 되돌림, v58) — 장 마감 확정본 저장 뒤 같은 실행에서 이어 돌아 별도 워크플로 없이 매일 갱신된다.
    #   (워크플로 YAML 에 새 step 을 넣지 않고 leaders·pullback 과 같은 방식으로 붙인다) 실패해도 황금봉 저장은 그대로. G_JAWSBAR=0 으로 끈다.
    if G_FILE and MODE == "close" and not FAST and os.environ.get("G_JAWSBAR", "1") == "1":
        try:
            import screen_jawsbar
            jdoc, jerrs = screen_jawsbar.build(fetch=True)
            screen_jawsbar.save(jdoc)
            screen_jawsbar.report(jdoc, jerrs)
        except Exception as e:  # noqa: BLE001
            print(f"[죠스바] 건너뜀(오류): {str(e)[:160]}")



if __name__ == "__main__":
    main()
