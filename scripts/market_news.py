"""K-Market 뉴스 종합 수집 스크립트 (국내시황 · 글로벌·미국 · 경제·금리 · 주요속보).

네이버 증권 공개 뉴스 API(키 불필요·무료)에서 헤드라인을 모아
제목 키워드로 긍정/보통/악재(저장값 긍정/중립/주의)를 자동 분류하고 중복을 제거해
`data/market_news.json` 에 저장합니다. 기사 전문은 저장하지 않고 제목·요약·원문 링크만 남깁니다.

- 주요 뉴스(MAINNEWS) + 뉴스 포커스 시황·전망(sid=401) → 국내시황
- 뉴스 포커스 해외증시(sid=403) + 해외 뉴스(로이터) → 글로벌·미국
- 뉴스 포커스 채권·선물(sid=404) + 경제 일반(sid=429) → 경제·금리
- 실시간 속보(FLASHNEWS) → 주요속보

증시와 무관한 기사(연예·영화·스포츠·부고/사망·탄핵/시위/정치·혼인/출산/복지·사건사고·노조/CSR 등)는
`is_relevant()` 로 걸러내고, 글로벌·미국·경제·금리는 증시·금융 키워드가 제목에 있는 기사만 남깁니다.
필터 후에도 카테고리마다 24건을 채울 수 있게 각 출처를 여러 페이지(주요 뉴스 3 · 시황 2 ·
해외증시 2 · 채권/경제 2 · 실시간 속보 4페이지, 해외 뉴스 60건)에서 모읍니다.

`update_data.py` 가 하루 두 번(08:20 · 15:47) 호출하고, `live_update.py`(평일 장중 15분마다 실행)가
마지막 수집 후 13분이 지났을 때만 `collect_and_save_if_stale()` 로 장중 속보를 새로 받습니다.
따로 돌려 보려면:
    python scripts/market_news.py
한 카테고리가 실패해도 나머지는 저장되고, 통째로 실패하면 직전 파일을 유지합니다.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
KST = dt.timezone(dt.timedelta(hours=9))

UA = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Referer": "https://stock.naver.com/news/mainnews",
}
SESSION = requests.Session()
SESSION.headers.update(UA)

BASE = "https://stock.naver.com"
CATEGORIES = ["국내시황", "글로벌·미국", "경제·금리", "주요속보"]
PER_CATEGORY = 24  # 카테고리당 최종 보관 수
FRESH_MIN = 13     # live_update.py 가 장중 뉴스를 다시 받는 최소 간격(분) — 15분 주기 실행에서 매번 새로 받도록

# ---------------------------------------------------------------- 증시 무관 기사 제외 필터
# 연예·영화·스포츠·공연 / 부고·사망 / 탄핵·시위·정치집회 / 혼인·출산·복지 / 사건사고 / 노조·CSR·수상 등
NOISE = re.compile(
    r"(연예|아이돌|걸그룹|보이그룹|가수|배우|영화|드라마|시상식|예능|콘서트|공연|팬미팅|앨범|투어|K-?POP|한류"
    r"|데뷔\s*(첫|앨범|곡|무대|투어|공연|싱글)|좌석\s*매진|매진\s*행렬"
    r"|축구|야구|농구|배구|골프|올림픽|월드컵|K리그|MLB|NBA|홈런|우승"
    r"|사망|별세|타계|부고|숨졌|숨진|향년|장례|추모|영면"
    r"|탄핵|시위|집회|농성|규탄|대법원장|헌법재판소|국회의원|여당|야당|공약|총선|대선|경선|계엄"
    r"|혼인|결혼|출산|출생|신혼|육아|보육|양육|기본소득|공공임대|급전대출|서민금융|취약층|지역\s*화폐|민생|저소득층|백수"
    r"|화재|폭발|부상자|구속|체포|살인|폭행|음주운전|마약|실종|대피|사고\s*관련|사고로|사고\s*발생|교통사고|욕설\s*파문"
    r"|노조|성금|기부|경품|티저|실무교육|건강검진|상생\s*행보|위조지폐|올해의|사회공헌|재능기부"
    r"|신입회원\s*선정|로봇기업\s*선정|대표\s*취임|취임식|\[인사\]|인사\s*발령)"
)
# 카테고리별 추가 제외 (글로벌·미국: 전쟁·정치·외교·인사 기사)
NOISE_EXTRA = {
    "글로벌·미국": re.compile(
        r"(전쟁|공습|미사일|군사|파병|증파|상륙훈련|정상회담|백악관|대통령|총리|지명|발탁|사임|사퇴|국유지|특혜|어린이)"),
}
# 글로벌·미국 · 경제·금리: 제목에 증시·금융·거시 키워드가 있어야 남김
ALLOW = {
    "글로벌·미국": re.compile(
        r"(증시|주가|주식|지수|나스닥|다우|S&P|러셀|코스피|코스닥|랠리|급등|급락|반등|약세|강세|매수|매도|순매수|순매도|공매도"
        r"|투자|자금|조달|기업공개|IPO|상장|공모|인수|합병|M&A|매각|배당|자사주|주주|주총|실적|매출|영업이익|순이익|수익|전망|어닝"
        r"|가이던스|신용등급|등급전망|목표주가|기업가치|밸류에이션|채권|국채|회사채|금리|수익률|환율|루피|위안|엔화|달러|통화|물가"
        r"|인플레이션|CPI|GDP|성장률|실업|고용|무역|수출|수입|관세|제재|수출통제|수출제한|공급망|원유|유가|금값|구리|코코아|원자재"
        r"|천연가스|알루미늄|리튬|희토류|반도체|기술주|관련주|주도주|연준|Fed|연방준비제도|한은|한국은행|ECB|BOJ|일본은행|금통위"
        r"|기준금리|긴축|완화|정부\s*부채|부채|외환\s*시장|시장\s*개장|유럽개장|주목해야\s*할\s*요인|주목할\s*요인|MORNING\s*BID"
        r"|기준\s*시세|시점\s*현황|월가|월스트리트|자산시장|증권사|운용사|자산운용|리츠|과징금|추천|배당금)"),
    "경제·금리": re.compile(
        r"(채권|국채|회사채|영구채|금리|수익률|환율|원/달러|원·달러|외환|달러|위안|엔화|물가|유가|원유|구리|금값"
        r"|GDP|성장|경기|투자|자금|ETF|펀드|증시|코스피|코스닥|은행|금융|한은|한국은행|금통위|발권력|대출|예금"
        r"|세액공제|세제|예산|재정|무역|수출|수입|고용|실업|소비|소매|제조업|PMI|무역수지|부채|가계|기업|산업|시장"
        r"|상장|공모|배당|실적|매출|영업이익|조달|발행|기준금리|연준|등급전망|신용등급|상폐|자산운용|증권사)"),
}


def is_relevant(title: str, category: str) -> bool:
    """증시·거시·금융에 의미 있는 기사인가. 아니면 False."""
    t = title or ""
    if NOISE.search(t):
        return False
    extra = NOISE_EXTRA.get(category)
    if extra and extra.search(t):
        return False
    allow = ALLOW.get(category)
    if allow and not allow.search(t):
        return False
    return True

# ---------------------------------------------------------------- 감성 분류 (제목 키워드, 참고용)
POS = {
    "상승 마감": 2.5, "상승 출발": 2.0, "상승 전환": 2.0, "상승폭 확대": 2.0, "강세 마감": 2.5,
    "반등": 2.0, "급등": 2.0, "폭등": 2.5, "신고가": 2.0, "사상 최대": 3.0, "역대 최대": 3.0,
    "최고치": 2.0, "순매수": 1.5, "매수 전환": 1.5, "호조": 2.0, "호실적": 2.5, "흑자전환": 3.0,
    "어닝 서프라이즈": 3.0, "어닝서프라이즈": 3.0, "수주": 2.0, "수혜": 1.5, "개선": 1.0,
    "회복": 1.5, "훈풍": 2.0, "기대": 0.7, "상향": 1.5, "목표가 상향": 3.0, "목표주가 상향": 3.0,
    "완화": 1.5, "흑자": 1.5, "성장": 1.0, "안도": 1.5, "상승": 1.0, "증가": 0.5, "돌파": 1.5,
    "강세": 1.5, "사상 첫": 1.0, "최대 실적": 3.0, "공급계약": 2.5, "승인": 1.5, "선정": 0.5,
    "자사주 매입": 2.0, "자사주 소각": 2.5, "배당 확대": 2.0, "실적 개선": 2.0, "턴어라운드": 2.0,
    "훨훨": 1.5, "껑충": 1.5, "날개": 1.5, "러브콜": 1.5, "질주": 1.5, "↑": 1.5,
}
NEG = {
    "하락 마감": 2.5, "하락 출발": 2.0, "하락 전환": 2.0, "하락폭 확대": 2.0, "약세 마감": 2.5,
    "급락": 2.5, "폭락": 3.0, "추락": 2.5, "신저가": 2.0, "최저": 1.5, "순매도": 1.5,
    "매도 전환": 1.5, "매도": 0.7, "매도세": 1.2, "우려": 1.2, "경고": 1.5, "위기": 2.0,
    "악재": 2.0, "침체": 2.0, "부진": 1.5, "손실": 1.5, "적자": 2.0, "적자전환": 3.0,
    "하향": 1.5, "목표가 하향": 3.0, "목표주가 하향": 3.0, "강등": 2.0, "수출통제": 1.5,
    "규제 강화": 1.5, "규제": 0.7, "긴축": 2.0, "불안": 1.5, "휘청": 1.5, "흔들": 1.2,
    "이탈": 1.2, "자금난": 1.5, "쇼크": 2.0, "악화": 1.5, "하락": 1.0, "감소": 0.7, "축소": 1.0,
    "둔화": 1.2, "부담": 1.0, "공매도": 1.0, "경계": 1.0, "불확실": 1.2, "리스크": 1.0,
    "상장폐지": 3.0, "거래정지": 3.0, "리콜": 2.0, "소송": 1.5, "제재": 1.5, "과징금": 1.5,
    "무산": 2.5, "불발": 2.5, "철회": 2.0, "취소": 1.5, "연기": 1.0, "중단": 1.2,
    "유상증자": 2.0, "전환사채": 1.2, "희석": 1.5, "먹구름": 1.5, "한파": 1.5, "빨간불": 1.5,
    "경색": 1.5, "역풍": 1.5, "발목": 1.2, "급감": 2.0, "주춤": 1.2, "멈춤": 1.0, "↓": 1.5,
}


def classify_market(title: str) -> str:
    """제목의 시장 분위기 → 저장값 '긍정' / '중립' / '주의'(화면에선 악재). 참고용 자동 분류."""
    t = (title or "").replace("‘", "'").replace("’", "'")
    p = sum(w for k, w in POS.items() if k in t)
    n = sum(w for k, w in NEG.items() if k in t)
    # 방향이 반대로 쓰인 표현 보정
    if re.search(r"(목표(주)?가).{0,8}(낮|하향|내려|깎)", t):
        n += 3
    if re.search(r"(목표(주)?가).{0,8}(높|상향|올려)", t):
        p += 3
    if any(k in t for k in ("낙폭 축소", "하락폭 축소", "반발 매수", "저가 매수", "저점 매수")):
        p += 1.5
    if any(k in t for k in ("상승폭 축소", "상승폭 반납", "상승 반납", "차익 실현", "단기 과열", "과열 경고",
                            "팔자", "매도 우위", "투자경고")):
        n += 1.5
    if any(k in t for k in ("유가 급등", "금리 급등", "환율 급등", "물가 급등", "채권금리 급등", "국채금리 급등")):
        n += 1.5
    if n - p >= 1:
        return "주의"
    if p - n >= 1:
        return "긍정"
    return "중립"


# ---------------------------------------------------------------- 수집
def _get_json(url: str):
    last = None
    for i in range(3):
        try:
            r = SESSION.get(url, timeout=15)
            r.raise_for_status()
            return r.json()
        except Exception as e:  # 네트워크 일시 오류는 재시도
            last = e
            time.sleep(1.2 * (i + 1))
    raise last


def _clean(s) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    s = s.replace("**", " ").replace("…", " ").replace("...", " ")
    return re.sub(r"\s+", " ", s).strip()


def _clean_title(s) -> str:
    """제목은 원문 부호(…, 따옴표, 대괄호)를 그대로 두고 공백만 정리."""
    return re.sub(r"\s+", " ", str(s or "")).replace("**", "").strip()


def _summary(text, limit=150) -> str:
    s = _clean(text)
    if len(s) > limit:
        cut = s[:limit]
        for sep in (". ", "다. ", "요. ", ", "):
            idx = cut.rfind(sep)
            if idx >= limit * 0.55:
                cut = cut[: idx + len(sep)].rstrip()
                break
        s = cut.rstrip(" ,.") + "…"
    return s


def _item(title, summary, source, category, iso_dt, url, article_id=""):
    iso_dt = iso_dt or ""
    title = _clean_title(title)
    if not title or not url:
        return None
    date = iso_dt[:10] if len(iso_dt) >= 10 else ""
    hhmm = iso_dt[11:16] if len(iso_dt) >= 16 else ""
    return {
        "id": article_id,
        "title": title,
        "summary": _summary(summary),
        "source": _clean(source) or "네이버 증권",
        "category": category,
        "datetime": iso_dt,
        "date": date,
        "time": hhmm,
        "impact": classify_market(title),
        "url": url,
    }


def _iso_from_domestic(s: str) -> str:
    """'2026-12-23 14:02:29' → '2026-12-23T14:02:29+09:00'"""
    s = (s or "").strip()
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?", s)
    if not m:
        return s
    return f"{m.group(1)}-{m.group(2)}-{m.group(3)}T{m.group(4)}:{m.group(5)}:{m.group(6) or '00'}+09:00"


def _iso_from_compact(s: str) -> str:
    """'20261223140715' → '2026-12-23T14:07:15+09:00'"""
    s = str(s or "").strip()
    if len(s) >= 14 and s.isdigit():
        return f"{s[0:4]}-{s[4:6]}-{s[6:8]}T{s[8:10]}:{s[10:12]}:{s[12:14]}+09:00"
    if len(s) == 12 and s.isdigit():
        return f"{s[0:4]}-{s[4:6]}-{s[6:8]}T{s[8:10]}:{s[10:12]}:00+09:00"
    return _iso_from_domestic(s)


def fetch_domestic_list(category: str, page=1, page_size=20, date: str | None = None, out_cat: str = "국내시황"):
    """주요 뉴스(MAINNEWS) · 실시간 속보(FLASHNEWS) 목록 API."""
    url = f"{BASE}/api/domestic/news/list?category={category}&page={page}&pageSize={page_size}"
    if date:
        url += f"&date={date}"
    j = _get_json(url)
    out = []
    for a in j.get("articles") or []:
        oid, aid = a.get("officeId") or "", a.get("articleId") or ""
        art_url = f"https://n.news.naver.com/mnews/article/{oid}/{aid}" if oid and aid else a.get("url")
        it = _item(a.get("title"), a.get("subcontent"), a.get("officeHname") or a.get("officeName"),
                   out_cat, _iso_from_domestic(a.get("datetime")), art_url, f"{oid}-{aid}")
        if it:
            out.append(it)
    return out


def fetch_focus(sid: int, date: str, page=1, page_size=20, out_cat: str = "국내시황"):
    """뉴스 포커스(시황·전망 401 / 해외증시 403 / 채권·선물 404 / 경제 일반 429)."""
    url = f"{BASE}/api/domestic/news/focus?sid={sid}&page={page}&pageSize={page_size}&date={date}&enableFallback=true"
    j = _get_json(url)
    out = []
    for a in j.get("articles") or []:
        oid = a.get("officeID") or a.get("officeId") or ""
        aid = a.get("articleID") or a.get("articleId") or ""
        art_url = a.get("url") or (f"https://n.news.naver.com/mnews/article/{oid}/{aid}" if oid and aid else "")
        iso = _iso_from_compact(a.get("date")) if a.get("date") else _iso_from_domestic(a.get("datetime"))
        it = _item(a.get("title"), a.get("subcontent"), a.get("officeHName") or a.get("officeHname"),
                   out_cat, iso, art_url, f"{oid}-{aid}")
        if it:
            out.append(it)
    return out


def fetch_foreign(size=20, out_cat: str = "글로벌·미국"):
    """해외 뉴스(네이버 증권이 로이터 등에서 번역·제공)."""
    j = _get_json(f"{BASE}/api/foreign/news/v1/foreign?size={size}")
    out = []
    for a in j.get("items") or []:
        oid, aid = a.get("officeId") or "", a.get("articleId") or ""
        art_url = f"https://stock.naver.com/news/worldnews/{aid}?officeId={oid}" if aid else ""
        iso = a.get("datetime") or ""
        if len(iso) == 19 and "T" in iso:
            iso = iso + "+09:00"
        it = _item(a.get("title"), a.get("subcontent"), a.get("officeName"), out_cat, iso, art_url, f"{oid}-{aid}")
        if it:
            out.append(it)
    return out


def _title_key(title: str) -> str:
    return re.sub(r"[\s\"'“”‘’\[\]()·ㆍ…\-,.!?;:]", "", title or "")


def _dedup(items):
    seen, out = set(), []
    for it in items:
        key = _title_key(it["title"])
        idk = it.get("id") or ""
        if not key or key in seen or (idk and idk in seen):
            continue
        seen.add(key)
        if idk:
            seen.add(idk)
        out.append(it)
    return out


def collect(now: dt.datetime | None = None, prev: dict | None = None):
    """카테고리별로 모아 합친 목록과 실패 목록을 돌려준다."""
    now = now or dt.datetime.now(KST)
    date = now.strftime("%Y%m%d")
    errors = []
    parts: dict[str, list] = {c: [] for c in CATEGORIES}

    def add(cat: str, label: str, fn, pages=(1,)):
        # 한 페이지가 실패해도 나머지 페이지·다른 출처는 계속
        for pg in pages:
            try:
                parts[cat] += fn(pg)
            except Exception as e:
                errors.append(f"{label}{'' if pg == 1 else f' p{pg}'}: {str(e)[:120]}")

    # 국내시황: 시황·전망(2페이지) + 주요 뉴스(3페이지) — 필터 후 24건을 채우기 위해 후보를 넓게
    add("국내시황", "시황·전망", lambda pg: fetch_focus(401, date, page=pg, out_cat="국내시황"), (1, 2))
    add("국내시황", "주요 뉴스", lambda pg: fetch_domestic_list("MAINNEWS", page=pg, out_cat="국내시황"), (1, 2, 3))

    # 글로벌·미국: 해외증시(2페이지) + 해외 뉴스(60건)
    add("글로벌·미국", "해외증시", lambda pg: fetch_focus(403, date, page=pg, out_cat="글로벌·미국"), (1, 2))
    try:
        parts["글로벌·미국"] += fetch_foreign(60, out_cat="글로벌·미국")
    except Exception as e:
        errors.append(f"해외 뉴스: {str(e)[:120]}")

    # 경제·금리: 채권·선물(2페이지) + 경제 일반(환율·거시, 2페이지)
    add("경제·금리", "채권·선물", lambda pg: fetch_focus(404, date, page=pg, out_cat="경제·금리"), (1, 2))
    add("경제·금리", "경제 일반", lambda pg: fetch_focus(429, date, page=pg, out_cat="경제·금리"), (1, 2))

    # 주요속보: 실시간 속보 (최신 4페이지)
    add("주요속보", "실시간 속보", lambda pg: fetch_domestic_list("FLASHNEWS", pg, 20, date, out_cat="주요속보"), (1, 2, 3, 4))
    if not parts["주요속보"]:  # 날짜 지정이 비어 있는 날(주말·휴장)은 날짜 없이 다시
        add("주요속보", "실시간 속보(재시도)", lambda pg: fetch_domestic_list("FLASHNEWS", pg, 20, None, out_cat="주요속보"), (1, 2))

    # 중복 제거: 카테고리 순서대로 먼저 나온 기사를 남김 (기사 id · 제목 기준)
    seen: set[str] = set()
    items = []
    counts = {}
    excluded: list[tuple[str, str]] = []
    prev_items = (prev or {}).get("items") or []
    for c in CATEGORIES:
        lst = sorted(parts[c], key=lambda x: x["datetime"] or "", reverse=True)
        lst = _dedup(lst)
        # 증시·거시와 무관한 기사(연예·부고·정치·혼인/복지·사건사고 등)는 보관 전에 제외
        filtered = []
        for it in lst:
            if is_relevant(it["title"], c):
                filtered.append(it)
            else:
                excluded.append((c, it["title"]))
        kept = []
        for it in filtered:
            key = _title_key(it["title"])
            idk = it.get("id") or ""
            if key in seen or (idk and idk in seen):
                continue
            seen.add(key)
            if idk:
                seen.add(idk)
            kept.append(it)
            if len(kept) >= PER_CATEGORY:
                break
        if not parts[c]:  # 이번 수집 자체가 실패 → 직전 카테고리 기사 유지 (필터 때문에 빈 경우 직전 잡음을 되살리지 않음)
            kept = [x for x in prev_items if x.get("category") == c][:PER_CATEGORY]
        parts[c] = kept
        counts[c] = len(kept)
        items += kept
        print(f"[뉴스 종합] {c}: 후보 {len(lst)} → 필터 후 {len(filtered)} → 보관 {len(kept)}")
    if excluded:
        print(f"[뉴스 종합] 증시 무관으로 제외 {len(excluded)}건 · 예: " + " / ".join(t[:34] for _, t in excluded[:6]))

    items.sort(key=lambda x: x.get("datetime") or "", reverse=True)
    final, titles = [], set()
    for it in items:
        k = _title_key(it["title"])
        idk = it.get("id") or ""
        if k in titles or (idk and idk in titles):
            continue
        titles.add(k)
        if idk:
            titles.add(idk)
        final.append(it)
    counts = {c: sum(1 for x in final if x["category"] == c) for c in CATEGORIES}
    tone = {"긍정": 0, "보통": 0, "악재": 0}
    for it in final:
        t = it.get("impact")
        tone["긍정" if t == "긍정" else "악재" if t in ("주의", "부정") else "보통"] += 1
    return final, counts, tone, errors


def collect_and_save(now: dt.datetime | None = None) -> dict | None:
    """수집 → data/market_news.json 저장. 통째로 실패하면 None (직전 파일 유지)."""
    now = now or dt.datetime.now(KST)
    path = DATA / "market_news.json"
    try:
        prev = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        prev = {}
    try:
        items, counts, tone, errors = collect(now, prev)
    except Exception as e:
        print(f"[뉴스 종합] 수집 실패: {e}")
        return None
    if not items:
        print("[뉴스 종합] 모은 기사가 없어 직전 파일을 유지합니다.", errors)
        return None
    data = {
        "as_of": now.isoformat(timespec="seconds"),
        "updated_at": now.isoformat(timespec="minutes"),
        "date": now.date().isoformat(),
        "source": "네이버 증권 (주요 뉴스 · 실시간 속보 · 시황/해외증시/채권·환율 · 해외 뉴스)",
        "note": "제목 키워드 기반 자동 분류이며 참고용입니다. 기사 전문은 원문 링크에서 확인하세요.",
        "categories": CATEGORIES,
        "counts": counts,
        "tone_counts": tone,
        "errors": errors,
        "items": items,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[뉴스 종합] {len(items)}건 저장 · " + " / ".join(f"{c} {counts[c]}" for c in CATEGORIES)
          + f" · 긍정 {tone['긍정']} 보통 {tone['보통']} 악재 {tone['악재']}")
    for e in errors:
        print("  [뉴스 종합] 일부 실패:", e)
    return data


def _last_collected() -> dt.datetime | None:
    """직전 data/market_news.json 의 as_of 시각 (KST tz 포함)."""
    try:
        j = json.loads((DATA / "market_news.json").read_text(encoding="utf-8"))
        last = dt.datetime.fromisoformat(str(j.get("as_of") or ""))
        return last if last.tzinfo else last.replace(tzinfo=KST)
    except Exception:
        return None


def collect_and_save_if_stale(now: dt.datetime | None = None, max_age_min: int = FRESH_MIN) -> dict | None:
    """장중 15분마다 도는 live_update.py 용 — 마지막 수집 후 max_age_min 분이 지났을 때만 새로 받아 저장.
    아직 신선하면 파일을 건드리지 않고 None 을 돌려준다."""
    now = now or dt.datetime.now(KST)
    last = _last_collected()
    if last is not None:
        age = (now - last).total_seconds() / 60
        if 0 <= age < max_age_min:
            print(f"[뉴스 종합] 최근 {age:.0f}분 전 수집분이 있어 건너뜀 (기준 {max_age_min}분)")
            return None
    return collect_and_save(now)


if __name__ == "__main__":
    res = collect_and_save()
    sys.exit(0 if res else 1)
