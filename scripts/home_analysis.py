"""K-Market v61 (2026-12-31) 「홈 후보 기업분석 — 수급·뉴스·공시 자동 수집 및 상태 분리」

관심 종목 등록과 상관없이 **오늘의 후보(홈 후보, 최대 3종목)** 가 바뀌면 수급·뉴스·공시 수집 대상이
자동으로 따라간다. 새 예약 작업 없이 기존 파이프라인 안에서만 돈다.
  - screen_entry.py: entry.json 저장 직후 formula_journal.record 다음에 maybe_collect(now) 를 부른다.
      · live_update(15분·20:12 NXT)·update_data(장 마감)·screen_entry 단독 실행 모두 여기를 지난다.
  - update_data.py: 아침(news) 실행은 screen_entry 를 건너뛰므로 news·disclosures 만 maybe_collect 로 갱신하고,
      장 마감 실행의 상세 수집 대상(watch)에도 홈 후보를 넣는다.

선정 규칙은 화면(assets/app.js topCandidates(3))과 같은 formula_journal.top_candidates 를 그대로 쓴다.

상태 4가지 (models/companies/{code}.json 의 analysis.items.{flows|news|disclosures}):
  - ok    : 이번 조회 성공 + 자료 있음 → saved_at·as_of(자료 기준일)·count
  - zero  : 조회는 정상 완료했지만 0건 → 순매수량 등은 '미확인' (화면에서 빈 자료로 표시)
  - fail  : 수집 실패 → 이전 저장 자료와 saved_at·as_of 는 그대로 두고 fetched_at(조회 시각)만 새로 적는다
  - (analysis 항목이 없고 자료도 없으면 화면은 '미수집' 으로 본다 — 관심 종목에 없는 종목이 처음 이 상태)

data/home_analysis.json (version 1)
  {
    "version": 1,
    "updated_at": ISO, "entry_as_of": ISO,
    "targets": [ {code, name}, ... ],              # 지금 수집 중인 홈 후보
    "history": [ {at: ISO, entry_as_of: ISO, targets: [{code,name}, ...]} ... ]   # 대상이 바뀐 시점들 (최근 10개)
  }

테스트: python3 scripts/test_home_analysis_v61.py
"""
from __future__ import annotations

import datetime as dt
from pathlib import Path

from formula_journal import top_candidates
from update_data import DATA, KST, load, save

ANALYSIS = DATA / "home_analysis.json"
VERSION = 1
KEYS = ("flows", "news", "disclosures")
KEEP_HISTORY = 10
REFRESH_MINUTES = 180          # 같은 대상이어도 3시간이 지나면 새로 조회 (장중 시세 흐름 반영)


def load_state(path=None):
    p = Path(path) if path else ANALYSIS
    st = load(p, None)
    if not isinstance(st, dict) or not isinstance(st.get("targets"), list):
        return {"version": VERSION, "updated_at": None, "entry_as_of": None, "targets": [], "history": []}
    st["history"] = st.get("history") if isinstance(st.get("history"), list) else []
    st["version"] = VERSION
    return st


def select_targets(entry=None, warnings=None, golden=None, market_all=None, limit=3):
    """홈 후보 최대 3종목 → [{"code","name"}]. app.js topCandidates(3) 와 같은 규칙."""
    if entry is None:
        entry = load(DATA / "entry.json", {}) or {}
    if not isinstance(entry, dict) or not isinstance(entry.get("items"), list) or not entry["items"]:
        return []
    out = []
    for it in top_candidates(entry, warnings, golden, market_all, limit):
        if isinstance(it, dict) and it.get("code"):
            out.append({"code": str(it["code"]), "name": str(it.get("name") or "")})
    return out


def item_as_of(key, arr):
    """자료의 기준일 — 수급은 마지막 거래일(행[0]), 뉴스·공시는 날짜의 최댓값."""
    if not arr:
        return None
    if key == "flows":
        days = [str(r[0]) for r in arr if isinstance(r, (list, tuple)) and r and r[0]]
    else:
        days = [str(x.get("date")) for x in arr if isinstance(x, dict) and x.get("date")]
    return max(days) if days else None


