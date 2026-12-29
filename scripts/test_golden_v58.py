"""K-Market v58 단위·정합성 테스트 — 5분봉 황금봉 확정 수식 (2026-12-30, 음달 「핵심전략」 #20834).

실행: python scripts/test_golden_v58.py

확정 키움 수식 (5분봉):
    B = (((L + H + O + C) / 4 * V) / 100000000);      → 억 원 단위 거래대금 근사 (amt5_b)
    B > 거래대금 and C(0) > O(0) and C(0) > O(0) * 상승 and V(0) > V(1) * 배수
    and O(0) * 1.10 >= C
    [지표변수: 거래대금 90 · 상승 1.02 · 배수 2]

1) golden5_shape / golden5_hit — 경계값 (V > V(1)*2.0 초과 · +2% 초과 ~ +10% 이하 · B > 90억 초과)
2) golden() 5분봉 — 2.0배 초과·+2% 초과~10% 이하·90억 초과 판정(hit5), B(억 원, amt5_b),
   기존 느슨한 저장(2배·+1%)과 h/l·breakout 호환, 일봉·60분봉은 그대로
3) AMT5_MIN(기본 90억 · G_AMT5_MIN 재정의) · DEF["5"] · filters.golden5 메타 · amt5_ok
4) 영문 혼합 종목코드 정규식 [0-9][0-9A-Z]{5} — codes.py · screen_golden.py · app.js 정적 확인
5) data/golden.json 스키마 하위 호환 — 실제 2026-12-29 저장본의 기존 키 그대로 + 새 키는 더하기만
"""
from __future__ import annotations

import copy
import importlib
import json
import os
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import codes as cm  # noqa: E402
import screen_golden as sg  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DAY = "20261229"


def bar(hhmm, o, h, l, c, v, day=DAY):
    return {"k": day + hhmm, "o": o, "h": h, "l": l, "c": c, "v": v}


def base_bar(v=4_000_000):
    """09:00 기준 봉 — 다음 봉의 거래량 배수를 정한다 (v=4,000,000 → 다음 봉 9,000,000 이면 vx 2.25)."""
    return bar("0900", 1000, 1000, 1000, 1000, v)


def hit_bar(hhmm="0905", o=1000, h=1035, l=998, c=1030, v=9_000_000):
    """기본 확정 5분봉 — o 1000 · c 1030(+3.0%) · v 9,000,000 → B ≈ 91.4억 · vx 2.25."""
    return bar(hhmm, o, h, l, c, v)


class FormulaBoundaryTest(unittest.TestCase):
    """1) 확정 수식 경계값 — 모두 '초과' 아니면 탈락, 상단 캡만 '이하'."""

    AMT_OK = 10_000_000_000        # 100억 > 90억

    def test_vx_must_be_strictly_over_2(self):
        self.assertFalse(sg.golden5_hit(2.0, 3.0, self.AMT_OK))
        self.assertTrue(sg.golden5_hit(2.0001, 3.0, self.AMT_OK))
        self.assertTrue(sg.golden5_hit(3.0, 3.0, self.AMT_OK))

    def test_rise_strictly_over_2_and_at_most_10(self):
        self.assertFalse(sg.golden5_hit(2.5, 2.0, self.AMT_OK))      # +2.0% 정확히 → 초과 아님
        self.assertTrue(sg.golden5_hit(2.5, 2.0001, self.AMT_OK))
        self.assertTrue(sg.golden5_hit(2.5, 10.0, self.AMT_OK))      # +10.0% 정확히 → 이하라 포함
        self.assertFalse(sg.golden5_hit(2.5, 10.0001, self.AMT_OK))  # +10% 초과 → 상단 캡 탈락
        self.assertFalse(sg.golden5_hit(2.5, -1.0, self.AMT_OK))

    def test_amount_strictly_over_90eok(self):
        self.assertFalse(sg.golden5_hit(2.5, 3.0, 9_000_000_000))     # 정확히 90억 → 초과 아님
        self.assertTrue(sg.golden5_hit(2.5, 3.0, 9_000_000_001))
        self.assertFalse(sg.golden5_hit(2.5, 3.0, 8_999_999_999))

    def test_double_cap_and_none_are_false(self):
        self.assertFalse(sg.golden5_hit(None, 3.0, self.AMT_OK))
        self.assertFalse(sg.golden5_hit(2.5, None, self.AMT_OK))
        self.assertFalse(sg.golden5_hit(2.5, 3.0, None))

    def test_shape_ignores_amount(self):
        self.assertTrue(sg.golden5_shape(2.5, 3.0))
        self.assertFalse(sg.golden5_shape(2.0, 3.0))
        self.assertFalse(sg.golden5_shape(2.5, 10.5))

    def test_constants_are_the_confirmed_parameters(self):
        self.assertEqual(sg.DEF["5"], {"vx": 2.0, "rise": 2.0})
        self.assertEqual(sg.CAP5, 10.0)
        self.assertEqual(sg.AMT5_MIN, 9_000_000_000)
        # 일봉·60분봉은 기존 황금봉 그대로
        self.assertEqual(sg.DEF["d"], {"vx": 6.0, "rise": 5.0})
        self.assertEqual(sg.DEF["60"], {"vx": 3.0, "rise": 2.0})


