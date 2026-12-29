"""죠스바 (60분봉) 확정 수식 · 스캐너 단위 테스트 (v58 · 2026-12-30).

실행: python scripts/test_jawsbar.py
합성 자료만 쓴다(네트워크 없음). 마지막 클래스만 저장된 data/jawsbar.json 을 읽어 스키마를 검증한다.

    A = ValueWhen(1, 전상(), PreDayHigh())   B = ValueWhen(1, 전상(), PreDayLow())
    D = CountSince(전상(), Date != Date(1))
    죠 = If(D < 100, A - (A - B) * 0.236, 0)   · 스 0.382 · 바 0.50 · 매도 10% = 죠 * 1.10

1) find_limit_up — 전상(전일 상한가 >= +29.5%) 경계값 · 가장 최근 · 첫 봉 제외
2) levels — A(상한가 날 고가)·B(저가) → 죠·스·바·매도+10% (정수 반올림)
3) analyze — D = (마지막 거래일 - 상한가 날) < 100 · as_of 아닌 종목 제외 · 거래정지(시·고·저 0) 행 처리
4) status_of — 위 / 죠 근처(±1.5%) / 죠~스 / 스~바 / 바 이탈
5) excl — warnings(WARN_EXCL) + 스팩 · sort/summarize · build(네트워크 없이)
6) 저장된 data/jawsbar.json 스키마·수식 정합성
"""
from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import screen_jawsbar as jb  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
AS_OF = "2026-12-29"


def day(date, o, h, l, c, v=1000):
    return {"date": date, "open": o, "high": h, "low": l, "close": c, "volume": v}


def flat_days(n, last=AS_OF, close=10000.0):
    """상한가 없는 평범한 일봉 n개 (dates are synthetic but ordered)."""
    import datetime as dt
    end = dt.date.fromisoformat(last)
    out = []
    for k in range(n):
        d = (end - dt.timedelta(days=n - 1 - k)).isoformat()
        out.append(day(d, close, close, close, close))
    return out


class FindLimitUpTest(unittest.TestCase):
    def test_detects_limit_up_at_295_percent_boundary(self):
        rows = [day("2026-12-27", 1000, 1000, 1000, 1000),
                day("2026-12-28", 1200, 1295, 1200, 1295)]          # +29.5% 정확히
        i, chg = jb.find_limit_up(rows)
        self.assertEqual(i, 1)
        self.assertAlmostEqual(chg, 29.5, places=2)

    def test_below_295_is_not_limit_up(self):
        rows = [day("2026-12-27", 1000, 1000, 1000, 1000),
                day("2026-12-28", 1200, 1294, 1200, 1294)]          # +29.4%
        self.assertEqual(jb.find_limit_up(rows), (None, None))

    def test_first_row_cannot_be_limit_up(self):
        rows = [day("2026-12-28", 1000, 1300, 1000, 1300)]
        self.assertEqual(jb.find_limit_up(rows), (None, None))

    def test_returns_most_recent_limit_up(self):
        rows = [day("2026-12-20", 1000, 1000, 1000, 1000),
                day("2026-12-21", 1200, 1300, 1150, 1300),          # 상한가 1 (+30%)
                day("2026-12-22", 1300, 1310, 1250, 1280),
                day("2026-12-23", 1280, 1664, 1270, 1664),          # 상한가 2 (+30%)
                day("2026-12-24", 1650, 1700, 1600, 1620)]
        i, chg = jb.find_limit_up(rows)
        self.assertEqual(i, 3)
        self.assertAlmostEqual(chg, 30.0, places=1)

    def test_zero_close_rows_are_ignored(self):
        rows = [day("2026-12-27", 1000, 1000, 1000, 1000),
                day("2026-12-28", 0, 0, 0, 0),
                day("2026-12-29", 1100, 1200, 1050, 1100)]
        self.assertEqual(jb.find_limit_up(rows), (None, None))