def _now(now=None):
    now = now or dt.datetime.now(KST)
    if now.tzinfo is None:
        now = now.replace(tzinfo=KST)
    return now


def _parse_iso(s):
    try:
        t = dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=KST)
    except (TypeError, ValueError):
        return None


def touch_state(st, targets, ts, entry_as_of=None, path=None):
    """수집 대상·이력을 갱신해 data/home_analysis.json 저장. 대상 코드가 바뀔 때만 history 에 한 줄 남긴다."""
    slim = [{"code": t["code"], "name": t.get("name", "")} for t in targets]
    codes = [t["code"] for t in slim]
    prev_codes = [t.get("code") for t in (st.get("targets") or [])]
    hist = list(st.get("history") or [])
    if not hist or [t.get("code") for t in (hist[-1].get("targets") or [])] != codes:
        hist.append({"at": ts, "entry_as_of": entry_as_of, "targets": slim})
    elif hist:
        hist[-1]["entry_as_of"] = entry_as_of or hist[-1].get("entry_as_of")
    st = {**st, "version": VERSION, "updated_at": ts, "entry_as_of": entry_as_of or st.get("entry_as_of"),
          "targets": slim, "history": hist[-KEEP_HISTORY:]}
    save(Path(path) if path else ANALYSIS, st)
    return st


def collect(now, targets, fetchers, entry_as_of=None, comp_dir=None, state_path=None, state=None, state_targets=None):
    """대상 종목의 수급·뉴스·공시를 조회해 companies/{code}.json 에 기록하고 상태를 남긴다.

    fetchers = {"flows": fn(code, name) -> list, "news": ..., "disclosures": ...}
    fetchers 에 없는 항목은 건드리지 않는다 (아침 실행에서 수급은 그대로 두는 식).
    한 항목이 실패해도 이전 저장 자료와 기준일은 그대로 남는다.
    state_targets: home_analysis.json 에 적을 홈 후보 전체 (일부 종목만 다시 조회할 때도 state 는 전체를 유지).
    """
    now = _now(now)
    ts = now.isoformat(timespec="minutes")
    comp_dir = Path(comp_dir) if comp_dir else (DATA / "companies")
    st = state if state is not None else load_state(state_path)
    report = []
    for t in targets:
        code, name = str(t["code"]), t.get("name") or ""
        cpath = comp_dir / f"{code}.json"
        comp = load(cpath, {}) or {}
        comp.setdefault("code", code)
        if name:
            comp.setdefault("name", name)
        ana = comp.get("analysis") if isinstance(comp.get("analysis"), dict) else {}
        items = dict(ana.get("items") or {})
        for key in KEYS:
            fn = (fetchers or {}).get(key)
            if not callable(fn):
                continue
            old = dict(items.get(key) or {})
            old_arr = comp.get(key) if isinstance(comp.get(key), list) else []
            prev_as_of = old.get("as_of") or item_as_of(key, old_arr)
            prev_saved = old.get("saved_at") if old.get("status") == "ok" else None
            if prev_saved is None and old.get("status") == "ok":
                prev_saved = old.get("fetched_at")
            try:
                arr = fn(code, name)
            except Exception as e:  # noqa: BLE001 — 실패해도 이전 저장 자료 유지
                items[key] = {"status": "fail", "fetched_at": ts, "error": str(e)[:160],
                              "saved_at": prev_saved, "as_of": prev_as_of,
                              "count": len(old_arr) if old_arr else int(old.get("count") or 0)}
                report.append({"code": code, "key": key, "status": "fail", "error": str(e)[:160]})
                continue
            arr = list(arr or [])
            if arr:
                items[key] = {"status": "ok", "fetched_at": ts, "saved_at": ts,
                              "as_of": item_as_of(key, arr), "count": len(arr)}
                comp[key] = arr
            else:
                # 조회는 정상 완료했지만 표시할 자료가 없다 — '이번 조회 0건' (미확인)
                items[key] = {"status": "zero", "fetched_at": ts, "saved_at": None, "as_of": None, "count": 0}
                comp[key] = []
            report.append({"code": code, "key": key, "status": items[key]["status"], "count": items[key].get("count", 0)})
        comp["analysis"] = {"updated_at": ts, "target": "home_candidate", "items": items}
        save(cpath, comp)
    st = touch_state(st, state_targets if state_targets is not None else targets, ts, entry_as_of=entry_as_of, path=state_path)
    return {"at": ts, "targets": targets, "results": report, "state": st}