class Golden5BarTest(unittest.TestCase):
    """2) golden() 5분봉 — 확정 수식으로 hit5·amt5_b 를 남기고 기존 필드·느슨한 저장은 그대로."""

    def test_confirmed_hit_gets_hit5_and_amt5_b(self):
        bars = [base_bar(), hit_bar()]
        g = sg.golden(bars, "5")
        self.assertIsNotNone(g)
        self.assertEqual(g["bar"], DAY + "0905")
        self.assertEqual((g["h"], g["l"], g["c"]), (1035, 998, 1030))
        self.assertAlmostEqual(g["vx"], 2.25, places=2)
        self.assertAlmostEqual(g["rise"], 3.0, places=2)
        amt_raw = (1000 + 1035 + 998 + 1030) / 4 * 9_000_000
        self.assertEqual(g["amt"], round(amt_raw))
        self.assertEqual(g["amt5_b"], round(amt_raw / 1e8, 2))     # 키움 수식 B (억 원)
        self.assertAlmostEqual(g["amt5_b"], 91.42, places=2)
        self.assertIs(g["hit5"], True)
        # 기존 필드 그대로
        for key in ("bar", "ago", "c", "vx", "rise", "amt", "tf", "n", "h", "l",
                    "breakout", "breakout_at", "breakout_c", "breakout_amt"):
            self.assertIn(key, g)
        self.assertEqual(g["tf"], "5")
        self.assertEqual(g["n"], 1)

    def test_vx_exactly_2_is_stored_loose_but_not_hit5(self):
        bars = [base_bar(v=4_500_000), hit_bar(v=9_000_000)]       # vx 정확히 2.0
        g = sg.golden(bars, "5")
        self.assertIsNotNone(g)                                     # 느슨한 저장(2배 이상)에는 남는다
        self.assertEqual(g["vx"], 2.0)
        self.assertIs(g["hit5"], False)                             # 확정 수식은 2배 '초과'

    def test_vx_2_01_is_hit5(self):
        bars = [base_bar(v=4_500_000), hit_bar(v=9_045_000)]       # vx 2.01
        g = sg.golden(bars, "5")
        self.assertEqual(g["vx"], 2.01)
        self.assertIs(g["hit5"], True)

    def test_rise_exactly_2_is_stored_loose_but_not_hit5(self):
        bars = [base_bar(), hit_bar(c=1020)]                        # +2.0% 정확히
        g = sg.golden(bars, "5")
        self.assertIsNotNone(g)
        self.assertEqual(g["rise"], 2.0)
        self.assertIs(g["hit5"], False)

    def test_rise_10_included_and_10_1_capped_out(self):
        g10 = sg.golden([base_bar(), hit_bar(c=1100)], "5")        # +10.0% 정확히 → 포함
        self.assertAlmostEqual(g10["rise"], 10.0, places=2)
        self.assertIs(g10["hit5"], True)
        g101 = sg.golden([base_bar(), hit_bar(c=1101)], "5")       # +10.1% → 상단 캡 탈락
        self.assertAlmostEqual(g101["rise"], 10.1, places=2)
        self.assertIs(g101["hit5"], False)
        self.assertIsNotNone(g101)                                  # 느슨한 저장에는 남는다

    def test_amount_exactly_90eok_not_hit5_over_90eok_is_hit5(self):
        # o 980 · h 1020 · l 980 · c 1020 → 평균 1000 · +4.08% · v 9,000,000 → 정확히 90억
        exact = [base_bar(), hit_bar(o=980, h=1020, l=980, c=1020, v=9_000_000)]
        g0 = sg.golden(exact, "5")
        self.assertEqual(g0["amt"], 9_000_000_000)
        self.assertEqual(g0["amt5_b"], 90.0)
        self.assertIs(g0["hit5"], False)                            # B > 90 초과 아님
        over = [base_bar(), hit_bar(o=980, h=1020, l=980, c=1020, v=9_000_001)]
        g1 = sg.golden(over, "5")
        self.assertGreater(g1["amt"], 9_000_000_000)
        self.assertIs(g1["hit5"], True)

    def test_loose_storage_unchanged(self):
        # 거래량 2.5배 · +1.5% → 느슨한 저장(2배·+1%)에는 남고, 확정 수식(+2% 초과)에는 못 미친다
        loose = sg.golden([base_bar(v=4_000_000), bar("0905", 1000, 1005, 998, 1015, 10_000_000)], "5")
        self.assertIsNotNone(loose)
        self.assertAlmostEqual(loose["rise"], 1.5, places=1)
        self.assertIs(loose["hit5"], False)
        # 거래량 2배 미만(+3%) → 저장하지 않는다
        none = sg.golden([base_bar(v=4_600_000), hit_bar(v=9_000_000)], "5")
        self.assertIsNone(none)

    def test_old_formula_cases_differ_as_expected(self):
        # 기존 기준(3배·+2%)이면 탈락했을 2.25배 · +3% · 91억 봉이 이제 포함된다
        g_new = sg.golden([base_bar(), hit_bar()], "5")
        self.assertLess(g_new["vx"], 3.0)
        self.assertIs(g_new["hit5"], True)
        # 기존이면 포함됐을 3배 · +12% 봉은 상단 캡(+10% 초과)으로 탈락
        g_cap = sg.golden([base_bar(), hit_bar(c=1120)], "5")       # +12%
        self.assertGreater(g_cap["rise"], 10.0)
        self.assertIs(g_cap["hit5"], False)
        # 기존이면 포함됐을 3배 · +3% · 60억 봉은 90억 하한으로 탈락
        g_small = sg.golden([base_bar(v=3_000_000), bar("0905", 1000, 1035, 998, 1030, 6_000_000)], "5")
        self.assertIsNotNone(g_small)                                  # vx 2.0 이상 느슨한 저장
        self.assertEqual(g_small["amt5_b"], round(g_small["amt"] / 1e8, 2))
        self.assertLess(g_small["amt5_b"], 90.0)
        self.assertIs(g_small["hit5"], False)

    def test_breakout_still_attached_after_confirmed_hit(self):
        bars = [base_bar(), hit_bar(),
                bar("0910", 1030, 1045, 1020, 1042, 100_000)]      # 고가 1045 > 1035
        g = sg.golden(bars, "5")
        self.assertEqual(g["breakout"], "breakout")
        self.assertEqual(g["breakout_at"], DAY + "0910")
        self.assertIs(g["hit5"], True)

    def test_latest_confirmed_hit_counts_in_n(self):
        # 09:05 확정 봉 + 09:10 약한 봉(느슨) → 가장 최근 봉은 09:10, n=2
        bars = [base_bar(), hit_bar(),
                bar("0910", 1030, 1035, 1020, 1032, 100_000)]      # rise 0.19% → 느슨한 기준 미달(저장 안 됨)
        g = sg.golden(bars, "5")
        self.assertEqual(g["bar"], DAY + "0905")
        self.assertEqual(g["n"], 1)
        bars2 = [base_bar(v=2_000_000), hit_bar(v=5_000_000),      # 09:05 vx 2.5 · +3.0% (느슨 저장)
                 bar("0910", 1030, 1040, 1020, 1048, 12_000_000)]     # vx 2.4 · +1.75% → 느슨 저장, 확정 아님
        g2 = sg.golden(bars2, "5")
        self.assertEqual(g2["bar"], DAY + "0910")
        self.assertEqual(g2["n"], 2)
        self.assertIs(g2["hit5"], False)

    def test_daily_and_60min_do_not_get_5min_fields(self):
        bars = [base_bar(), hit_bar()]
        for tf in ("d", "60"):
            g = sg.golden(bars, tf)
            self.assertIsNotNone(g)
            self.assertNotIn("amt5_b", g)
            self.assertNotIn("hit5", g)
            self.assertNotIn("breakout", g)

    def test_strict_hit_uses_hit5_when_present_else_thresholds(self):
        # hit5 불리언이 있으면 그 값을 그대로 (스캐너가 반올림 전 값으로 판정)
        self.assertTrue(sg.strict_hit({"tf": "5", "vx": 2.0, "rise": 3.0, "amt": 1e10, "hit5": True}))
        self.assertFalse(sg.strict_hit({"tf": "5", "vx": 9.0, "rise": 3.0, "amt": 9e10, "hit5": False}))
        # hit5 가 없는 옛 행 — 저장값으로 계산: 2배 초과 · +2% 초과~+10% 이하 · 90억 초과
        self.assertTrue(sg.strict_hit({"tf": "5", "vx": 2.01, "rise": 3.0, "amt": 9_000_000_001}))
        self.assertFalse(sg.strict_hit({"tf": "5", "vx": 2.0, "rise": 3.0, "amt": 1e10}))
        self.assertFalse(sg.strict_hit({"tf": "5", "vx": 2.5, "rise": 10.01, "amt": 1e10}))
        self.assertFalse(sg.strict_hit({"tf": "5", "vx": 2.5, "rise": 3.0, "amt": 9_000_000_000}))
        # 일봉·60분봉은 기존 그대로 (이상 포함)
        self.assertTrue(sg.strict_hit({"tf": "d", "vx": 6.0, "rise": 5.0, "amt": 1}))
        self.assertTrue(sg.strict_hit({"tf": "60", "vx": 3.0, "rise": 2.0, "amt": 1}))
        self.assertFalse(sg.strict_hit({"tf": "60", "vx": 2.99, "rise": 2.0, "amt": 1}))