class LevelsTest(unittest.TestCase):
    def test_ap_wisung_real_example(self):
        # AP위성(211270) 2026-11-03 상한가 날 고가 10,450 · 저가 7,540 — 실제 저장값과 같은 값
        lv = jb.levels(10450, 7540)
        self.assertEqual(lv, {"jaws": 9763, "s": 9338, "bar": 8995, "target10": 10739})

    def test_rounding_and_formula(self):
        lv = jb.levels(1000, 600)                                  # A-B = 400
        self.assertEqual(lv["jaws"], 906)                          # 1000 - 94.4 = 905.6
        self.assertEqual(lv["s"], 847)                             # 1000 - 152.8 = 847.2
        self.assertEqual(lv["bar"], 800)                           # 1000 - 200
        self.assertEqual(lv["target10"], 997)                      # 906 * 1.1 = 996.6
        for a, b in ((15270, 11790), (35150, 28500), (2285, 2285)):
            lv = jb.levels(a, b)
            self.assertEqual(lv["jaws"], round(a - (a - b) * 0.236))
            self.assertEqual(lv["s"], round(a - (a - b) * 0.382))
            self.assertEqual(lv["bar"], round(a - (a - b) * 0.50))
            self.assertEqual(lv["target10"], round(lv["jaws"] * 1.10))
            self.assertGreaterEqual(lv["jaws"], lv["s"])
            self.assertGreaterEqual(lv["s"], lv["bar"])

    def test_flat_bar_gives_equal_levels(self):
        self.assertEqual(jb.levels(2285, 2285), {"jaws": 2285, "s": 2285, "bar": 2285, "target10": 2514})


class AnalyzeTest(unittest.TestCase):
    def make_rows(self, limit_idx, n=120, hi=1300, lo=1000, close_up=1300, prev_close=1000):
        rows = flat_days(n, close=prev_close)
        # flat_days gives close = prev_close every day; put the limit-up day at limit_idx
        import datetime as dt
        end = dt.date.fromisoformat(AS_OF)
        base = dt.date.fromisoformat(rows[limit_idx]["date"])
        rows[limit_idx] = {"date": base.isoformat(), "open": 1100, "high": hi, "low": lo,
                           "close": close_up, "volume": 500000}
        # after the limit-up day keep prices around close_up
        for k in range(limit_idx + 1, n):
            d0 = dt.date.fromisoformat(rows[k]["date"])
            rows[k] = {"date": d0.isoformat(), "open": close_up, "high": close_up, "low": close_up,
                       "close": close_up, "volume": 1000}
        return rows

    def test_d_counts_trading_days_after_limit_up(self):
        rows = self.make_rows(limit_idx=119, n=120)                # 상한가가 마지막 날 → D=0
        r = jb.analyze("0015S0", "페스카로", rows, cur=1320, as_of=AS_OF)
        self.assertEqual(r["D"], 0)
        rows = self.make_rows(limit_idx=118, n=120)                # 하루 전 상한가 → D=1
        self.assertEqual(jb.analyze("0015S0", "페스카로", rows, cur=1320, as_of=AS_OF)["D"], 1)

    def test_d_under_100_only(self):
        n = 130
        ok = self.make_rows(limit_idx=n - 1 - 99, n=n)             # D=99 → 포함
        r = jb.analyze("0015S0", "페스카로", ok, cur=1320, as_of=AS_OF)
        self.assertIsNotNone(r)
        self.assertEqual(r["D"], 99)
        out = self.make_rows(limit_idx=n - 1 - 100, n=n)           # D=100 → 탈락
        self.assertIsNone(jb.analyze("0015S0", "페스카로", out, cur=1320, as_of=AS_OF))

    def test_a_b_are_limit_up_day_high_low(self):
        rows = self.make_rows(limit_idx=115, n=120, hi=1732, lo=1231, close_up=1732)
        r = jb.analyze("0015S0", "페스카로", rows, cur=1500, as_of=AS_OF)
        self.assertEqual((r["A"], r["B"]), (1732, 1231))
        self.assertEqual(r["up_date"], rows[115]["date"])
        self.assertAlmostEqual(r["up_chg"], 73.2, places=1)
        self.assertEqual(r["jaws"], round(1732 - (1732 - 1231) * 0.236))

    def test_last_row_must_match_as_of(self):
        rows = self.make_rows(limit_idx=118, n=120)
        self.assertIsNone(jb.analyze("0015S0", "페스카로", rows, cur=1320, as_of="2026-12-30"))
        self.assertIsNotNone(jb.analyze("0015S0", "페스카로", rows, cur=1320, as_of=AS_OF))

    def test_suspended_zero_high_low_day_does_not_break_prev_close(self):
        # 12-11 거래정지(시·고·저 0, 종가 1560) → 12-14 상한가(1566~2025, 종가 2025) — +29.8% (1560 대비)
        rows = [day("2026-12-09", 1500, 1500, 1500, 1500),
                day("2026-12-10", 1500, 1560, 1500, 1560),
                day("2026-12-11", 0, 0, 0, 1560, 0),
                day("2026-12-14", 1566, 2025, 1566, 2025)]
        r = jb.analyze("065500", "오리엔트정공", rows, cur=1744, as_of="2026-12-14")
        self.assertIsNotNone(r)
        self.assertEqual(r["up_date"], "2026-12-14")
        self.assertAlmostEqual(r["up_chg"], 29.81, places=1)       # 2025/1560, 1462 아님
        self.assertEqual((r["A"], r["B"]), (2025, 1566))
        self.assertEqual(r["D"], 0)

    def test_english_mixed_code_and_gap_status(self):
        rows = self.make_rows(limit_idx=118, n=120)
        r = jb.analyze("0158J0", "제논", rows, cur=38600, as_of=AS_OF)
        self.assertEqual(r["code"], "0158J0")
        self.assertRegex(r["code"], r"^[0-9][0-9A-Z]{5}$")
        self.assertEqual(r["gap_pct"], round((38600 / r["jaws"] - 1) * 100, 2))
        self.assertIn(r["status"], jb.STATUSES)

    def test_excl_warnings_and_spac(self):
        rows = self.make_rows(limit_idx=118, n=120)
        r = jb.analyze("0015S0", "테스트스팩1호", rows, cur=1320, warn=["투자경고", "투자주의"],
                       as_of=AS_OF)
        self.assertEqual(r["excl"], ["투자경고", "스팩"])           # 투자주의는 제외 아님
        self.assertEqual(r["warn"], ["투자경고", "투자주의"])
        r2 = jb.analyze("0015S0", "페스카로", rows, cur=1320, warn=["관리종목", "거래정지"], as_of=AS_OF)
        self.assertEqual(r2["excl"], ["관리종목", "거래정지"])

    def test_no_limit_up_or_short_rows_return_none(self):
        self.assertIsNone(jb.analyze("0015S0", "x", flat_days(50), cur=10000, as_of=AS_OF))
        self.assertIsNone(jb.analyze("0015S0", "x", [], cur=1, as_of=AS_OF))


