"""1순위 필터(2026-12-25) 단위 테스트 — screen_golden.py 의 jeomsang_of · attach_filters.

실행: python scripts/test_golden_filters.py
합성 자료만 쓴다(네트워크·저장소 파일 없음).
"""
from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import screen_golden as sg  # noqa: E402


def day(date, o, h, l, c, v=1000.0):
    return {"date": date, "open": o, "high": h, "low": l, "close": c, "volume": v}


class JeomsangTest(unittest.TestCase):
    def test_locked_limit_up(self):
        rows = [day("2026-12-23", 1000, 1050, 980, 1000), day("2026-12-24", 1300, 1300, 1300, 1300)]
        self.assertEqual(sg.jeomsang_of(rows), (True, "2026-12-24"))

    def test_kosdaq_299_is_jeomsang(self):
        rows = [day("2026-12-23", 1000, 1010, 990, 1000), day("2026-12-24", 1299, 1299, 1299, 1299)]
        self.assertEqual(sg.jeomsang_of(rows), (True, "2026-12-24"))

    def test_no_trade_flat_bar_is_not_jeomsang(self):
        rows = [day("2026-12-23", 1000, 1010, 990, 1000), day("2026-12-24", 1000, 1000, 1000, 1000, v=0)]
        self.assertEqual(sg.jeomsang_of(rows), (False, None))

    def test_locked_but_small_gain_is_not_jeomsang(self):
        rows = [day("2026-12-23", 1000, 1010, 990, 1000), day("2026-12-24", 1100, 1100, 1100, 1100)]
        self.assertEqual(sg.jeomsang_of(rows), (False, None))

    def test_intraday_limit_touch_is_not_jeomsang(self):
        rows = [day("2026-12-23", 1000, 1010, 990, 1000), day("2026-12-24", 1020, 1300, 1010, 1300)]
        self.assertEqual(sg.jeomsang_of(rows), (False, None))

    def test_too_few_rows(self):
        self.assertEqual(sg.jeomsang_of([day("2026-12-24", 1300, 1300, 1300, 1300)]), (False, None))


def make_ctx():
    return {
        "warn": {"111111": ["관리종목"], "222222": ["투자주의"], "333333": ["단기과열", "투자주의"],
                 "444444": ["투자경고", "투자위험"]},
        "warn_as_of": "2026-12-23",
        "ma": {
            "111111": [1000, 0.0, 0, 0, 0, 0.30, 3000, 500, 50_000_000_000, 100, "2026-12-24"],   # 500억 · 30%
            "222222": [2000, 0.0, 0, 0, 0, 0.96, 2100, 900, 100_000_000_000, 100, "2026-12-24"],  # 정확히 1,000억 · 근접
            "333333": [3000, 0.0, 0, 0, 0, 0.996, 3001, 1000, 120_000_000_000, 100, "2026-12-24"],  # 1,200억 · 돌파
            "444444": [4000, 0.0, 0, 0, 0, 0.94, 5000, 1000, 99_999_999_999, 100, "2026-12-24"],   # 1,000억 미만 · 95% 미만
            "555555": [5000, 0.0, 0, 0, 0, None, 5000, 5000, 1_000_000_000, 100, "2026-12-24"],    # 52주 폭 0 → pos52 null, 종가 == 고가
            "666666": [6000, 0.0, 0, 0, 0, 0.99, 6000, 1000, 2_000_000_000, 100, "2026-12-24"],    # 종가 == hi52 → 돌파
        },
        "ma_idx": {"close": 0, "chg": 1, "r1w": 2, "r1m": 3, "r3m": 4, "pos52": 5, "hi52": 6, "lo52": 7,
                   "amount": 8, "marcap": 9, "last_date": 10},
        "ma_as_of": "2026-12-24",
        "live": {"date": "2026-12-24", "session": "regular",
                 "rows": {"111111": [1000, 0.0, 70_000_000_000]}},
        "spac": {"777777"},
    }


def make_doc():
    return {
        "today": "2026-12-24", "last_day": "2026-12-24",
        "rows": [
            {"code": "111111", "name": "가나다", "tf": "d", "amt": 1},
            {"code": "222222", "name": "라마바", "tf": "d", "amt": 1},
            {"code": "333333", "name": "사아자", "tf": "d", "amt": 1},
            {"code": "444444", "name": "차카타", "tf": "d", "amt": 1},
            {"code": "555555", "name": "파하가", "tf": "d", "amt": 1},
            {"code": "666666", "name": "나다라", "tf": "d", "amt": 1},
            {"code": "777777", "name": "미래에셋비전스팩4호", "tf": "d", "amt": 1},
            {"code": "888888", "name": "Global SPAC Corp", "tf": "d", "amt": 1, "jeomsang": True},
            {"code": "999999", "name": "일반종목", "tf": "d", "amt": 1},
        ],
    }