def make_ctx():
    return {"warn": {}, "warn_as_of": "2026-12-29", "ma": {}, "ma_idx": {}, "ma_as_of": "2026-12-29",
            "live": {}, "spac": set()}


class FilterMetaTest(unittest.TestCase):
    """3) attach_filters — amt5_b·hit5·amt5_ok 와 filters.golden5 메타."""

    def test_attach_filters_adds_5min_fields_and_meta(self):
        doc = {"today": "2026-12-29", "last_day": "2026-12-29", "rows": [
            {"code": "0015S0", "name": "페스카로", "tf": "5", "bar": DAY + "0905",
             "vx": 2.25, "rise": 3.0, "amt": 9_141_750_000},              # 확정 충족 · hit5 없음(옛 줄)
            {"code": "0091L0", "name": "엔키화이트햇", "tf": "5", "bar": DAY + "0905",
             "vx": 9.0, "rise": 12.0, "amt": 20_000_000_000},              # 캡 초과
            {"code": "0012G0", "name": "다비오", "tf": "5", "bar": DAY + "0905",
             "vx": 3.0, "rise": 3.0, "amt": 9_000_000_000},               # 정확히 90억
            {"code": "005930", "name": "삼성전자", "tf": "60", "bar": DAY + "1500",
             "vx": 3.5, "rise": 2.5, "amt": 20_000_000_000},
        ]}
        out = sg.attach_filters(doc, make_ctx())
        by = {h["code"]: h for h in out["rows"]}
        self.assertIs(by["0015S0"]["hit5"], True)
        self.assertEqual(by["0015S0"]["amt5_b"], 91.42)
        self.assertIs(by["0015S0"]["amt5_ok"], True)
        self.assertIs(by["0091L0"]["hit5"], False)                        # +12% 상단 캡
        self.assertIs(by["0091L0"]["amt5_ok"], True)                      # 거래대금 하한 자체는 충족
        self.assertIs(by["0012G0"]["hit5"], False)                        # 90억 정확히 → 초과 아님
        self.assertIs(by["0012G0"]["amt5_ok"], False)
        self.assertNotIn("hit5", by["005930"])
        self.assertNotIn("amt5_b", by["005930"])

        f = out["filters"]
        self.assertEqual(f["amt5_min"], 9_000_000_000)
        self.assertTrue(f["amt5_gt"])
        g5 = f["golden5"]
        self.assertEqual((g5["vx_gt"], g5["rise_gt"], g5["cap"], g5["amt_gt"]), (2.0, 2.0, 10.0, 9_000_000_000))
        self.assertEqual((g5["b_field"], g5["hit_field"]), ("amt5_b", "hit5"))
        self.assertIn("((L+H+O+C)/4*V)/100000000", g5["b_formula"])
        self.assertIn("90", f["amt5_note"])

    def test_restate_strict_uses_confirmed_5min_formula(self):
        doc = sg.restate({"rows": [
            {"tf": "5", "vx": 2.25, "rise": 3.0, "amt": 9_141_750_000, "hit5": True},     # 포함
            {"tf": "5", "vx": 2.0, "rise": 3.0, "amt": 1e10, "hit5": False},             # 2배 정확히 탈락
            {"tf": "5", "vx": 5.0, "rise": 11.0, "amt": 2e10, "hit5": False},            # 캡 탈락
            {"tf": "60", "vx": 3.0, "rise": 2.0, "amt": 1},                              # 기존 그대로 포함
            {"tf": "d", "vx": 6.0, "rise": 5.0, "amt": 1},                               # 포함
        ]})
        self.assertEqual(doc["strict"], {"d": 1, "60": 1, "5": 1})

    def test_hwangdol_rows_and_summary_on_confirmed_5min(self):
        rows = [
            {"tf": "5", "code": "0015S0", "vx": 2.25, "rise": 3.0, "amt": 9_600_000_000, "excl": [],
             "breakout": "breakout", "breakout_amt": 9_100_000_000},
            {"tf": "5", "code": "0091L0", "vx": 5.0, "rise": 11.0, "amt": 20_000_000_000, "excl": []},
            {"tf": "5", "code": "0012G0", "vx": 2.5, "rise": 3.0, "amt": 9_000_000_000, "excl": []},
            {"tf": "5", "code": "005930", "vx": 2.5, "rise": 3.0, "amt": 20_000_000_000,
             "excl": ["투자경고"]},
        ]
        self.assertEqual([h["code"] for h in sg.hwangdol_rows(rows)], ["0015S0"])
        s = sg.hwangdol_summary(rows)
        self.assertEqual((s["strict"], s["strict_amt"], s["breakout"], s["invalid"]), (2, 1, 1, 0))
        self.assertEqual(s["amt5_min"], 9_000_000_000)
        self.assertTrue(s["amt5_gt"])
        self.assertIn("90억", s["note"])