class StatusTest(unittest.TestCase):
    LV = {"jaws": 1000, "s": 900, "bar": 800, "target10": 1100}

    def test_bands(self):
        self.assertEqual(jb.status_of(1200, self.LV), "위")
        self.assertEqual(jb.status_of(1010, self.LV), "죠 근처")    # +1.0%
        self.assertEqual(jb.status_of(1015, self.LV), "죠 근처")    # +1.5% 경계 포함
        self.assertEqual(jb.status_of(985, self.LV), "죠 근처")     # -1.5% 경계 포함
        self.assertEqual(jb.status_of(1016, self.LV), "위")
        self.assertEqual(jb.status_of(950, self.LV), "죠~스")
        self.assertEqual(jb.status_of(900, self.LV), "죠~스")       # 스 정확히
        self.assertEqual(jb.status_of(880, self.LV), "스~바")
        self.assertEqual(jb.status_of(800, self.LV), "스~바")       # 바 정확히
        self.assertEqual(jb.status_of(799, self.LV), "바 이탈")
        self.assertIsNone(jb.status_of(None, self.LV))
        self.assertIsNone(jb.status_of(0, self.LV))


class BuildAndSummaryTest(unittest.TestCase):
    def test_build_without_network_sorts_and_summarizes(self):
        import datetime as dt
        end = dt.date.fromisoformat(AS_OF)

        def rows_with_limit(idx, n=120, hi=1732, lo=1231):
            out = flat_days(n, close=1000)
            base = dt.date.fromisoformat(out[idx]["date"])
            out[idx] = {"date": base.isoformat(), "open": 1200, "high": hi, "low": lo, "close": hi, "volume": 9}
            return out

        listing = [["페스카로", "0015S0"], ["엑스게이트", "356680"], ["아무종목", "005930"]]
        daily = {"0015S0": rows_with_limit(115), "356680": rows_with_limit(108, hi=15270, lo=11790),
                 "005930": flat_days(120, close=70000)}
        doc, errs = jb.build(fetch=False, as_of=AS_OF, listing=listing,
                             quotes={"0015S0": 1700, "356680": 14300, "005930": 70000},
                             warn_map={"356680": ["투자경고"]}, spac_codes=set(), daily_by_code=daily)
        self.assertEqual(errs, [])
        self.assertEqual(doc["as_of"], AS_OF)
        self.assertEqual(len(doc["rows"]), 2)                       # 005930 은 상한가 없음
        self.assertEqual(doc["rows"][0]["code"], "0015S0")          # excl 없는 종목 먼저 (D=4)
        self.assertEqual(doc["rows"][0]["D"], 4)
        self.assertEqual(doc["rows"][1]["code"], "356680")
        self.assertEqual(doc["rows"][1]["excl"], ["투자경고"])      # 제외 종목은 뒤로
        self.assertEqual(doc["rows"][1]["D"], 11)
        c = doc["counts"]
        self.assertEqual((c["total_rows"], c["excluded"], c["total"]), (2, 1, 1))
        self.assertEqual(sum(c["statuses"].values()) + c["statuses_none"], c["total"])
        json.dumps(doc, ensure_ascii=False)                         # 저장 가능한 JSON


