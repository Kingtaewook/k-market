"""황돌매 2단계(고가 돌파 · 저가 무효) · 5분 확정 수식(2배 초과·+2~10%·90억 초과) 단위 테스트 (v58, 2026-12-29~30)

실행: python scripts/test_hwangdol.py
합성 자료만 쓴다(네트워크·저장소 파일 없음).

- golden() — tf="5" 행의 봉 고가(h)·저가(l) 저장, 이후 봉의 고가 돌파(breakout) / 저가 이탈(invalid) 판정
- breakout_state — 처음 일어난 사건만 · 같은 봉 양방향은 종가 방향 · 나중 일은 무시
- AMT5_MIN = 9_000_000_000 (B > 90억) — amt5_ok · hit5 · hwangdol_rows · hwangdol_summary (경계값 포함)
- excl 제외 · 영문 혼합 코드 0015S0 / 0091L0 / 0012G0 통과 · flat()·attach_filters() 호환
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import codes as cm  # noqa: E402
import screen_golden as sg  # noqa: E402

DAY = "20261229"


def bar(hhmm, o, h, l, c, v):
    return {"k": DAY + hhmm, "o": o, "h": h, "l": l, "c": c, "v": v}


def gold_base():
    """09:00 기준 봉(거래량 100주) — 다음 봉이 황금봉이 되도록."""
    return bar("0900", 1000, 1000, 1000, 1000, 100)


def gold_bar(hhmm="0905", hi=1040, lo=990):
    """황금봉: 전 봉 3.0배(300주) · 시가 대비 +3.0% → vx 3.0 · rise 3.0."""
    return bar(hhmm, 1000, hi, lo, 1030, 300)


def slow(hhmm, o, h, l, c, v=100):
    """황금봉 기준(loose 2배·+1%)에 못 미치는 뒤 봉."""
    return bar(hhmm, o, h, l, c, v)


def make_ctx():
    return {"warn": {}, "warn_as_of": "2026-12-29", "ma": {}, "ma_idx": {}, "ma_as_of": "2026-12-29",
            "live": {}, "spac": set()}


class HighLowTest(unittest.TestCase):
    def test_tf5_row_keeps_bar_high_low(self):
        bars = [gold_base(), gold_bar(hi=1040, lo=990), slow("0910", 1030, 1035, 1020, 1032)]
        g = sg.golden(bars, "5")
        self.assertEqual(g["h"], 1040)
        self.assertEqual(g["l"], 990)
        self.assertEqual(g["c"], 1030)
        self.assertEqual(g["bar"], DAY + "0905")
        self.assertEqual(g["tf"], "5")

    def test_daily_and_60min_rows_also_have_high_low_without_breakout_fields(self):
        bars = [gold_base(), gold_bar()]
        for tf in ("d", "60"):
            g = sg.golden(bars, tf)
            self.assertEqual((g["h"], g["l"]), (1040, 990))
            self.assertNotIn("breakout", g)
            self.assertNotIn("breakout_at", g)

    def test_existing_fields_unchanged(self):
        bars = [gold_base(), gold_bar()]
        g = sg.golden(bars, "5")
        for key in ("bar", "ago", "c", "vx", "rise", "amt", "tf", "n"):
            self.assertIn(key, g)
        self.assertEqual(g["vx"], 3.0)
        self.assertEqual(g["rise"], 3.0)
        self.assertEqual(g["amt"], round((1000 + 1040 + 990 + 1030) / 4 * 300))
        self.assertEqual(g["n"], 1)


class BreakoutTest(unittest.TestCase):
    def test_breakout_when_later_bar_high_above_golden_high(self):
        bars = [gold_base(), gold_bar(hi=1040, lo=990),
                slow("0910", 1030, 1045, 1020, 1042)]          # 고가 1045 > 1040
        g = sg.golden(bars, "5")
        self.assertEqual(g["breakout"], "breakout")
        self.assertEqual(g["breakout_at"], DAY + "0910")
        self.assertEqual(g["breakout_c"], 1042)
        self.assertEqual(g["breakout_amt"], round((1030 + 1045 + 1020 + 1042) / 4 * 100))

    def test_high_equal_to_golden_high_is_not_breakout(self):
        bars = [gold_base(), gold_bar(hi=1040, lo=990),
                slow("0910", 1030, 1040, 1020, 1035)]          # 고가 == h → 아직 돌파 아님
        g = sg.golden(bars, "5")
        self.assertIsNone(g["breakout"])
        self.assertIsNone(g["breakout_at"])

    def test_invalid_when_later_bar_low_breaks_golden_low(self):
        bars = [gold_base(), gold_bar(hi=1040, lo=990),
                slow("0910", 1000, 1010, 989, 1000)]           # 저가 989 < 990
        g = sg.golden(bars, "5")
        self.assertEqual(g["breakout"], "invalid")
        self.assertEqual(g["breakout_at"], DAY + "0910")
        self.assertEqual(g["breakout_c"], 1000)

    def test_invalid_first_wins_over_later_breakout(self):
        bars = [gold_base(), gold_bar(hi=1040, lo=990),
                slow("0910", 1000, 1010, 989, 1000),           # 먼저 저가 이탈
                slow("0915", 1000, 1100, 1000, 1090)]          # 뒤늦게 고가 돌파
        g = sg.golden(bars, "5")
        self.assertEqual(g["breakout"], "invalid")
        self.assertEqual(g["breakout_at"], DAY + "0910")

    def test_breakout_first_wins_over_later_invalid(self):
        bars = [gold_base(), gold_bar(hi=1040, lo=990),
                slow("0910", 1030, 1045, 1020, 1042),          # 먼저 고가 돌파
                slow("0915", 1040, 1040, 900, 910)]            # 그 뒤 저가 이탈
        g = sg.golden(bars, "5")
        self.assertEqual(g["breakout"], "breakout")
        self.assertEqual(g["breakout_at"], DAY + "0910")

    def test_same_bar_both_uses_close_direction(self):
        up = [gold_base(), gold_bar(hi=1040, lo=990),
              slow("0910", 1030, 1050, 985, 1045)]             # 둘 다 · 종가 1045 > 1040 → 돌파
        self.assertEqual(sg.golden(up, "5")["breakout"], "breakout")
        down = [gold_base(), gold_bar(hi=1040, lo=990),
                slow("0910", 1030, 1050, 985, 1020)]           # 둘 다 · 종가 1020 < 1040 → 무효
        self.assertEqual(sg.golden(down, "5")["breakout"], "invalid")

    def test_no_later_bar_means_no_event(self):
        bars = [gold_base(), gold_bar()]
        g = sg.golden(bars, "5")
        self.assertIsNone(g["breakout"])
        self.assertIsNone(g["breakout_at"])
        self.assertIsNone(g["breakout_c"])
        self.assertIsNone(g["breakout_amt"])

    def test_breakout_state_ignores_bars_before_hit_index(self):
        bars = [gold_base(), slow("0905", 1000, 2000, 500, 1000),
                gold_bar("0910", hi=1040, lo=990), slow("0915", 1030, 1045, 1020, 1042)]
        g = sg.golden(bars, "5")
        self.assertEqual(g["bar"], DAY + "0910")
        self.assertEqual(g["breakout"], "breakout")
        self.assertEqual(g["breakout_at"], DAY + "0915")

    def test_uses_latest_golden_bar(self):
        # 앞 0905 황금봉 뒤 0910 에 돌파했어도, 더 나중 황금봉(0920)이 기준이 된다
        bars = [gold_base(), gold_bar("0905", hi=1040, lo=990),
                slow("0910", 1030, 1050, 1020, 1045),
                slow("0915", 1045, 1046, 1040, 1042, 100),
                bar("0920", 1042, 1100, 1035, 1090, 300),      # vx 3.0 · rise 4.6% → 새 황금봉
                slow("0925", 1090, 1095, 1080, 1085)]          # 1095 < 1100 · 1080 ≥ 1035
        g = sg.golden(bars, "5")
        self.assertEqual(g["bar"], DAY + "0920")
        self.assertEqual(g["h"], 1100)
        self.assertIsNone(g["breakout"])


class AmtFloorTest(unittest.TestCase):
    def make_doc(self):
        return {"today": "2026-12-29", "last_day": "2026-12-29", "rows": [
            {"code": "0015S0", "name": "페스카로", "tf": "5", "bar": DAY + "0910", "vx": 3.16, "rise": 4.74,
             "amt": 10_000_000_000, "h": 14360, "l": 13480, "breakout": "breakout",
             "breakout_at": DAY + "0915", "breakout_c": 14270, "breakout_amt": 9_500_000_000},   # 100억 · 돌파 95억
            {"code": "0091L0", "name": "엔키화이트햇", "tf": "5", "bar": DAY + "0900", "vx": 16.98, "rise": 4.12,
             "amt": 68_740_000_000, "h": 113600, "l": 109100, "breakout": "breakout",
             "breakout_at": DAY + "0905", "breakout_c": 117600, "breakout_amt": 40_000_000_000},
            {"code": "0012G0", "name": "다비오", "tf": "5", "bar": DAY + "1005", "vx": 3.39, "rise": 4.41,
             "amt": 95_000_000_000, "h": 16860, "l": 16110, "breakout": "breakout",
             "breakout_at": DAY + "1010", "breakout_c": 16720, "breakout_amt": 9_000_000_000},  # 돌파 봉 정확히 90억 → 초과 아님
            {"code": "273940", "name": "데스틴파워", "tf": "5", "bar": DAY + "1415", "vx": 4.66, "rise": 4.49,
             "amt": 9_000_000_000, "h": 11170, "l": 10620, "breakout": None,
             "breakout_at": None, "breakout_c": None, "breakout_amt": None},                 # 경계값 = 정확히 90억 → 초과 아님
            {"code": "356680", "name": "엑스게이트", "tf": "5", "bar": DAY + "1035", "vx": 10.27, "rise": 3.59,
             "amt": 95_000_000_000, "h": 28850, "l": 27850, "breakout": "invalid",
             "breakout_at": DAY + "1050", "breakout_c": 27850, "breakout_amt": 1_420_000_000},
            {"code": "111111", "name": "미달종목", "tf": "5", "bar": DAY + "1000", "vx": 5.0, "rise": 3.0,
             "amt": 8_999_999_999, "h": 1000, "l": 900, "breakout": None,
             "breakout_at": None, "breakout_c": None, "breakout_amt": None},                 # 90억 미만
            {"code": "222222", "name": "제외종목", "tf": "5", "bar": DAY + "1000", "vx": 5.0, "rise": 3.0,
             "amt": 20_000_000_000, "h": 1000, "l": 900, "breakout": "breakout",
             "breakout_at": DAY + "1005", "breakout_c": 1100, "breakout_amt": 10_000_000_000},
            {"code": "333333", "name": "배수경계", "tf": "5", "bar": DAY + "1000", "vx": 2.0, "rise": 3.0,
             "amt": 20_000_000_000, "h": 1000, "l": 900},   # vx 정확히 2.0 → 2배 초과 아님
            {"code": "333334", "name": "상승경계", "tf": "5", "bar": DAY + "1000", "vx": 2.01, "rise": 2.0,
             "amt": 20_000_000_000, "h": 1000, "l": 900},   # rise 정확히 +2.0% → 초과 아님
            {"code": "333335", "name": "캡경계", "tf": "5", "bar": DAY + "1000", "vx": 2.01, "rise": 10.0,
             "amt": 20_000_000_000, "h": 1000, "l": 900},   # rise 정확히 +10.0% → 이하라 포함
            {"code": "333336", "name": "캡초과", "tf": "5", "bar": DAY + "1000", "vx": 2.01, "rise": 10.01,
             "amt": 20_000_000_000, "h": 1000, "l": 900},   # +10% 초과 → 상단 캡 탈락
            {"code": "444444", "name": "육십분종목", "tf": "60", "bar": DAY + "1000", "vx": 5.0, "rise": 3.0,
             "amt": 20_000_000_000, "h": 1000, "l": 900},
            {"code": "555555", "name": "일봉종목", "tf": "d", "bar": "2026-12-29", "vx": 7.0, "rise": 6.0,
             "amt": 20_000_000_000, "h": 1000, "l": 900},
        ]}

    def setUp(self):
        self.ctx = make_ctx()
        self.ctx["warn"] = {"222222": ["투자경고"]}
        self.doc = sg.attach_filters(self.make_doc(), self.ctx)
        self.by = {h["code"]: h for h in self.doc["rows"]}

    def test_amt5_min_constant_is_9e9(self):
        self.assertEqual(sg.AMT5_MIN, 9_000_000_000)
        self.assertEqual(sg.CAP5, 10.0)
        self.assertEqual(sg.DEF["5"], {"vx": 2.0, "rise": 2.0})

    def test_amt5_ok_flag_only_on_tf5_rows(self):
        self.assertTrue(self.by["0015S0"]["amt5_ok"])          # 100억 > 90억
        self.assertFalse(self.by["273940"]["amt5_ok"])         # 정확히 90억 → 초과 아님
        self.assertFalse(self.by["111111"]["amt5_ok"])         # 90억 미만
        self.assertNotIn("amt5_ok", self.by["444444"])         # 60분봉에는 없음
        self.assertNotIn("amt5_ok", self.by["555555"])         # 일봉에는 없음

    def test_amt5_b_is_b_in_eok_and_hit5_flags_formula(self):
        self.assertEqual(self.by["0015S0"]["amt5_b"], 100.0)   # B = (((L+H+O+C)/4*V)/1e8) = 100억
        self.assertTrue(self.by["0015S0"]["hit5"])
        self.assertFalse(self.by["273940"]["hit5"])            # 90억 정확히 → 초과 아님
        self.assertFalse(self.by["333333"]["hit5"])            # vx 2.0 → 초과 아님
        self.assertFalse(self.by["333334"]["hit5"])            # rise 2.0 → 초과 아님
        self.assertTrue(self.by["333335"]["hit5"])             # rise 10.0 → 이하라 포함
        self.assertFalse(self.by["333336"]["hit5"])            # rise 10.01 → 캡 초과
        self.assertNotIn("amt5_b", self.by["444444"])

    def test_doc_filters_records_amt5_min(self):
        self.assertEqual(self.doc["filters"]["amt5_min"], 9_000_000_000)
        self.assertTrue(self.doc["filters"]["amt5_gt"])
        g5 = self.doc["filters"]["golden5"]
        self.assertEqual((g5["vx_gt"], g5["rise_gt"], g5["cap"], g5["amt_gt"]), (2.0, 2.0, 10.0, 9_000_000_000))
        self.assertIn("amt5_note", self.doc["filters"])

    def test_excl_filled_by_attach_filters(self):
        self.assertEqual(self.by["222222"]["excl"], ["투자경고"])
        self.assertEqual(self.by["0015S0"]["excl"], [])

    def test_hwangdol_rows_applies_strict_and_amt_floor_and_excl(self):
        got = {h["code"] for h in sg.hwangdol_rows(self.doc["rows"])}
        self.assertEqual(got, {"0015S0", "0091L0", "0012G0", "356680", "333335"})

    def test_hwangdol_rows_english_mixed_codes_pass(self):
        got = {h["code"] for h in sg.hwangdol_rows(self.doc["rows"])}
        for code in ("0015S0", "0091L0", "0012G0"):
            self.assertIn(code, got)
            self.assertTrue(cm.is_stock_code(code), code)
            self.assertRegex(code, cm.CODE_PATTERN)

    def test_hwangdol_rows_amt_min_override(self):
        got = {h["code"] for h in sg.hwangdol_rows(self.doc["rows"], amt_min=0)}
        self.assertIn("111111", got)                           # 하한을 끄면 90억 미만도 포함
        self.assertIn("273940", got)                           # 정확히 90억도 포함
        self.assertNotIn("222222", got)                        # excl 제외는 그대로
        self.assertNotIn("333333", got)                        # vx 2.0 미달은 그대로
        self.assertNotIn("333336", got)                        # 캡 초과도 그대로
        self.assertNotIn("444444", got)                        # tf="5" 만

    def test_hwangdol_summary_counts(self):
        s = sg.hwangdol_summary(self.doc["rows"])
        self.assertEqual(s["amt5_min"], 9_000_000_000)
        self.assertTrue(s["amt5_gt"])
        self.assertEqual(s["cap5"], 10.0)
        # strict = excl 제외 · vx>2.0 · 2.0<rise<=10.0 (tf=5): 0015S0·0091L0·0012G0·273940·356680·111111·333335
        self.assertEqual(s["strict"], 7)
        self.assertEqual(s["strict_amt"], 5)                   # 위 중 90억 초과 (273940·111111 탈락)
        self.assertEqual(s["breakout"], 2)                     # 0015S0(95억)·0091L0(400억) / 0012G0 은 돌파 봉 정확히 90억 → 초과 아님
        self.assertEqual(s["invalid"], 1)                      # 356680
        self.assertIn("note", s)

    def test_flat_keeps_hwangdol_fields_and_english_codes(self):
        res = {"code": "0015S0", "name": "페스카로", "last_close": 13000.0,
               "days": ["20261229"], "daysd": ["2026-12-29"], "jeomsang": False,
               "d": None, "h60": None,
               "m5": {"bar": DAY + "0910", "ago": 2, "c": 14140.0, "h": 14360.0, "l": 13480.0,
                      "vx": 3.16, "rise": 4.74, "amt": 10_000_000_000, "tf": "5", "n": 1,
                      "breakout": "breakout", "breakout_at": DAY + "0915", "breakout_c": 14270.0,
                      "breakout_amt": 6_000_000_000}}
        rows = sg.flat(res)
        self.assertEqual(len(rows), 1)
        r = rows[0]
        self.assertEqual(r["code"], "0015S0")
        self.assertEqual((r["h"], r["l"]), (14360.0, 13480.0))
        self.assertEqual(r["breakout"], "breakout")
        self.assertEqual(r["breakout_at"], DAY + "0915")
        self.assertEqual(r["days"], 0)
        self.assertAlmostEqual(r["vs"], round((13000.0 / 14140.0 - 1) * 100, 2))

    def test_merge_restate_keeps_new_fields_on_kept_rows(self):
        out = sg.attach_filters(self.make_doc(), self.ctx)
        for r in out["rows"]:
            r.setdefault("ago", 1)
            r.setdefault("days", 0)
        base = {"rows": [{"code": "999999", "name": "옛줄", "tf": "5", "bar": "202612281510", "vx": 3.0,
                          "rise": 2.0, "amt": 100, "days": 1, "ago": 0}],
                "scanned": 1, "updated_at": "2026-12-28T15:50:00+09:00"}
        merged = sg.merge_fast(out, base, {"0015S0"})           # 0015S0 만 새로 계산된 풀
        sg.attach_filters(merged, self.ctx)
        by = {h["code"]: h for h in merged["rows"]}
        self.assertEqual(by["0015S0"]["h"], 14360)
        self.assertIn("999999", by)                             # 풀 밖 옛 줄 유지
        self.assertEqual(merged["counts"]["5"], len([h for h in merged["rows"] if h["tf"] == "5"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