class EnvOverrideTest(unittest.TestCase):
    """3-2) G_AMT5_MIN 환경변수 재정의 — 모듈을 다시 읽어 확인하고 원래 값으로 되돌린다."""

    def test_g_amt5_min_env_override(self):
        old = os.environ.get("G_AMT5_MIN")
        try:
            os.environ["G_AMT5_MIN"] = "5000000000"
            importlib.reload(sg)
            self.assertEqual(sg.AMT5_MIN, 5_000_000_000)
            self.assertTrue(sg.golden5_hit(2.5, 3.0, 5_000_000_001))
        finally:
            if old is None:
                os.environ.pop("G_AMT5_MIN", None)
            else:
                os.environ["G_AMT5_MIN"] = old
            importlib.reload(sg)
        self.assertEqual(sg.AMT5_MIN, 9_000_000_000)


class CodeRegexTest(unittest.TestCase):
    """4) 영문 혼합 종목코드 정규식 [0-9][0-9A-Z]{5} 절대 훼손 금지."""

    def test_codes_module_pattern_and_membership(self):
        self.assertEqual(cm.CODE_PATTERN, "[0-9][0-9A-Z]{5}")
        for c in ("005930", "0015S0", "0091L0", "0012G0", "00680K", "03473K", "37550L"):
            self.assertTrue(cm.is_stock_code(c), c)
        for bad in ("5930", "15S0", "ABCDEF", "0015S0X", "0015-s", "0015S_", " 0015S"):
            self.assertFalse(cm.is_stock_code(bad), bad)

    def test_app_js_regex_is_intact(self):
        js = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
        self.assertIn("const STOCK_CODE_RE = /^[0-9][0-9A-Z]{5}$/;", js)

    def test_scanner_has_no_digit_only_code_filter(self):
        src = (ROOT / "scripts" / "screen_golden.py").read_text(encoding="utf-8")
        self.assertNotRegex(src, r"isdigit\(\)[^\n]*code")
        self.assertNotIn(r"\d{6}", src.replace(r"\\d{6}", ""))  # 화면·코드 정규식에 숫자 6자리 전용 필터 없음


