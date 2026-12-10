"""보라봉 통합검색기 (태욱 요청 2026-12-10)

보라봉 = 같은 일봉에서 4가지 모두
  ① 고가 >= 전일 종가 × 1.15   (수정주가 기준 → 권리락·배당락 날도 맞음)
  ② 종가 >= 시가 × 1.09
  ③ 고가 >= 저가 × 1.15
  ④ 거래대금 >= 1,000억 원      (증권사 실제 거래대금 · 태욱 12/10 기준)
편입 유지: 20봉 안 / 이탈: 21봉째

최근 60거래일 동안의 보라봉을 모두 찾아 저장 → 화면에서 기간(5/10/20/60일)·기준을 바꿔 걸러 봄.
기준을 바꿔 볼 수 있게 느슨한 기준(고가 +10%·몸통 +6%·폭 +10%·300억)으로 넉넉히 모아 둠.

순서: ① 네이버 일봉(전 종목, 빠름)으로 후보 → ② 한국투자증권 일봉으로 실제 거래대금·기준가 확인
저장: Supabase member_data id=purple (승인 회원만 읽기)  ·  로그와 purple_result.json
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import sources  # noqa: E402
from update_data import DATA, KST, history, load  # noqa: E402

WINDOW = int(os.environ.get("P_WINDOW", "60"))            # 저장할 거래일 수
# 저장용 느슨한 기준 (화면에서 더 엄격하게 거름)
LOOSE = {"high": 0.10, "body": 0.06, "range": 0.10, "amt": 300e8}
# 기본(태욱 정의) 기준 — 로그 출력용
STRICT = {"high": 0.15, "body": 0.09, "range": 0.15, "amt": 1000e8}


def passes(e, k):
    return e["high_pct"] >= k["high"] * 100 and e["body_pct"] >= k["body"] * 100 and e["range_pct"] >= k["range"] * 100 and e["amt"] >= k["amt"]


def naver_scan(row):
    """네이버 일봉으로 1차 후보 (거래대금은 대략값: 평균가 × 거래량)"""
    name, code = row[0], row[1]
    try:
        rows = [r for r in history(code, days=int(WINDOW * 1.7) + 20) if r.get("close")]
    except Exception:  # noqa: BLE001
        return None
    if len(rows) < 3:
        return None
    out = []
    for i in range(max(1, len(rows) - WINDOW), len(rows)):
        r, p = rows[i], rows[i - 1]["close"]
        if not (p and r["open"] and r["low"]):
            continue
        est = (r.get("volume") or 0) * (r["open"] + r["high"] + r["low"] + r["close"]) / 4
        # 1차는 더 느슨하게(기준가 차이·거래대금 추정 오차 대비)
        if r["high"] / p - 1 >= LOOSE["high"] - 0.02 and r["close"] / r["open"] - 1 >= LOOSE["body"] - 0.01 \
                and r["high"] / r["low"] - 1 >= LOOSE["range"] and est >= LOOSE["amt"] * 0.7:
            out.append(r["date"])
    if not out:
        return None
    return {"code": code, "name": name, "dates": out, "last_close": rows[-1]["close"], "last_date": rows[-1]["date"],
            "trade_days": [r["date"] for r in rows[-(WINDOW + 1):]]}


def kis_days(code, start, end):
    """증권사 일봉(수정주가): {날짜: {o,h,l,c,amt,prev}} — prev = 전일 종가"""
    out = {}
    j, _ = sources.kis_call("/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice", "FHKST03010100",
                            {"FID_COND_MRKT_DIV_CODE": "J", "FID_INPUT_ISCD": code, "FID_INPUT_DATE_1": start.replace("-", ""),
                             "FID_INPUT_DATE_2": end.replace("-", ""), "FID_PERIOD_DIV_CODE": "D", "FID_ORG_ADJ_PRC": "0"})
    for o in j.get("output2") or []:
        d = o.get("stck_bsop_date") or ""
        if len(d) != 8:
            continue
        c = float(o.get("stck_clpr") or 0)
        diff = float(o.get("prdy_vrss") or 0)
        sign = str(o.get("prdy_vrss_sign") or "3")
        if sign in ("4", "5"):  # 하한·하락
            diff = -abs(diff)
        elif sign in ("1", "2"):  # 상한·상승
            diff = abs(diff)
        out[f"{d[:4]}-{d[4:6]}-{d[6:]}"] = {"o": float(o.get("stck_oprc") or 0), "h": float(o.get("stck_hgpr") or 0),
                                             "l": float(o.get("stck_lwpr") or 0), "c": c, "amt": float(o.get("acml_tr_pbmn") or 0),
                                             "prev": c - diff if c else 0}
    days = sorted(out)
    for a, b in zip(days, days[1:]):  # 바로 앞 거래일 종가가 있으면 그걸로 (전일 종가)
        if out[a]["c"]:
            out[b]["prev"] = out[a]["c"]
    return out


def main():
    t0 = time.time()
    now = dt.datetime.now(KST)
    listing = load(DATA / "stocks.json", [])
    with ThreadPoolExecutor(8) as ex:
        cands = [r for r in ex.map(naver_scan, listing) if r]
    print(f"대상 {len(listing)} · 1차 후보 {len(cands)}종목 ({sum(len(c['dates']) for c in cands)}일) · {time.time()-t0:.0f}초")
    events, fails = [], 0
    for c in cands:
        start = (dt.date.fromisoformat(min(c["dates"])) - dt.timedelta(days=10)).isoformat()
        try:
            k = kis_days(c["code"], start, max(c["dates"])) if sources.kis_ready() else {}
        except Exception as e:  # noqa: BLE001
            print(f"  [증권사] {c['name']} 실패: {e}")
            k, fails = {}, fails + 1
        for d in c["dates"]:
            x = k.get(d)
            if not x or not (x["o"] and x["l"] and x["prev"]):
                continue
            e = {"code": c["code"], "name": c["name"], "date": d, "o": x["o"], "h": x["h"], "l": x["l"], "c": x["c"],
                 "prev": round(x["prev"]), "amt": x["amt"],
                 "high_pct": round((x["h"] / x["prev"] - 1) * 100, 1), "body_pct": round((x["c"] / x["o"] - 1) * 100, 1),
                 "range_pct": round((x["h"] / x["l"] - 1) * 100, 1)}
            if passes(e, LOOSE):
                td = c["trade_days"]
                e["ago"] = len(td) - 1 - td.index(d) if d in td else None   # 몇 거래일 전 (0 = 마지막 거래일)
                e["last_close"], e["last_date"] = c["last_close"], c["last_date"]
                events.append(e)
        time.sleep(0.1)
    # 마지막 거래일 일봉이 확정됐는지 (15:30 전 실행이면 오늘 봉은 미완성)
    last_date = max((c["last_date"] for c in cands), default=None)
    confirmed = not (last_date == now.date().isoformat() and now.hour * 60 + now.minute < 15 * 60 + 35)
    strict = [e for e in events if passes(e, STRICT)]
    by = {}
    for e in strict:
        by.setdefault(e["code"], []).append(e)
    print(f"증권사 확인 실패 {fails} · 저장(느슨한 기준) {len(events)}건 · 보라봉(기본 기준) {len(strict)}건 / {len(by)}종목 · {time.time()-t0:.0f}초")
    print(f"마지막 거래일 {last_date} {'확정' if confirmed else '미완성(장중)'}\n")
    for win in (5, 10, 20, 60):
        names = sorted({e['name'] for e in strict if e.get('ago') is not None and e['ago'] < win})
        print(f"최근 {win}거래일 보라봉 {len(names)}종목")
    print("\n=== 최근 20거래일 보라봉 (종목당 한 줄 · 최근 발생일 기준) ===")
    rows = []
    for code, es in by.items():
        es = [e for e in es if e.get("ago") is not None and e["ago"] < 20]
        if not es:
            continue
        last = max(es, key=lambda e: e["date"])
        rows.append((last["ago"], last, len(es)))
    for ago, e, n in sorted(rows, key=lambda x: x[0]):
        chg = (e["last_close"] / e["c"] - 1) * 100
        print(f"{e['name']}({e['code']}) 최근 {e['date']} ({ago}거래일 전) · {n}회 · 거래대금 {e['amt']/1e8:,.0f}억 · "
              f"시{e['o']:,.0f} 고{e['h']:,.0f} 저{e['l']:,.0f} 종{e['c']:,.0f} (전일 종가 {e['prev']:,}) · "
              f"고가+{e['high_pct']}% 몸통+{e['body_pct']}% 폭+{e['range_pct']}% · 보라봉 종가 대비 지금 {chg:+.1f}%")
    out = {"updated_at": now.isoformat(timespec="minutes"), "last_date": last_date, "confirmed": confirmed,
           "window": WINDOW, "loose": LOOSE, "events": events}
    Path("purple_result.json").write_text(json.dumps(out, ensure_ascii=False))
    if os.environ.get("SAVE_SIGNAL") == "1":
        try:
            import member_store
            member_store.put("purple", out)
        except Exception as e:  # noqa: BLE001
            print(f"[보라봉 저장] 실패: {e}")


if __name__ == "__main__":
    main()
