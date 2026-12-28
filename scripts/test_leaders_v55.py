"""주도주 근사 필터(v55, 2026-12-28) 단위·정합성 테스트.

실행: python scripts/test_leaders_v55.py
"""
from __future__ import annotations

import json
import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import screen_leaders as sl  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


class BollingerTest(unittest.TestCase):
    def test_flat_series(self):
        b = sl.bollinger([100.0] * 19, 100.0)
        self.assertEqual(b["upper"], 100.0)
        self.assertEqual(b["state"], "break")

    def test_manual_value_and_break(self):
        prev = [100 + i for i in range(19)]  # 100..118
        today = 200.0
        w = prev + [today]
        ma = sum(w) / 20
        sd = math.sqrt(sum((x - ma) ** 2 for x in w) / 20)
        b = sl.bollinger(prev, today)
        self.assertAlmostEqual(b["ma20"], round(ma, 1))
        self.assertAlmostEqual(b["upper"], round(ma + 2 * sd, 1))
        self.assertEqual(b["state"], "break")

    def test_near_and_none(self):
        prev = [100.0] * 19
        # 상단 = 100 + 2*sd. 오늘 종가를 밴드 바로 아래로 두면 near, 많이 아래면 None
        upper = sl.bollinger(prev, 100.0)["upper"]
        near_close = round(upper * 0.98, 2)  # -2% → 3% 안
        b = sl.bollinger(prev, near_close)
        if b["gap"] >= -sl.BB_NEAR:
            self.assertEqual(b["state"], "near")
        far = sl.bollinger(prev, upper * 0.90)
        self.assertIsNone(far["state"])

    def test_too_few_closes(self):
        self.assertIsNone(sl.bollinger([100.0] * 10, 100.0))
        self.assertIsNone(sl.bollinger([100.0] * 19, None))


class ZoneStateTest(unittest.TestCase):
    it = {"price": 100.0, "daily_ma": {"ma5": 95.0, "ma10": 100.0, "ma20": 105.0}}

    def test_reached(self):
        self.assertEqual(sl.zone_state(self.it), "reached")

    def test_below(self):
        self.assertEqual(sl.zone_state({**self.it, "price": 94.0}), "below")

    def test_near_within_3pct(self):
        self.assertEqual(sl.zone_state({**self.it, "price": 107.0}), "near")  # 105 * 1.03 = 108.15

    def test_wait_above_3pct(self):
        self.assertEqual(sl.zone_state({**self.it, "price": 110.0}), "wait")

    def test_none(self):
        self.assertEqual(sl.zone_state({"price": 100.0, "daily_ma": {}}), "none")


class ExclusionTest(unittest.TestCase):
    warns = {"111": ["관리종목", "투자주의"], "222": ["투자주의"], "333": ["단기과열"], "444": ["투자경고", "투자위험"]}

    def test_warn_excl_only(self):
        self.assertEqual(sl.exclusions("111", "가나", self.warns, set()), ["관리종목"])
        self.assertEqual(sl.exclusions("222", "가나", self.warns, set()), [])
        self.assertEqual(sl.exclusions("333", "가나", self.warns, set()), ["단기과열"])
        self.assertEqual(sl.exclusions("444", "가나", self.warns, set()), ["투자경고", "투자위험"])

    def test_spac_and_jeomsang(self):
        self.assertIn("스팩", sl.exclusions("555", "하나스팩12호", {}, set()))
        self.assertIn("스팩", sl.exclusions("556", "ABC SPAC", {}, set()))
        self.assertEqual(sl.exclusions("777", "가나", {}, {"777"}), ["점상"])


class GoldenTraceTest(unittest.TestCase):
    def test_strict_window_latest(self):
        g = {"def": {"d": {"vx": 6.0, "rise": 5.0}}, "window": {"d": 20}, "rows": [
            {"tf": "d", "code": "A", "days": 3, "vx": 7.0, "rise": 6.0, "date": "2026-12-23"},
            {"tf": "d", "code": "A", "days": 1, "vx": 9.0, "rise": 8.0, "date": "2026-12-24"},
            {"tf": "d", "code": "B", "days": 0, "vx": 5.0, "rise": 9.0, "date": "2026-12-28"},   # 거래량 미달
            {"tf": "d", "code": "C", "days": 21, "vx": 10.0, "rise": 9.0, "date": "2026-11-28"},  # 창 밖(20거래일 초과)
            {"tf": "60", "code": "D", "days": 0, "vx": 50.0, "rise": 9.0, "date": "2026-12-28"},  # 분봉은 제외
        ]}
        tr, _ = sl.daily_golden_traces(g)
        self.assertEqual(tr["A"]["days"], 1)
        self.assertNotIn("B", tr)
        self.assertNotIn("C", tr)
        self.assertNotIn("D", tr)


