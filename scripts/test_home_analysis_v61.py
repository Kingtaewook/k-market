"""K-Market v61 「홈 후보 기업분석 — 수급·뉴스·공시 자동 수집 및 상태 분리」 테스트 (오프라인 · 합성 자료)

실행: python3 scripts/test_home_analysis_v61.py
  - 홈 후보 선정: 2026-12-30 10:35 fixture → 라온시큐어 · 한컴위드 · 현대해상 (app.js topCandidates 와 같은 규칙)
  - 4가지 상태: 정상 자료(ok) · 일부 실패(fail — 이전 자료·저장 시각·기준일 유지) · 결과 0건(zero — 미확인) · 미수집(기록 없음)
  - 자동 수집 대상 전환: 홈 후보가 바뀌면(10:35 → 저녁 스냅샷) 수집 대상이 따라 바뀌고 history 에 남는다
  - 같은 대상·오늘 자료면 건너뜀(쿨다운) · 다음 날/오래된 자료는 다시 조회
  - 실패해도 기존 업데이트 파이프라인을 막지 않는다 (fetch 예외는 상태로만 기록)
"""
import datetime as dt
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import home_analysis as ha  # noqa: E402
import formula_journal as fj  # noqa: E402

FIXTURE = json.loads((ROOT / "scripts/fixtures/entry_20261230_1035.json").read_text(encoding="utf-8"))
KST = dt.timezone(dt.timedelta(hours=9))


def at(s):
    return dt.datetime.fromisoformat(s).replace(tzinfo=KST)


class SelectTest(unittest.TestCase):
    def test_1035_fixture_targets(self):
        got = ha.select_targets(entry=FIXTURE, warnings={}, golden={}, market_all={})
        self.assertEqual([t["code"] for t in got], ["042510", "054920", "001450"])
        self.assertEqual([t["name"] for t in got], ["라온시큐어", "한컴위드", "현대해상"])
        self.assertTrue(all(set(t) == {"code", "name"} for t in got))

    def test_limit_and_empty(self):
        self.assertEqual(len(ha.select_targets(entry=FIXTURE, warnings={}, golden={}, market_all={}, limit=2)), 2)
        self.assertEqual(ha.select_targets(entry={}, warnings={}, golden={}, market_all={}), [])
        self.assertEqual(ha.select_targets(entry={"items": []}, warnings={}, golden={}, market_all={}), [])

    def test_risk_warning_excluded(self):
        w = {"042510": ["투자경고"]}   # 1순위 위험 → 제외
        got = ha.select_targets(entry=FIXTURE, warnings=w, golden={}, market_all={})
        self.assertNotIn("042510", [t["code"] for t in got])
        self.assertEqual(len(got), 3)


class CollectStateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.comps = self.base / "companies"
        self.state = self.base / "home_analysis.json"
        self.targets = [{"code": "111111", "name": "가나다"}]
        (self.comps).mkdir(parents=True)

    def tearDown(self):
        self.tmp.cleanup()

    def _comp(self, code="111111"):
        return json.loads((self.comps / f"{code}.json").read_text(encoding="utf-8"))

    def fetchers(self, flows=None, news=None, disclosures=None):
        def mk(v):
            if isinstance(v, Exception):
                def boom(code, name=None):
                    raise v
                return boom
            return (lambda code, name=None: v) if v is not None else None
        out = {}
        if flows is not None: out["flows"] = mk(flows)
        if news is not None: out["news"] = mk(news)
        if disclosures is not None: out["disclosures"] = mk(disclosures)
        return out

    def test_normal_ok_then_partial_fail_then_zero(self):
        flows = [["2026-12-29", 1.0, 2.0, 3.0, 100.0, 0.45], ["2026-12-30", 5.0, 6.0, 7.0, 110.0, 0.46]]
        news = [{"date": "2026-12-30", "title": "가나다 호실적", "impact": "긍정", "url": "https://n.news/1"},
                {"date": "2026-12-29", "title": "가나다 공급계약", "impact": "긍정", "url": "https://n.news/2"}]
        disc = [{"date": "2026-12-28", "title": "단일판매ㆍ공급계약체결", "url": "https://dart/1", "impact": "긍정"}]

        # 1) 정상 자료
        t1 = at("2026-12-30T20:12:00")
        r1 = ha.collect(t1, self.targets, self.fetchers(flows, news, disc),
                        entry_as_of="2026-12-30T20:12:32+09:00", comp_dir=self.comps, state_path=self.state)
        c = self._comp()
        it = c["analysis"]["items"]
        self.assertEqual(c["analysis"]["updated_at"], "2026-12-30T20:12+09:00")
        self.assertEqual(it["flows"], {"status": "ok", "fetched_at": "2026-12-30T20:12+09:00", "saved_at": "2026-12-30T20:12+09:00",
                                       "as_of": "2026-12-30", "count": 2})
        self.assertEqual(it["news"]["as_of"], "2026-12-30")
        self.assertEqual(it["news"]["count"], 2)
        self.assertEqual(it["disclosures"]["as_of"], "2026-12-28")
        self.assertEqual(c["flows"], flows)
        self.assertEqual(c["news"], news)
        self.assertEqual(c["disclosures"], disc)
        self.assertEqual(r1["state"]["targets"], [{"code": "111111", "name": "가나다"}])
        self.assertEqual(len(r1["state"]["history"]), 1)
        self.assertEqual(r1["state"]["history"][0]["at"], "2026-12-30T20:12+09:00")

        # 2) 일부 실패 — 수급(flows) 실패 · 뉴스 0건 · 공시 정상
        t2 = at("2026-12-31T09:35:00")
        ha.collect(t2, self.targets, self.fetchers(RuntimeError("HTTP 500"), [], disc),
                   comp_dir=self.comps, state_path=self.state)
        c = self._comp()
        it = c["analysis"]["items"]
        self.assertEqual(it["flows"]["status"], "fail")
        self.assertEqual(it["flows"]["fetched_at"], "2026-12-31T09:35+09:00")     # 이번 조회 시각
        self.assertEqual(it["flows"]["saved_at"], "2026-12-30T20:12+09:00")       # 이전 저장 시각 유지
        self.assertEqual(it["flows"]["as_of"], "2026-12-30")                      # 이전 수급 기준일 유지
        self.assertEqual(c["flows"], flows)                                        # 이전 자료 유지
        self.assertIn("HTTP 500", it["flows"]["error"])
        # 결과 0건 — 조회는 끝났는데 자료 없음
        self.assertEqual(it["news"]["status"], "zero")
        self.assertEqual(it["news"]["fetched_at"], "2026-12-31T09:35+09:00")
        self.assertIsNone(it["news"]["as_of"])
        self.assertEqual(it["news"]["count"], 0)
        self.assertEqual(c["news"], [])                                            # 순매수량 등은 미확인 상태
        # 공시는 정상
        self.assertEqual(it["disclosures"]["status"], "ok")
        self.assertEqual(it["disclosures"]["saved_at"], "2026-12-31T09:35+09:00")
        self.assertEqual(it["disclosures"]["as_of"], "2026-12-28")

    def test_fail_without_previous_data(self):
        t = at("2026-12-31T09:35:00")
        ha.collect(t, self.targets, self.fetchers(RuntimeError("timeout"), None, None),
                   comp_dir=self.comps, state_path=self.state)
        c = self._comp()
        it = c["analysis"]["items"]["flows"]
        self.assertEqual(it["status"], "fail")
        self.assertIsNone(it["saved_at"])
        self.assertIsNone(it["as_of"])
        self.assertNotIn("news", c["analysis"]["items"])   # 건드리지 않은 항목은 기록도 만들지 않음
        self.assertNotIn("news", c)

    def test_uncollected_company_has_no_analysis(self):
        # 관심 종목·홈 후보 어디에도 없는 종목 파일은 손대지 않는다 (화면이 '미수집' 으로 판정)
        p = self.comps / "999999.json"
        p.write_text(json.dumps({"code": "999999", "name": "미수집종목"}, ensure_ascii=False), encoding="utf-8")
        ha.collect(at("2026-12-31T09:35:00"), self.targets, self.fetchers([["2026-12-30", 1, 2, 3, 4, 0.5]], [], []),
                   comp_dir=self.comps, state_path=self.state)
        self.assertNotIn("analysis", json.loads(p.read_text(encoding="utf-8")))

    def test_missing_fetcher_keeps_item(self):
        ha.collect(at("2026-12-30T20:12:00"), self.targets, self.fetchers([["2026-12-30", 1, 2, 3, 4, 0.5]], [], []),
                   comp_dir=self.comps, state_path=self.state)
        before = self._comp()["analysis"]["items"]["flows"]
        ha.collect(at("2026-12-31T08:20:00"), self.targets, self.fetchers(None, [{"date": "2026-12-31", "title": "t"}], None),
                   comp_dir=self.comps, state_path=self.state)
        it = self._comp()["analysis"]["items"]
        self.assertEqual(it["flows"], before)                 # 아침 실행처럼 수급을 건드리지 않을 때는 그대로
        self.assertEqual(it["news"]["status"], "ok")


class MaybeCollectTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name) / "data"
        (self.data / "companies").mkdir(parents=True)
        shutil.copy2(ROOT / "scripts/fixtures/entry_20261230_1035.json", self.data / "entry.json")
        (self.data / "warnings.json").write_text(json.dumps({"as_of": "2026-12-30", "w": {}}), encoding="utf-8")
        (self.data / "golden.json").write_text(json.dumps({"rows": []}), encoding="utf-8")
        (self.data / "market_all.json").write_text(json.dumps({"fields": ["amount"], "rows": {}}), encoding="utf-8")
        self.state = self.data / "home_analysis.json"
        self.calls = []
        self._p = [mock.patch.object(ha, "DATA", self.data), mock.patch.object(fj, "DATA", self.data)]
        for p in self._p:
            p.start()

    def tearDown(self):
        for p in self._p:
            p.stop()
        self.tmp.cleanup()

    def _fetchers(self, fail_codes=()):
        def mk(key):
            def fn(code, name=None):
                self.calls.append((key, code))
                if code in fail_codes:
                    raise RuntimeError("network down")
                if key == "flows":
                    return [["2026-12-30", 1.0, 2.0, 3.0, 100.0, 0.4]]
                if key == "news":
                    return [{"date": "2026-12-30", "title": f"{name} 뉴스", "url": "https://n.news/x"}]
                return [{"date": "2026-12-29", "title": f"{name} 공시", "url": "https://dart/x"}]
            return fn
        return {"flows": mk("flows"), "news": mk("news"), "disclosures": mk("disclosures")}

    def test_first_run_collects_targets_and_writes_state(self):
        now = at("2026-12-30T10:35:00")
        r = ha.maybe_collect(now, fetchers=self._fetchers(), state_path=self.state)
        self.assertEqual({t["code"] for t in r["targets"]}, {"042510", "054920", "001450"})
        self.assertEqual(len(r["results"]), 9)                       # 3종목 × 3항목
        self.assertFalse(r.get("skipped"))
        st = json.loads(self.state.read_text(encoding="utf-8"))
        self.assertEqual([t["name"] for t in st["targets"]], ["라온시큐어", "한컴위드", "현대해상"])
        self.assertEqual(len(st["history"]), 1)
        self.assertEqual(st["history"][0]["at"], "2026-12-30T10:35+09:00")
        self.assertEqual(st["entry_as_of"], FIXTURE["as_of"])
        comp = json.loads((self.data / "companies/042510.json").read_text(encoding="utf-8"))
        self.assertEqual(comp["analysis"]["items"]["flows"]["status"], "ok")
        self.assertEqual(comp["news"][0]["title"], "라온시큐어 뉴스")
        self.assertEqual(comp["flows"][0][0], "2026-12-30")

    def test_same_targets_same_day_skipped_then_stale_recollects(self):
        t0 = at("2026-12-30T10:35:00")
        ha.maybe_collect(t0, fetchers=self._fetchers(), state_path=self.state)
        self.calls.clear()
        r2 = ha.maybe_collect(at("2026-12-30T10:50:00"), fetchers=self._fetchers(), state_path=self.state)
        self.assertTrue(r2.get("skipped"))
        self.assertEqual(self.calls, [])                             # 쿨다운: 아무것도 조회하지 않음
        # 3시간(refresh_minutes) 지나면 같은 대상도 다시 조회
        r3 = ha.maybe_collect(at("2026-12-30T13:40:00"), fetchers=self._fetchers(), state_path=self.state)
        self.assertFalse(r3.get("skipped"))
        self.assertEqual(len(self.calls), 9)
        # 다음 날이면 다시 조회
        self.calls.clear()
        r4 = ha.maybe_collect(at("2026-12-31T08:20:00"), fetchers=self._fetchers(), state_path=self.state)
        self.assertFalse(r4.get("skipped"))
        self.assertEqual(len(self.calls), 9)

    def test_target_switch_follows_home_candidates(self):
        t0 = at("2026-12-30T10:35:00")
        ha.maybe_collect(t0, fetchers=self._fetchers(), state_path=self.state)
        # 저녁 스냅샷: 라온시큐어가 이탈(broken) → 홈 후보가 바뀐다
        evening = json.loads(json.dumps(FIXTURE))
        evening["as_of"] = "2026-12-30T20:12:32+09:00"
        for it in evening["items"]:
            if it["code"] == "042510":
                it["a_state"], it["b_state"], it["status"] = "broken", "none", "broken"
                it["broken"], it["a_broken"] = True, True
        (self.data / "entry.json").write_text(json.dumps(evening, ensure_ascii=False), encoding="utf-8")
        self.calls.clear()
        r = ha.maybe_collect(at("2026-12-30T20:12:00"), fetchers=self._fetchers(), state_path=self.state)
        self.assertFalse(r.get("skipped"))
        new_codes = [t["code"] for t in r["targets"]]
        self.assertNotIn("042510", new_codes)
        self.assertEqual(len(new_codes), 3)
        self.assertEqual({c for k, c in self.calls}, set(new_codes))   # 바뀐 대상 3종목만 새로 조회
        self.assertEqual(len(self.calls), 9)
        st = json.loads(self.state.read_text(encoding="utf-8"))
        self.assertEqual(len(st["history"]), 2)
        self.assertEqual([t["code"] for t in st["history"][0]["targets"]], ["042510", "054920", "001450"])
        self.assertEqual(st["history"][0]["at"], "2026-12-30T10:35+09:00")
        self.assertEqual([t["code"] for t in st["history"][-1]["targets"]], new_codes)
        self.assertEqual(st["history"][-1]["at"], "2026-12-30T20:12+09:00")
        # 새 대상 파일에 수집 상태가 생겼다
        first_new = json.loads((self.data / f"companies/{new_codes[0]}.json").read_text(encoding="utf-8"))
        self.assertEqual(first_new["analysis"]["items"]["news"]["status"], "ok")

    def test_partial_failure_does_not_raise(self):
        t = at("2026-12-30T10:35:00")
        r = ha.maybe_collect(t, fetchers=self._fetchers(fail_codes=("042510",)), state_path=self.state)
        self.assertEqual(len(r["targets"]), 3)
        comp = json.loads((self.data / "companies/042510.json").read_text(encoding="utf-8"))
        it = comp["analysis"]["items"]
        self.assertEqual(it["flows"]["status"], "fail")
        self.assertEqual(it["news"]["status"], "fail")
        self.assertEqual(it["disclosures"]["status"], "fail")
        other = json.loads((self.data / "companies/054920.json").read_text(encoding="utf-8"))
        self.assertEqual(other["analysis"]["items"]["flows"]["status"], "ok")

    def test_no_entry_no_collect(self):
        (self.data / "entry.json").write_text("{}", encoding="utf-8")
        self.assertIsNone(ha.maybe_collect(at("2026-12-30T10:35:00"), fetchers=self._fetchers(), state_path=self.state))


if __name__ == "__main__":
    unittest.main(verbosity=2)
