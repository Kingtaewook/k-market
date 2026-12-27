"""v50 1단계(이탈/도달 판정 · A/B 상태 독립 분리) 단위 테스트 — screen_entry.py 의 judge_cross · judge_states.

실행: python scripts/test_entry_v50.py
합성 값만 쓴다(네트워크·저장소 파일 없음).
"""
from __future__ import annotations

import datetime as dt
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import screen_entry as se  # noqa: E402


def _dates(n=30, end=dt.date(2026, 12, 24)):
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d -= dt.timedelta(days=1)
    return list(reversed(out))


def _scenario(tail):
    """합성 시장 자료 — 일봉 30일 완만한 하락(ma20≈9310) · 60분봉 70개(마지막 10거래일).
    50번째 60분봉이 황금봉(거래량 5배 · +3% · 3선 안), 그 뒤 19봉은 tail 규칙대로 움직인다."""
    dates = _dates(30)
    dcl = [round(12000 - i * (4000 / 29)) for i in range(30)]
    drows = [{"date": d, "close": float(c)} for d, c in zip(dates, dcl)]
    last10 = dates[-10:]
    gi = dates.index(last10[4])
    g5, g10, g20 = (se.sma(dcl, n, gi) for n in (5, 10, 20))
    g_close = round((min(g5, g10, g20) + max(g5, g10, g20)) / 2)
    bars, p = [], 9500
    for i in range(50):
        p += 30 if i % 2 == 0 else -25
        o, c = p - 20, p
        bars.append((last10[i // 7], 9 + i % 7, o, max(o, c) + 15, min(o, c) - 15, c, 1000.0))
    bars.append((last10[50 // 7], 9 + 50 % 7, round(g_close / 1.03), g_close + 10, round(g_close / 1.03) - 10,
                 g_close, 5000.0))
    p = g_close
    for i, mult in enumerate(tail):
        b = 51 + i
        p = round(p * mult)
        bars.append((last10[b // 7], 9 + b % 7, p, p + 5, p - 5, p, 1000.0))
    mins = []
    for day, hour, o, h, l, c, v in bars:
        d8, hh = day.replace("-", ""), f"{hour:02d}"
        mins += [(d8 + hh + "00", o, v * 0.3), (d8 + hh + "20", h, v * 0.2),
                 (d8 + hh + "40", l, v * 0.2), (d8 + hh + "59", c, v * 0.3)]
    return drows, mins


def _analyze(tail, stoch_ago, macd_ago, live_price=9000):
    drows, mins = _scenario(tail)
    with mock.patch.object(se, "history", return_value=drows), \
            mock.patch.object(se, "minutes_60", return_value=mins), \
            mock.patch.object(se, "last_golden_cross", side_effect=[stoch_ago, macd_ago]):
        old_live = se.LIVE_ROWS
        se.LIVE_ROWS = {"TST001": [live_price, -0.03, 1e11]}
        try:
            return se.analyze(("테스트종목", "TST001"))
        finally:
            se.LIVE_ROWS = old_live


class JudgeCrossTest(unittest.TestCase):
    def test_same_bar_both_is_sync(self):
        self.assertEqual(se.judge_cross(0, 0), "sync")

    def test_one_or_two_bar_gap_is_seq(self):
        self.assertEqual(se.judge_cross(2, 0), "seq")      # 491000 리브스메드 (스토 2봉 전 · MACD 이번 봉)
        self.assertEqual(se.judge_cross(0, 2), "seq")
        self.assertEqual(se.judge_cross(1, 2), "seq")

    def test_out_of_window_or_missing_is_none(self):
        self.assertEqual(se.judge_cross(3, 1), "none")
        self.assertEqual(se.judge_cross(0, 3), "none")
        self.assertEqual(se.judge_cross(None, 0), "none")
        self.assertEqual(se.judge_cross(0, None), "none")


class JudgeStatesTest(unittest.TestCase):
    def test_491000_seq_and_strict_false(self):
        """스토캐스틱 2봉 전 · MACD 이번 봉 → 순차 교차, RSI 19.9(>14) → 엄격 조건 탈락."""
        cross = se.judge_cross(2, 0)
        a_state, b_state, strict = se.judge_states(
            is_a=True, below_ma20=True, a_broken=True, rsi_touch=True, rsi_strict_hit=False,
            cross_mode=cross, stoch_recent=True, macd_recent=True)
        self.assertEqual(cross, "seq")
        self.assertEqual(a_state, "broken")       # A 이탈 유지
        self.assertEqual(b_state, "trigger")      # B 과매도 반등 관찰은 독립적으로 유지
        self.assertFalse(strict)

    def test_a_broken_not_overwritten_by_b(self):
        """A 이탈 + B 과매도 반등이 동시에 발생해도 B 가 A 의 broken 기록을 지우지 않는다."""
        a_state, b_state, _ = se.judge_states(
            is_a=True, below_ma20=True, a_broken=True, rsi_touch=True, rsi_strict_hit=True,
            cross_mode="sync", stoch_recent=True, macd_recent=True)
        self.assertEqual(a_state, "broken")
        self.assertEqual(b_state, "trigger")

    def test_sync_with_rsi_strict_hit_is_strict_trigger(self):
        """스토캐스틱·MACD 같은 봉(0/0) + RSI 최저 13.5(≤14) → 동시 교차 + 엄격 충족."""
        cross = se.judge_cross(0, 0)
        a_state, b_state, strict = se.judge_states(
            is_a=True, below_ma20=False, a_broken=False, rsi_touch=True, rsi_strict_hit=True,
            cross_mode=cross, stoch_recent=True, macd_recent=True)
        self.assertEqual(cross, "sync")
        self.assertEqual(a_state, "trigger")
        self.assertEqual(b_state, "none")
        self.assertTrue(strict)

    def test_sync_without_rsi_strict_hit_is_not_strict(self):
        a_state, _, strict = se.judge_states(
            is_a=True, below_ma20=False, a_broken=False, rsi_touch=True, rsi_strict_hit=False,
            cross_mode="sync", stoch_recent=True, macd_recent=True)
        self.assertEqual(a_state, "trigger")
        self.assertFalse(strict)

    def test_seq_with_rsi_strict_hit_is_not_strict(self):
        """RSI 14 이하라도 1~2봉 차이(순차 교차)면 엄격 충족이 아니다."""
        _, _, strict = se.judge_states(
            is_a=True, below_ma20=False, a_broken=False, rsi_touch=True, rsi_strict_hit=True,
            cross_mode="seq", stoch_recent=True, macd_recent=True)
        self.assertFalse(strict)

    def test_a_without_below_ma20_has_no_b(self):
        a_state, b_state, _ = se.judge_states(
            is_a=True, below_ma20=False, a_broken=False, rsi_touch=False, rsi_strict_hit=False,
            cross_mode="none", stoch_recent=False, macd_recent=False)
        self.assertEqual(a_state, "watching")
        self.assertEqual(b_state, "none")

    def test_b_only_states(self):
        # 20일선 아래 · 과매도 터치만 → near, 교차 없음
        a_state, b_state, _ = se.judge_states(
            is_a=False, below_ma20=True, a_broken=False, rsi_touch=True, rsi_strict_hit=False,
            cross_mode="none", stoch_recent=False, macd_recent=False)
        self.assertEqual(a_state, "none")
        self.assertEqual(b_state, "near")
        # 20일선 아래 · 과매도 전 → watching
        _, b_wait, _ = se.judge_states(
            is_a=False, below_ma20=True, a_broken=False, rsi_touch=False, rsi_strict_hit=False,
            cross_mode="none", stoch_recent=False, macd_recent=False)
        self.assertEqual(b_wait, "watching")

    def test_a_near_when_only_cross_or_only_touch(self):
        a_state, _, _ = se.judge_states(
            is_a=True, below_ma20=False, a_broken=False, rsi_touch=False, rsi_strict_hit=False,
            cross_mode="none", stoch_recent=True, macd_recent=False)
        self.assertEqual(a_state, "near")


class AnalyzeSchemaTest(unittest.TestCase):
    """analyze() 전체 흐름 — 합성 60분봉으로 v50 필드가 실제로 채워지는지 확인."""

    def test_broken_a_kept_with_b_observe_and_seq(self):
        # 황금봉 뒤 19봉: 3봉마다 +0.4%, 나머지 -1% (RSI 최저 ≈18.5 → 과매도 터치, 14 초과)
        tail = [1.004 if i % 3 == 0 else 0.99 for i in range(19)]
        res = _analyze(tail, stoch_ago=2, macd_ago=0)
        self.assertIsNone(res["err"])
        self.assertIsNotNone(res["item"])
        it = res["item"]
        self.assertEqual(it["pattern"], "AB")
        self.assertEqual(it["a_state"], "broken")
        self.assertTrue(it["a_broken"])
        self.assertEqual(it["b_state"], "trigger")
        self.assertEqual(it["pattern_states"], {"A": "broken", "B": "trigger"})
        self.assertEqual(it["cross_mode"], "seq")
        self.assertFalse(it["strict_trigger"])
        self.assertEqual(it["status"], "broken")        # 하위 호환 status 도 broken 유지
        self.assertTrue(it["broken"])
        self.assertEqual(it["rsi"]["period"], 14)
        self.assertEqual(it["rsi"]["strict_threshold"], 14)
        self.assertEqual(it["rsi"]["touch_bars"], 5)
        self.assertTrue(it["rsi"]["touch"])
        self.assertFalse(it["rsi"]["strict_hit"])
        self.assertIn("순차 교차", it["reason"])
        self.assertIn("A 추세 눌림 후보 제외", it["reason"])
        self.assertIn("B 과매도 반등 관찰", it["reason"])

    def test_sync_with_rsi_strict_is_strict_trigger(self):
        # 14봉 횡보 뒤 4봉 -6% · 마지막 봉 +30% 반등 → RSI 최저 ≈5.3(≤14) · 마지막 60분 종가 > 20일선
        tail = [1.002 if i % 2 == 0 else 1.0 for i in range(14)] + [0.94, 0.94, 0.94, 0.94, 1.30]
        res = _analyze(tail, stoch_ago=0, macd_ago=0)
        self.assertIsNone(res["err"])
        it = res["item"]
        self.assertIsNotNone(it)
        self.assertEqual(it["pattern"], "AB")
        self.assertTrue(it["rsi"]["strict_hit"])        # RSI 최저 ≤ 14
        self.assertEqual(it["cross_mode"], "sync")     # 같은 60분 확정봉 동시 교차
        self.assertTrue(it["strict_trigger"])
        self.assertEqual(it["a_state"], "trigger")
        self.assertFalse(it["a_broken"])
        self.assertEqual(it["status"], "trigger")
        self.assertIn("엄격 충족", it["reason"])


class CountsTest(unittest.TestCase):
    def test_counts_include_v50_summary_keys(self):
        items = [
            {"pattern": "AB", "status": "broken", "a_state": "broken", "b_state": "trigger",
             "daily_ma": {"below_ma20": True}, "strict_trigger": False, "cross_mode": "seq"},
            {"pattern": "A", "status": "trigger", "a_state": "trigger", "b_state": "none",
             "daily_ma": {"below_ma20": False}, "strict_trigger": True, "cross_mode": "sync"},
            {"pattern": "B", "status": "near", "a_state": "none", "b_state": "near",
             "daily_ma": {"below_ma20": True}, "strict_trigger": False, "cross_mode": "none"},
        ]
        c = se.count_all(items)
        self.assertEqual(c["total"], 2)
        self.assertEqual(c["broken"], 1)
        self.assertEqual(c["A_broken"], 1)
        self.assertEqual(c["B_only"], 1)
        self.assertEqual(c["B_observe"], 2)
        self.assertEqual(c["below_ma20"], 2)
        self.assertEqual(c["strict_trigger"], 1)
        self.assertEqual(c["cross_mode"], {"sync": 1, "seq": 1, "none": 1})


class ParamsTest(unittest.TestCase):
    def test_rsi_period_and_strict_threshold_are_separate(self):
        self.assertEqual(se.PARAMS["rsi_period"], 14)
        self.assertEqual(se.PARAMS["rsi_strict"], 14)
        self.assertEqual(se.PARAMS["rsi_touch_bars"], 5)
        self.assertEqual(se.PARAMS["cross_within"], 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