class AttachFiltersTest(unittest.TestCase):
    def setUp(self):
        self.ctx = make_ctx()
        self.doc = sg.attach_filters(make_doc(), self.ctx)
        self.by = {h["code"]: h for h in self.doc["rows"]}

    def test_existing_fields_kept(self):
        self.assertEqual(self.by["111111"]["name"], "가나다")
        self.assertEqual(self.by["111111"]["amt"], 1)
        self.assertEqual(self.by["111111"]["tf"], "d")

    def test_warn_excl_uses_serious_warnings_only(self):
        self.assertEqual(self.by["111111"]["warn"], ["관리종목"])
        self.assertEqual(self.by["111111"]["excl"], ["관리종목"])
        self.assertEqual(self.by["222222"]["warn"], ["투자주의"])
        self.assertEqual(self.by["222222"]["excl"], [])                    # 투자주의는 제외하지 않는다
        self.assertEqual(self.by["333333"]["excl"], ["단기과열"])          # 단기과열은 제외 · 투자주의는 표시만
        self.assertEqual(self.by["333333"]["warn"], ["단기과열", "투자주의"])
        self.assertEqual(self.by["444444"]["excl"], ["투자경고", "투자위험"])

    def test_spac_by_name_or_listing(self):
        self.assertTrue(self.by["777777"]["spac"])
        self.assertIn("스팩", self.by["777777"]["excl"])
        self.assertTrue(self.by["888888"]["spac"])                       # SPAC 대소문자 무관
        self.assertEqual(self.by["888888"]["excl"], ["스팩", "점상"])       # 스팩 + 점상 둘 다
        self.assertFalse(self.by["999999"]["spac"])
        self.assertEqual(self.by["999999"]["excl"], [])

    def test_jeomsang_flag(self):
        self.assertTrue(self.by["888888"]["jeomsang"])
        self.assertFalse(self.by["999999"]["jeomsang"])

    def test_day_amt_prefers_regular_live_then_market_all(self):
        # regular live 있음 → live 누적 거래대금 (원)
        self.assertEqual(self.by["111111"]["day_amt"], 70_000_000_000)
        self.assertEqual(self.by["111111"]["day_amt_src"], "live")
        self.assertFalse(self.by["111111"]["amt1000"])                    # 500억 < 1,000억
        # live 없음 → market_all amount
        self.assertEqual(self.by["333333"]["day_amt"], 120_000_000_000)
        self.assertEqual(self.by["333333"]["day_amt_src"], "market_all")
        self.assertTrue(self.by["333333"]["amt1000"])
        # 1,000억 경계값 포함
        self.assertTrue(self.by["222222"]["amt1000"])
        self.assertFalse(self.by["444444"]["amt1000"])                    # 999.99억 < 1,000억

    def test_day_amt_ignores_nxt_session_live(self):
        ctx = copy.deepcopy(self.ctx)
        ctx["live"]["session"] = "nxt"
        doc = sg.attach_filters(make_doc(), ctx)
        by = {h["code"]: h for h in doc["rows"]}
        self.assertEqual(by["111111"]["day_amt_src"], "market_all")       # NXT 시간외 값이 아니라 종가 기준
        self.assertEqual(by["111111"]["day_amt"], 50_000_000_000)

    def test_day_amt_falls_back_to_live_when_market_all_missing(self):
        ctx = copy.deepcopy(self.ctx)
        ctx["live"]["rows"]["999999"] = [100, 0.0, 111_000_000_000]
        doc = sg.attach_filters(make_doc(), ctx)
        by = {h["code"]: h for h in doc["rows"]}
        self.assertEqual(by["999999"]["day_amt"], 111_000_000_000)
        self.assertEqual(by["999999"]["day_amt_src"], "live")
        self.assertTrue(by["999999"]["amt1000"])

    def test_hi52_flags(self):
        self.assertEqual(self.by["111111"]["hi52_flag"], None)            # 0.30
        self.assertEqual(self.by["222222"]["hi52_flag"], "near")          # 0.96
        self.assertEqual(self.by["222222"]["pos52"], 0.96)
        self.assertEqual(self.by["222222"]["hi52"], 2100.0)
        self.assertEqual(self.by["333333"]["hi52_flag"], "break")         # 0.996
        self.assertEqual(self.by["444444"]["hi52_flag"], None)            # 0.94
        self.assertIsNone(self.by["555555"]["pos52"])                     # 폭 0 → null
        self.assertEqual(self.by["555555"]["hi52_flag"], "break")         # pos52 null 이어도 종가 == 52주 고가면 돌파
        self.assertEqual(self.by["666666"]["hi52_flag"], "break")         # 종가 == 52주 고가

    def test_missing_market_row_defaults(self):
        self.assertIsNone(self.by["999999"]["day_amt"])
        self.assertIsNone(self.by["999999"]["day_amt_src"])
        self.assertFalse(self.by["999999"]["amt1000"])
        self.assertIsNone(self.by["999999"]["pos52"])
        self.assertIsNone(self.by["999999"]["hi52"])
        self.assertIsNone(self.by["999999"]["hi52_flag"])

    def test_idempotent(self):
        again = sg.attach_filters(copy.deepcopy(self.doc), self.ctx)
        self.assertEqual(again["rows"], self.doc["rows"])

    def test_doc_metadata_and_summary(self):
        self.assertEqual(self.doc["filters"]["warn_excl"], list(sg.WARN_EXCL))
        self.assertEqual(self.doc["filters"]["warn_tag_only"], ["투자주의"])
        self.assertEqual(self.doc["filters"]["amt1000"], 100_000_000_000)
        self.assertEqual(self.doc["filters"]["day_amt_unit"], "원")
        self.assertEqual(self.doc["filter_as_of"], {"warnings": "2026-12-23", "market_all": "2026-12-24", "live": "2026-12-24"})
        s = sg.filter_summary(self.doc["rows"])
        self.assertEqual(s["관리종목"], 1)
        self.assertEqual(s["단기과열"], 1)
        self.assertEqual(s["투자경고"], 1)
        self.assertEqual(s["투자위험"], 1)
        self.assertEqual(s["스팩"], 2)
        self.assertEqual(s["점상"], 1)
        self.assertEqual(s["제외"], 5)        # 111111·333333·444444·777777·888888 (여러 사유여도 한 줄)
        self.assertEqual(s["투자주의"], 2)
        self.assertEqual(s["1000억↑"], 2)     # 222222(정확히 1,000억)·333333(1,200억)
        self.assertEqual(s["52주돌파"], 3)     # 333333·555555·666666
        self.assertEqual(s["52주근접"], 1)     # 222222


if __name__ == "__main__":
    unittest.main(verbosity=2)