class LeadersJsonConsistencyTest(unittest.TestCase):
    """실제 data/leaders.json 이 화면·산식 규칙대로 계산됐는지 확인한다."""

    @classmethod
    def setUpClass(cls):
        p = DATA / "leaders.json"
        if not p.exists():
            raise unittest.SkipTest("data/leaders.json 없음 — 먼저 python scripts/screen_leaders.py")
        cls.doc = json.loads(p.read_text(encoding="utf-8"))
        cls.rows = cls.doc["rows"]
        cls.p = cls.doc["params"]

    def test_shape_and_score(self):
        doc, p = self.doc, self.p
        for k in ("as_of", "updated_at", "title", "disclaimer", "params", "counts", "rows"):
            self.assertIn(k, doc)
        self.assertIn("근사", doc["title"])
        self.assertIn("다를 수 있습니다", doc["disclaimer"])
        codes = set()
        for r in self.rows:
            self.assertNotIn(r["code"], codes)
            codes.add(r["code"])
            self.assertEqual(r["score"], len(r["c"]), r["code"])
            self.assertTrue(1 <= r["score"] <= 4, r["code"])
            self.assertEqual(len(set(r["c"])), len(r["c"]))
            chg, amt = r["chg"], r["amt"]
            self.assertEqual("shoot" in r["c"], chg is not None and chg >= p["shoot_chg"] and amt >= p["shoot_amt"], r["code"])
            self.assertEqual("big" in r["c"], amt >= p["big_amt"], r["code"])
            early_ca = chg is not None and p["early_chg"][0] <= chg <= p["early_chg"][1] and amt >= p["early_amt"]
            early_ent = r.get("entry_zone") in ("reached", "near")
            self.assertEqual("early" in r["c"], bool(early_ca or early_ent), r["code"])
            if "buyvent" in r["c"]:
                self.assertTrue(r.get("gd") and r.get("bb") and r["bb"]["state"] in ("break", "near"), r["code"])
            if r.get("bb") and r["bb"].get("state") in ("break", "near"):
                self.assertGreaterEqual(r["bb"]["gap"], -p["bb_near"] - 1e-9, r["code"])

    def test_counts_match_rows(self):
        c = self.doc["counts"]
        kept = [r for r in self.rows if not r["excl"]]
        self.assertEqual(c["total_rows"], len(self.rows))
        self.assertEqual(c["excluded"], len(self.rows) - len(kept))
        self.assertEqual(c["total"], len(kept))
        self.assertEqual(c["shoot"], sum(1 for r in kept if "shoot" in r["c"]))
        self.assertEqual(c["big"], sum(1 for r in kept if "big" in r["c"]))
        self.assertEqual(c["buyvent"], sum(1 for r in kept if "buyvent" in r["c"]))
        self.assertEqual(c["early"], sum(1 for r in kept if "early" in r["c"]))
        self.assertEqual(c["two_plus"], sum(1 for r in kept if r["score"] >= 2))
        self.assertEqual(c["rec"], sum(1 for r in kept if "big" in r["c"] and r["score"] >= 2))

    def test_sorted_score_then_big_then_amount(self):
        def key(r):
            return (-r["score"], 0 if "big" in r["c"] else 1, -(r["amt"] or 0), -(r["chg"] if r["chg"] is not None else -999))
        self.assertEqual([key(r) for r in self.rows], sorted(key(r) for r in self.rows))

    def test_no_excluded_warn_in_rows_kept(self):
        kept = [r for r in self.rows if not r["excl"]]
        for r in kept:
            self.assertFalse([w for w in (r.get("warn") or []) if w in sl.WARN_EXCL], r["code"])
            self.assertNotIn("스팩", str(r["name"]).upper(), r["code"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
