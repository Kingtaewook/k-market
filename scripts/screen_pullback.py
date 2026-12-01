"""조건 검색: 급등 기준봉 뒤 60분봉 눌림 + 장기 이평 정배열 (태욱 조건, 2026-11-30)

① 최근 20거래일 안에 '기준봉': 고가가 전날 종가 대비 +15% 이상, 그날 거래대금 500억 이상
② 일봉 125·250·500일선 정배열(125 > 250 > 500) + 세 선 모두 상승 중(5거래일 전보다 높음)
③ 60분봉 종가가 60분봉 5·10 이동평균 사이에 들어와 있음 (마지막 60분봉 기준)

실행: python scripts/screen_pullback.py  → 결과를 로그와 screen_result.json 으로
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
import sources  # noqa: E402
from update_data import DATA, KST, get, history, load  # noqa: E402

BASE_DAYS = int(os.environ.get("BASE_DAYS", "20"))
MIN_AMT = float(os.environ.get("MIN_AMT", "5e10"))     # 500억
MIN_HIGH = float(os.environ.get("MIN_HIGH", "0.15"))   # 고가 +15%
RISE_LOOKBACK = 5
DEBUG = set(filter(None, os.environ.get("DEBUG_CODES", "").split(",")))  # 이 종목은 조건별로 왜 빠졌는지 출력
NEED_ABOVE_125 = os.environ.get("ABOVE_125", "1") == "1"  # 현재가가 125일선 위 (태욱 확인 2026-11-30)


def dbg(code, *a):
    if code in DEBUG:
        print(f"  [점검 {code}]", *a)


def ma(vals, n, end):
    """vals[end-n+1 .. end] 평균"""
    if end - n + 1 < 0:
        return None
    s = vals[end - n + 1:end + 1]
    return sum(s) / n


def daily_check(name, code):
    try:
        rows = [r for r in history(code, days=820) if r.get("close")]
    except Exception as e:  # noqa: BLE001
        return {"code": code, "name": name, "error": str(e)[:80]}
    if len(rows) < 500 + RISE_LOOKBACK + 1:
        dbg(code, f"일봉 {len(rows)}개 → 500일선 계산 불가")
        return None
    c = [r["close"] for r in rows]
    last = len(rows) - 1
    m = {n: (ma(c, n, last), ma(c, n, last - RISE_LOOKBACK)) for n in (125, 250, 500)}
    dbg(code, f"종가 {c[-1]:,.0f} · 125선 {m[125][0]:,.0f}(5일전 {m[125][1]:,.0f}) · 250선 {m[250][0]:,.0f}({m[250][1]:,.0f}) · 500선 {m[500][0]:,.0f}({m[500][1]:,.0f})")
    # 추세 조건 (태욱 선택 C): A 정배열+상승  또는  B 현재가가 세 선 모두 위
    trendA = m[125][0] > m[250][0] > m[500][0] and all(now > before for now, before in m.values())
    trendB = all(c[-1] > v[0] for v in m.values())
    if not (trendA or trendB):
        dbg(code, "✗ 정배열·상승도 아니고 세 선 위도 아님")
        return None
    if NEED_ABOVE_125 and not c[-1] > m[125][0]:
        dbg(code, "✗ 현재가가 125일선 아래")
        return None
    trend = "정배열+세선위" if trendA and trendB else ("정배열" if trendA else "세선위")
    dbg(code, "추세:", trend)
    bases = []
    for i in range(max(1, len(rows) - BASE_DAYS), len(rows)):
        r, p = rows[i], rows[i - 1]["close"]
        hi = r["high"] / p - 1 if p else 0
        amt = (r.get("volume") or 0) * (r["high"] + r["low"] + r["close"]) / 3  # 거래대금 추정 (아래에서 증권사 값으로 확인)
        if code in DEBUG and hi >= 0.10:
            dbg(code, f"  {r['date']} 고가 +{hi*100:.1f}% · 거래대금(추정) {amt/1e8:,.0f}억")
        if hi >= MIN_HIGH and amt >= MIN_AMT * 0.8:
            bases.append({"date": r["date"], "high_pct": round(hi * 100, 1), "close_pct": round((r["close"] / p - 1) * 100, 1),
                          "amt_est": round(amt / 1e8)})
    if not bases:
        dbg(code, f"✗ 최근 {BASE_DAYS}거래일 안에 기준봉(고가+{MIN_HIGH*100:.0f}%·{MIN_AMT/1e8:.0f}억) 없음")
        return None
    dbg(code, "✓ 일봉 조건 통과", bases)
    return {"code": code, "name": name, "close": c[-1], "date": rows[-1]["date"],
            "ma125": round(m[125][0]), "ma250": round(m[250][0]), "ma500": round(m[500][0]),
            "above125": c[-1] > m[125][0], "trend": trend, "bases": bases}


def kis_daily_amount(code, start, end):
    """증권사 일별 거래대금 {날짜: 원}"""
    j, _ = sources.kis_call("/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice", "FHKST03010100",
                            {"FID_COND_MRKT_DIV_CODE": "J", "FID_INPUT_ISCD": code, "FID_INPUT_DATE_1": start.replace("-", ""),
                             "FID_INPUT_DATE_2": end.replace("-", ""), "FID_PERIOD_DIV_CODE": "D", "FID_ORG_ADJ_PRC": "0"})
    out, close = {}, {}
    for o in j.get("output2") or []:
        d = o.get("stck_bsop_date") or ""
        if len(d) == 8:
            k = f"{d[:4]}-{d[4:6]}-{d[6:]}"
            out[k] = float(o.get("acml_tr_pbmn") or 0)
            close[k] = float(o.get("stck_clpr") or 0)
    return out, close


def minutes_naver(code):
    """네이버 1분 종가 [(YYYYMMDDHHMM, 종가)] 최근 약 4일"""
    t = get(f"https://fchart.stock.naver.com/sise.nhn?symbol={code}&timeframe=minute&count=2400&requestType=0").text
    out = []
    for d in re.findall(r'data="([^"]+)"', t):
        f = d.split("|")
        if len(f) >= 5 and f[4] not in ("", "null"):
            out.append((f[0], float(f[4])))
    return out


def minutes_kis(code, days):
    """증권사 일별 분봉 (하루 4번 × 120분)"""
    out = []
    for d in days:
        hour = "153000"
        for _ in range(5):
            j, _ = sources.kis_call("/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice", "FHKST03010230",
                                    {"FID_COND_MRKT_DIV_CODE": "J", "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": hour,
                                     "FID_INPUT_DATE_1": d.replace("-", ""), "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": ""})
            rows = [o for o in (j.get("output2") or []) if o.get("stck_bsop_date") == d.replace("-", "")]
            if not rows:
                break
            out += [(o["stck_bsop_date"] + o["stck_cntg_hour"][:4], float(o["stck_prpr"])) for o in rows]
            first = min(o["stck_cntg_hour"] for o in rows)
            if first <= "090100":
                break
            t = dt.datetime.strptime(first, "%H%M%S") - dt.timedelta(minutes=1)
            hour = t.strftime("%H%M%S")
            time.sleep(0.15)
    return sorted(set(out))


def bars60(mins):
    """1분 → 60분봉 종가 (09시대, 10시대 … 15시대). 장 시간(09:00~15:30)만"""
    b = {}
    for ts, px in sorted(mins):
        hhmm = ts[8:12]
        if not ("0900" <= hhmm <= "1530"):
            continue
        key = ts[:8] + hhmm[:2]
        b[key] = px  # 마지막 분의 종가
    return [(k, v) for k, v in sorted(b.items())]


def check60(code, trade_days, day_close=None, day=None):
    src, mins = "네이버", []
    try:
        mins = minutes_naver(code)
    except Exception as e:  # noqa: BLE001
        print(f"  [분봉] 네이버 실패 {code}: {e}")
    if len({m[0][:8] for m in mins}) < 3:
        src, mins = "증권사", minutes_kis(code, trade_days[-3:])
    b = bars60(mins)
    if len(b) < 11:
        return None
    if day_close and day and b[-1][0][:8] == day.replace("-", ""):
        b[-1] = (b[-1][0], day_close)  # 마지막 60분봉 종가 = 그날 확정 종가 (동시호가 반영)
    cl = [v for _, v in b]
    i = len(cl) - 1
    m5, m10 = ma(cl, 5, i), ma(cl, 10, i)
    p5, p10 = ma(cl, 5, i - 1), ma(cl, 10, i - 1)
    lo, hi = min(m5, m10), max(m5, m10)
    # 태욱 기준(12/1): 5선 > 10선 + 최근 14봉 안 골든크로스 + 직전 봉은 5선 위 → 지금 5선~10선 사이로 눌림
    gc = any(ma(cl, 5, j) > ma(cl, 10, j) and ma(cl, 5, j - 1) <= ma(cl, 10, j - 1) for j in range(max(10, i - 13), i + 1))
    inside = m5 > m10 and gc and m10 <= cl[i] <= m5 and cl[i - 1] > p5
    prev_side = "위" if cl[i - 1] > max(p5, p10) else ("아래" if cl[i - 1] < min(p5, p10) else "안")
    return {"src": src, "bar": b[-1][0], "close60": cl[i], "closes": cl[-30:], "ma5_60": round(m5), "ma10_60": round(m10),
            "inside": inside, "gap_pct": round((cl[i] / hi - 1) * 100, 2) if cl[i] > hi else (round((cl[i] / lo - 1) * 100, 2) if cl[i] < lo else 0.0),
            "from": prev_side, "ma5_above_10": m5 > m10}


def save_signal(out):
    """눌림목 후보를 Supabase signal_cand 에 저장 → 장중 1분마다 kis-market 이 진입 여부 확인·알림"""
    import requests
    key = os.environ.get("SUPABASE_SERVICE_KEY")
    if not key:
        print("[후보 저장] SUPABASE_SERVICE_KEY 없음 → 건너뜀")
        return
    url = "https://unqahkpxfasufcvpbeai.supabase.co/rest/v1/signal_cand"
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    rows = []
    for r in out:
        h60 = r.get("h60")
        if not h60 or len(h60.get("closes") or []) < 11:
            continue
        rows.append({"code": r["code"], "name": r["name"], "base": r["bases"][-1], "trend": r["trend"],
                     "closes60": h60["closes"], "slot": 6, "last_price": None, "inside": False, "alerted_date": None,
                     "updated_at": dt.datetime.now(dt.timezone.utc).isoformat()})
    if not rows and out:
        print("[후보 저장] 60분봉이 있는 후보가 없어 이전 후보 유지")
        return
    d = requests.delete(url, params={"code": "neq.000000"}, headers=h, timeout=30)
    d.raise_for_status()
    if rows:
        p = requests.post(url, headers={**h, "Prefer": "resolution=merge-duplicates,return=minimal"}, data=json.dumps(rows, ensure_ascii=False), timeout=30)
        p.raise_for_status()
    print(f"[후보 저장] signal_cand {len(rows)}종목")


def main():
    t0 = time.time()
    listing = load(DATA / "stocks.json", [])
    print(f"대상 {len(listing)}종목 · 기준봉 최근 {BASE_DAYS}거래일 · 고가 +{MIN_HIGH*100:.0f}% · 거래대금 {MIN_AMT/1e8:.0f}억")
    with ThreadPoolExecutor(8) as ex:
        res = list(ex.map(lambda r: daily_check(r[0], r[1]), listing))
    errs = [r for r in res if r and r.get("error")]
    c1 = [r for r in res if r and not r.get("error")]
    print(f"① 일봉 조건(정배열·상승 + 기준봉 후보): {len(c1)}종목 · 오류 {len(errs)} · {time.time()-t0:.0f}초")
    # 증권사 거래대금으로 기준봉 확인
    ref = c1[0]["date"] if c1 else dt.date.today().isoformat()
    start = (dt.date.fromisoformat(ref) - dt.timedelta(days=40)).isoformat()
    trade_days = sorted({r["date"] for r in c1}) or [ref]
    c2 = []
    for r in c1:
        try:
            amt, kclose = kis_daily_amount(r["code"], start, ref) if sources.kis_ready() else ({}, {})
        except Exception as e:  # noqa: BLE001
            print(f"  [거래대금] {r['name']} 실패: {e}")
            amt, kclose = {}, {}
        if kclose.get(r["date"]):  # 정규장(15:30) 종가로 고정 — 저녁엔 네이버 종가에 NXT 가격이 섞임
            r["close"] = kclose[r["date"]]
            r["above125"] = r["close"] > r["ma125"]
        ok = []
        for b in r["bases"]:
            real = amt.get(b["date"])
            b["amt"] = round(real / 1e8) if real else None
            if (real or b["amt_est"] * 1e8) >= MIN_AMT:
                ok.append(b)
        dbg(r["code"], "증권사 거래대금 확인:", [(b["date"], b.get("amt")) for b in r["bases"]], "→ 통과" if ok else "→ ✗ 500억 미만")
        if ok:
            r["bases"] = ok
            c2.append(r)
        time.sleep(0.12)
    print(f"② 기준봉 거래대금 확인: {len(c2)}종목")
    # 최근 거래일 (분봉용) — 기준봉 날짜와 별개로 마지막 3거래일
    hist_days = [x["date"] for x in history(c2[0]["code"], days=10)] if c2 else [ref]
    out = []
    for r in c2:
        try:
            h = check60(r["code"], hist_days, r["close"], r["date"])
        except Exception as e:  # noqa: BLE001
            print(f"  [60분봉] {r['name']} 실패: {e}")
            h = None
        dbg(r["code"], "60분봉:", h)
        r["h60"] = h
        out.append(r)
        time.sleep(0.05)
    hits = [r for r in out if r.get("h60") and r["h60"]["inside"]]
    near = [r for r in out if r.get("h60") and not r["h60"]["inside"] and abs(r["h60"]["gap_pct"]) <= 1.5]
    print(f"③ 60분봉 5·10 사이: {len(hits)}종목 (근접 ±1.5%: {len(near)}) · 총 {time.time()-t0:.0f}초\n")

    def line(r):
        h, b = r["h60"], r["bases"][-1]
        return (f"{r['name']}({r['code']}) 종가 {r['close']:,.0f} | 기준봉 {b['date']} 고가+{b['high_pct']}% 종가{b['close_pct']:+}% "
                f"거래대금 {b.get('amt') or b['amt_est']}억{'' if b.get('amt') else '(추정)'} | 60분 {h['bar'][4:6]}/{h['bar'][6:8]} {h['bar'][8:]}시봉 "
                f"{h['close60']:,.0f} (5선 {h['ma5_60']:,} · 10선 {h['ma10_60']:,}, {h['from']}에서) | 추세 {r['trend']} [{h['src']}]")
    print("=== 조건 모두 만족 ===")
    for r in sorted(hits, key=lambda x: -max(b["high_pct"] for b in x["bases"])):
        print(line(r))
    print("\n=== 거의 만족 (60분봉이 5·10선에서 1.5% 이내) ===")
    for r in sorted(near, key=lambda x: abs(x["h60"]["gap_pct"])):
        print(line(r) + f" 차이 {r['h60']['gap_pct']:+}%")
    print("\n=== 일봉 조건만 만족 (60분봉 범위 밖) ===")
    for r in out:
        if r not in hits and r not in near:
            h = r.get("h60")
            print(f"{r['name']}({r['code']}) " + (f"60분 {h['close60']:,.0f} 차이 {h['gap_pct']:+}%" if h else "분봉 없음"))
    if os.environ.get("SAVE_SIGNAL") == "1":
        save_signal(out)
    Path("screen_result.json").write_text(json.dumps({"hits": hits, "near": near, "all": out}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