def default_fetchers(include_flows=True):
    """live_update·screen_entry 처럼 update_data 가 모듈로 불려 있는 곳에서 쓰는 기본 조회 함수.
    - 뉴스: update_data.news (네이버 종목 뉴스 · 악재 분류는 그대로)
    - 공시: DART 최근 5일 공시(원문 링크·분류)를 한 번만 받아 종목별로 나눠 쓰고, 없으면 네이버 공시
    - 수급: update_data.flows (네이버 투자자별 순매수 20거래일)
    """
    import update_data as ud
    dart_cache = {}

    def disclosures(code, name=None):
        if "v" not in dart_cache:
            try:
                import sources
                dart_cache["v"] = sources.dart_recent(days=5)
            except Exception as e:  # noqa: BLE001
                print(f"[기업분석] DART 공시 건너뜀: {e}")
                dart_cache["v"] = {}
        recent = dart_cache["v"].get(code) or []
        if recent:
            return [{"date": d.get("date"), "title": d.get("title"), "url": d.get("url"), "impact": d.get("impact")}
                    for d in recent[:6]]
        return ud.disclosures(code)

    out = {"news": lambda code, name=None: ud.news(code, name=name), "disclosures": disclosures}
    if include_flows:
        out["flows"] = lambda code, name=None: ud.flows(code)
    return out


# update_data.main 이 screen_entry 를 부를 때는 자신의 넉넉한 자료(DART·KIS 뉴스 포함)로 직접 수집하므로
# 그 사이 screen_entry 훅의 기본 수집은 건너뛴다.
suspended = False


def _needs_collect(comp_dir, target, now, refresh_minutes):
    comp = load(Path(comp_dir) / f"{target['code']}.json", {}) or {}
    ana = comp.get("analysis") if isinstance(comp.get("analysis"), dict) else None
    if not ana or not ana.get("updated_at"):
        return True
    at = _parse_iso(ana["updated_at"])
    if at is None or at.date() != now.date():
        return True
    return (now - at).total_seconds() >= refresh_minutes * 60


def maybe_collect(now=None, fetchers=None, refresh_minutes=REFRESH_MINUTES, force=False,
                  entry=None, comp_dir=None, state_path=None):
    """홈 후보가 바뀌었거나 자료가 오늘 것이 아니면 그 종목만 조회한다. 바뀐 게 없으면 아무것도 안 한다."""
    now = _now(now)
    entry = entry if entry is not None else (load(DATA / "entry.json", {}) or {})
    targets = select_targets(entry=entry)
    if not targets:
        return None
    st = load_state(state_path)
    prev_codes = [t.get("code") for t in (st.get("targets") or [])]
    cur_codes = [t["code"] for t in targets]
    changed = prev_codes != cur_codes
    cdir = Path(comp_dir) if comp_dir else (DATA / "companies")
    todo = targets if (changed or force) else [t for t in targets if _needs_collect(cdir, t, now, refresh_minutes)]
    if not todo:
        return {"skipped": True, "targets": targets, "state": st}
    if fetchers is None:
        fetchers = default_fetchers()
    return collect(now, todo, fetchers, entry_as_of=entry.get("as_of"), comp_dir=cdir,
                   state_path=state_path, state=st, state_targets=targets)


if __name__ == "__main__":
    # 수동 1회 실행: 지금 홈 후보를 조회해 상태를 남긴다 (평소에는 파이프라인이 자동 호출)
    res = maybe_collect(force=True)
    print(res if res is None else f"홈 후보 {len(res['targets'])}종목 · 결과 {len(res['results'])}건 @ {res['at']}")
    for r in (res or {}).get("results", []):
        print(" ", r)
