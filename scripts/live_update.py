"""장중·시간외 빠른 시세 갱신 → data/live.json

GitHub Actions 에서 장중 15분마다(09:05~15:35), 11:02(브리핑), 15:47(장 마감 브리핑), 20:12(NXT 마감) 실행.
- 한국투자증권(KIS) 키가 있으면 KIS 멀티종목 시세(30종목/1회)로 전 종목을 받음
  · 환경변수 KIS_APP_KEY, KIS_APP_SECRET (GitHub Secrets)
  · --nxt 면 넥스트레이드(NX) 가격
- 키가 없으면 네이버 증권 시가총액 목록으로 대신 받음 (NXT 는 키가 있어야 함)

옵션
  --brief  10초 브리핑 스냅샷(코스피·상승/하락·테마 등락)도 함께 저장
  --nxt    넥스트레이드 마감 가격 기준 (밤 8시 이후)

실행할 때마다 시세 저장이 끝난 뒤 뉴스 종합(`market_news.py`)도 확인해서, 마지막 수집 후 13분이
지났으면 주요속보·뉴스 종합을 새로 받는다(실패해도 시세·브리핑 갱신은 그대로 성공).
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from update_data import DATA, KST, get, load, num, save, SESSION  # noqa: E402
import member_store  # noqa: E402
from review import is_trading  # noqa: E402

KIS = "https://openapi.koreainvestment.com:9443"
FIELDS = ["close", "chg", "amount"]


# ---------------------------------------------------------------- 한국투자증권
def kis_token(key, secret):
    try:  # 같은 실행에서 update_data.py 가 받아 둔 토큰이 있으면 그대로 (발급은 1분에 1번만 허용)
        import sources
        return sources.kis_token()
    except Exception as e:
        print(f"[KIS] 공유 토큰 없음 → 새로 발급 ({e})")
    r = SESSION.post(f"{KIS}/oauth2/tokenP", json={"grant_type": "client_credentials", "appkey": key, "appsecret": secret},
                     headers={"content-type": "application/json"}, timeout=20)
    j = r.json()
    if not j.get("access_token"):
        raise RuntimeError(f"KIS 토큰 발급 실패: {str(j)[:200]}")
    return j["access_token"]


def kis_get(path, tr_id, params, key, secret, token):
    h = {"authorization": f"Bearer {token}", "appkey": key, "appsecret": secret, "tr_id": tr_id, "custtype": "P",
         "content-type": "application/json; charset=utf-8"}
    for i in range(4):
        r = SESSION.get(f"{KIS}{path}", headers=h, params=params, timeout=20)
        j = r.json()
        if j.get("rt_cd") == "0":
            return j
        if "EGW00201" in str(j.get("msg_cd")):  # 초당 호출 초과 → 잠깐 쉬고 다시
            time.sleep(0.6 * (i + 1))
            continue
        raise RuntimeError(f"{tr_id} {j.get('msg_cd')} {j.get('msg1')}")
    raise RuntimeError(f"{tr_id} 호출 한도 초과")


def kis_all(codes, market):
    key, secret = os.environ["KIS_APP_KEY"], os.environ["KIS_APP_SECRET"]
    token = kis_token(key, secret)
    rows, fails = {}, 0
    for i in range(0, len(codes), 30):
        chunk = codes[i:i + 30]
        params = {}
        for n, c in enumerate(chunk, 1):
            params[f"FID_COND_MRKT_DIV_CODE_{n}"] = market
            params[f"FID_INPUT_ISCD_{n}"] = c
        try:
            j = kis_get("/uapi/domestic-stock/v1/quotations/intstock-multprice", "FHKST11300006", params, key, secret, token)
            for o in j.get("output") or []:
                c, px = o.get("inter_shrn_iscd"), num(o.get("inter2_prpr"))
                if c and px:
                    rows[c] = [px, (num(o.get("prdy_ctrt")) or 0) / 100, num(o.get("acml_tr_pbmn"))]
        except Exception as e:
            fails += 1
            print(f"[KIS] {i}~ 실패: {e}")
        time.sleep(0.08)  # 초당 20건 한도 아래로
    kospi = None
    try:
        j = kis_get("/uapi/domestic-stock/v1/quotations/inquire-index-price", "FHPUP02100000",
                    {"FID_COND_MRKT_DIV_CODE": "U", "FID_INPUT_ISCD": "0001"}, key, secret, token)
        o = j.get("output") or {}
        kospi = {"close": num(o.get("bstp_nmix_prpr")), "chg": (num(o.get("bstp_nmix_prdy_ctrt")) or 0) / 100}
    except Exception as e:
        print(f"[KIS] 코스피 지수 실패: {e}")
    return rows, kospi, fails


# ---------------------------------------------------------------- 네이버 (키가 없을 때)
def naver_all():
    rows = {}
    for mk in ("KOSPI", "KOSDAQ"):
        for page in range(1, 60):
            j = get(f"https://m.stock.naver.com/api/stocks/marketValue/{mk}?page={page}&pageSize=100").json()
            items = j.get("stocks") or []
            if not items:
                break
            for s in items:
                c, px = s.get("itemCode"), num(s.get("closePrice"))
                if c and px:
                    amt = num(s.get("accumulatedTradingValue"))  # 백만원
                    rows[c] = [px, (num(s.get("fluctuationsRatio")) or 0) / 100, amt * 1e6 if amt else None]
            time.sleep(0.1)
    kospi = None
    try:
        j = get("https://m.stock.naver.com/api/index/KOSPI/basic").json()
        kospi = {"close": num(j.get("closePrice")), "chg": (num(j.get("fluctuationsRatio")) or 0) / 100}
    except Exception as e:
        print(f"[네이버] 코스피 지수 실패: {e}")
    return rows, kospi, 0


# ---------------------------------------------------------------- 브리핑 스냅샷
def brief_snapshot(rows, kospi, label, now):
    allp = load(DATA / "market_all.json", {})
    F = allp.get("fields", [])
    base = {c: dict(zip(F, v)) for c, v in (allp.get("rows") or {}).items()}
    up = sum(1 for v in rows.values() if v[1] > 0)
    down = sum(1 for v in rows.values() if v[1] < 0)
    high52 = sum(1 for c, v in rows.items() if base.get(c, {}).get("hi52") and v[0] >= base[c]["hi52"] * 0.995)
    low52 = sum(1 for c, v in rows.items() if base.get(c, {}).get("lo52") and v[0] <= base[c]["lo52"] * 1.005)
    groups = load(DATA / "groups.json", {})
    gchg = {}
    for g in groups.get("themes") or []:
        ch = [rows[c][1] for c in g.get("codes", []) if c in rows]
        if len(ch) >= 3:
            gchg[str(g["no"])] = [round(sum(ch) / len(ch), 5), sum(1 for x in ch if x > 0), sum(1 for x in ch if x < 0)]
    return {"at": now.isoformat(timespec="minutes"), "label": label, "kospi": kospi,
            "breadth": {"up": up, "down": down, "high52": high52, "low52": low52, "total": len(rows)}, "themes": gchg}


def save_journal(now, slot, label, rows, kospi, brief, keep_days=40):
    """오늘 하루 정리용 기록: 오전(am)·장 마감(close)·NXT 마감(nxt) 시점별 강세/약세 테마·업종·종목
    data/journal.json = {"days": {"YYYY-MM-DD": {"am": {...}, "close": {...}, "nxt": {...}}}}"""
    groups = load(DATA / "groups.json", {})

    def gstat(kind):
        out = []
        for g in groups.get(kind) or []:
            ch = [rows[c][1] for c in g.get("codes", []) if c in rows]
            if len(ch) >= 3:
                out.append([g["no"], round(sum(ch) / len(ch), 5), sum(1 for x in ch if x > 0), sum(1 for x in ch if x < 0)])
        out.sort(key=lambda x: x[1], reverse=True)
        return {"top": out[:5], "bottom": out[-5:][::-1]}

    allp = load(DATA / "market_all.json", {})
    F = allp.get("fields", [])
    mc = {c: dict(zip(F, v)).get("marcap") or 0 for c, v in (allp.get("rows") or {}).items()}
    # 급등·급락은 너무 작은 종목(시총 300억 미만)은 빼고
    mv = sorted(((c, v[1]) for c, v in rows.items() if v[1] is not None and mc.get(c, 0) >= 3e10), key=lambda x: x[1], reverse=True)
    amt = sorted(((c, v[1], v[2]) for c, v in rows.items() if v[2]), key=lambda x: x[2] or 0, reverse=True)
    snap = {"at": now.isoformat(timespec="minutes"), "label": label, "kospi": kospi, "breadth": brief.get("breadth"),
            "themes": gstat("themes"), "industries": gstat("industries"),
            "gainers": [[c, round(ch, 4)] for c, ch in mv[:10]], "losers": [[c, round(ch, 4)] for c, ch in mv[-10:][::-1]],
            "active": [[c, round(ch, 4), a] for c, ch, a in amt[:10]]}
    if not is_trading(now.date()):
        print("장이 열리지 않은 날이라 하루 정리 기록은 건너뜀")
        return
    try:  # 회원 전용 저장소 (공개 저장소에는 두지 않음)
        j = member_store.get("journal", {"days": {}})
    except member_store.StoreError as e:
        print(f"하루 정리 기록 건너뜀: {e}")
        return
    day = now.date().isoformat()
    j.setdefault("days", {}).setdefault(day, {})[slot] = snap
    for d in sorted(j["days"])[:-keep_days]:
        del j["days"][d]
    j["updated_at"] = now.isoformat(timespec="minutes")
    try:
        member_store.put("journal", j)
        print(f"하루 정리 기록: {day} {slot}")
    except member_store.StoreError as e:
        print(f"하루 정리 기록 저장 실패: {e}")


def main():
    brief, nxt = "--brief" in sys.argv, "--nxt" in sys.argv
    now = dt.datetime.now(KST)
    manual = os.environ.get("RUN_MODE") == "full"
    if not manual and not is_trading(now.date()):
        print("주말·휴장일 → 시세 갱신 건너뜀 (수동 실행은 그대로 진행)")
        return
    codes = [r[1] for r in load(DATA / "stocks.json", [])]
    use_kis = bool(os.environ.get("KIS_APP_KEY") and os.environ.get("KIS_APP_SECRET"))
    if nxt and not use_kis:
        print("NXT 가격은 한국투자증권 키가 있어야 받을 수 있어요 → 이번에는 건너뜀")
        return
    t0 = time.time()
    rows, kospi, fails = kis_all(codes, "NX" if nxt else "J") if use_kis else naver_all()
    src = ("한국투자증권" if use_kis else "네이버 금융") + (" · NXT" if nxt else "")
    print(f"[{src}] {len(rows)}종목, 실패 묶음 {fails}, {time.time() - t0:.0f}초")
    if len(rows) < 500:
        sys.exit("받은 종목이 너무 적어 저장하지 않음")
    prev = load(DATA / "live.json", {})
    kosdaq = None
    try:  # 코스닥 지수 (네이버 증권 공개 시세)
        j = get("https://m.stock.naver.com/api/index/KOSDAQ/basic").json()
        kosdaq = {"close": num(j.get("closePrice")), "chg": (num(j.get("fluctuationsRatio")) or 0) / 100}
    except Exception as e:
        print(f"[코스닥] 실패: {e}")
    out = {"updated_at": now.isoformat(timespec="minutes"), "date": now.date().isoformat(),
           "session": "nxt" if nxt else "regular", "source": src, "kospi": kospi or prev.get("kospi"),
           "idx": {"kospi": kospi or prev.get("kospi"), "kosdaq": kosdaq or (prev.get("idx") or {}).get("kosdaq")},
           "fields": FIELDS, "rows": {c: v for c, v in sorted(rows.items())}, "brief": prev.get("brief")}
    if brief:
        hm = now.hour * 60 + now.minute
        label = "NXT 마감" if nxt else ("장 마감" if hm >= 15 * 60 + 30 else f"{now:%H:%M} 기준")
        out["brief"] = brief_snapshot(rows, kospi, label, now)
        slot = "nxt" if nxt else ("close" if hm >= 15 * 60 + 30 else ("open" if hm < 10 * 60 else "am"))  # open = 09:20 장 초반
        save_journal(now, slot, label, rows, kospi, out["brief"])
    save(DATA / "live.json", out, compact=True)
    print("live.json 저장" + (" + 브리핑" if brief else ""))
    # 뉴스 종합(주요속보 포함)도 장중에 신선하게 — 마지막 수집 후 13분 넘었을 때만 새로 받고,
    # 뉴스 수집이 실패해도 시세·브리핑 갱신(이미 저장됨)에는 영향이 없게 따로 막는다.
    try:
        import market_news
        market_news.collect_and_save_if_stale(now)
    except Exception as e:
        print(f"[뉴스 종합] 건너뜀(시세 갱신은 정상): {e}")
    # 60분봉 매수 타점 스캐너 — 45분 쿨다운으로 드물게 돌고, 실패해도 시세·브리핑 갱신에는 영향 없음
    try:
        import screen_entry
        screen_entry.collect_and_save_if_stale(now)
    except Exception as e:
        print(f"[타점] 건너뜀(시세 갱신은 정상): {e}")
    # 5·10일선 눌림 | K-Market 모의 (v56) — D 후보(소수)만 60분봉 확인.
    # 정시+2분에 새 60분봉이 아직 안 찍혔으면 45분 쿨다운을 무시하고 즉시 스캔한다. 실패해도 시세 갱신은 그대로.
    try:
        import pullback510
        pullback510.collect_and_save_if_stale(now)
    except Exception as e:
        print(f"[눌림510] 건너뜀(시세 갱신은 정상): {e}")


if __name__ == "__main__":
    main()