class RealGoldenSchemaTest(unittest.TestCase):
    """5) 2026-12-29 data/golden.json 스키마 하위 호환 — 기존 키 그대로, 새 키는 더하기만."""

    @classmethod
    def setUpClass(cls):
        p = ROOT / "data" / "golden.json"
        if not p.exists():
            raise unittest.SkipTest("data/golden.json 없음")
        cls.doc = json.loads(p.read_text(encoding="utf-8"))

    def test_top_level_schema_backward_compatible(self):
        d = self.doc
        for k in ("updated_at", "mode", "closed", "today", "last_day", "def", "loose", "window",
                  "scanned", "errors", "counts", "strict", "rows", "filters"):
            self.assertIn(k, d)
        # hwangdol 집계는 v58(2026-12-29 17:30) 스캐너부터 추가 — 이미 있으면 키 구조만 확인한다
        if "hwangdol" in d:
            for k in ("amt5_min", "strict", "strict_amt", "breakout", "invalid", "note"):
                self.assertIn(k, d["hwangdol"])
        self.assertEqual(set(d["def"].keys()) & {"d", "60", "5"}, {"d", "60", "5"})
        for tf in ("d", "60", "5"):
            self.assertIn("vx", d["def"][tf])
            self.assertIn("rise", d["def"][tf])
        self.assertEqual(set(d["counts"].keys()), {"d", "60", "5"})
        self.assertEqual(set(d["strict"].keys()), {"d", "60", "5"})
        self.assertIsInstance(d["rows"], list)
        # v58(2026-12-29 17:30) 이전 스캐너가 만른 저장본일 수 있어 — 이미 있는 키만 확인하고,
        # 새 키(amt5_min·golden5)는 아래 새 스캐너 실행 테스트에서 확인한다.
        for k in ("warn_excl", "spac", "jeomsang", "amt1000", "hi52_break", "hi52_near"):
            self.assertIn(k, d["filters"])

    def test_5min_rows_keep_old_fields_and_mixed_codes(self):
        rows5 = [h for h in self.doc["rows"] if h.get("tf") == "5"]
        self.assertTrue(rows5)
        mixed = 0
        for h in rows5:
            for k in ("code", "name", "tf", "bar", "c", "vx", "rise", "amt", "ago", "days",
                      "excl", "warn"):
                self.assertIn(k, h, f"{h.get('code')} 에 {k} 누락")
            self.assertRegex(h["code"], r"^[0-9][0-9A-Z]{5}$")
            if re.search(r"[A-Z]", h["code"]):
                mixed += 1
        self.assertGreater(mixed, 0, "영문 혼합 코드가 5분봉 행에 남아 있어야 한다")

    def test_new_scanner_functions_run_on_saved_20261229_doc(self):
        rows = copy.deepcopy(self.doc["rows"])
        out = sg.attach_filters({"today": self.doc.get("today"), "last_day": self.doc.get("last_day"),
                                 "rows": rows}, make_ctx())
        by5 = [h for h in out["rows"] if h.get("tf") == "5"]
        self.assertTrue(all("hit5" in h and "amt5_b" in h and "amt5_ok" in h for h in by5))
        s = sg.hwangdol_summary(out["rows"])
        self.assertEqual(s["amt5_min"], 9_000_000_000)
        self.assertGreaterEqual(s["strict"], s["strict_amt"])
        self.assertEqual(len(sg.hwangdol_rows(out["rows"])), s["strict_amt"])
        # 기존 필터(filters.golden5 추가) 외에는 이전 키가 그대로 남는다
        self.assertIn("amt5_min", out["filters"])
        self.assertIn("golden5", out["filters"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