class CloseHookTest(unittest.TestCase):
    """장 마감 screen_golden.py(close) 가 같은 실행에서 죠스바를 이어 도는지 (워크플로 YAML 수정 없이 자동 갱신)."""

    def test_screen_golden_close_hook_calls_jawsbar(self):
        src = (ROOT / "scripts" / "screen_golden.py").read_text(encoding="utf-8")
        self.assertIn('os.environ.get("G_JAWSBAR", "1")', src)
        self.assertIn("import screen_jawsbar", src)
        self.assertIn("screen_jawsbar.build(fetch=True)", src)
        self.assertIn("screen_jawsbar.save(", src)
        # 끌 수 있는 환경변수와 close·비고속 조건
        self.assertRegex(src, r'if G_FILE and MODE == "close" and not FAST and os\.environ\.get\("G_JAWSBAR"')
        # 실패해도 황금봉 저장을 막지 않도록 try/except 안에 있다
        self.assertRegex(src, r'try:\s+import screen_jawsbar[\s\S]{0,400}except Exception')


class SavedJawsbarFileTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        p = ROOT / "data" / "jawsbar.json"
        if not p.exists():
            raise unittest.SkipTest("data/jawsbar.json 없음")
        cls.doc = json.loads(p.read_text(encoding="utf-8"))

    def test_schema_and_formula_consistency(self):
        d = self.doc
        for k in ("as_of", "updated_at", "title", "params", "counts", "rows"):
            self.assertIn(k, d)
        self.assertEqual(d["params"]["d_max"], 100)
        self.assertEqual(d["params"]["limit_up_pct"], 0.295)
        self.assertEqual(d["params"]["ratios"], {"jaws": 0.236, "s": 0.382, "bar": 0.50})
        self.assertEqual(d["params"]["target_mult"], 1.10)
        rows = d["rows"]
        self.assertTrue(rows)
        for r in rows:
            for k in ("code", "name", "up_date", "up_chg", "A", "B", "D", "jaws", "s", "bar",
                      "target10", "cur", "gap_pct", "status", "excl", "warn"):
                self.assertIn(k, r, f"{r.get('code')} 에 {k} 누락")
            self.assertRegex(r["code"], r"^[0-9][0-9A-Z]{5}$")
            self.assertLess(r["D"], 100)
            a, b = r["A"], r["B"]
            self.assertEqual(r["jaws"], round(a - (a - b) * 0.236), r["code"])
            self.assertEqual(r["s"], round(a - (a - b) * 0.382), r["code"])
            self.assertEqual(r["bar"], round(a - (a - b) * 0.50), r["code"])
            self.assertEqual(r["target10"], round(r["jaws"] * 1.10), r["code"])
            self.assertGreaterEqual(r["up_chg"], 29.5, r["code"])
            self.assertTrue(r["status"] is None or r["status"] in jb.STATUSES, r["code"])
            self.assertIsInstance(r["excl"], list)
        # 정렬: excl 없는 것 먼저, D 오름차순
        flags = [1 if r["excl"] else 0 for r in rows]
        self.assertEqual(flags, sorted(flags))
        kept_d = [r["D"] for r in rows if not r["excl"]]
        self.assertEqual(kept_d, sorted(kept_d))
        # counts 가 실제 rows 와 맞는다
        c = d["counts"]
        kept = [r for r in rows if not r["excl"]]
        self.assertEqual(c["total"], len(kept))
        self.assertEqual(c["excluded"], len(rows) - len(kept))
        self.assertEqual(c["total_rows"], len(rows))
        self.assertEqual(sum(c["statuses"].values()) + c["statuses_none"], len(kept))

    def test_as_of_is_last_trading_day_20261229_and_mixed_codes_present(self):
        self.assertEqual(self.doc["as_of"], AS_OF)
        self.assertTrue(any(re.search(r"[A-Z]", r["code"]) for r in self.doc["rows"]),
                        "영문 혼합 코드 종목이 있어야 한다")


if __name__ == "__main__":
    unittest.main(verbosity=2)
