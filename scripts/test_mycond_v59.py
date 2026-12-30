"""K-Market v59 「내 조건으로 좁히기」 — scripts/screen_entry.py 추가 필드 테스트 (오프라인 · 합성 데이터)

실행:  python3 scripts/test_mycond_v59.py
  - bar_complete · pullback_info · orange_info · yellow_info 순수 함수 경계값
  - analyze() 를 합성 일봉·60분봉으로 직접 돌려 새 필드(bar_complete · pullback · orange · yellow · rsi.min_ago ·
    gold_bar.above_3ma)가 기존 키를 해치지 않고 하위 호환으로 붙는지 확인
  - data/entry.json(최신 실데이터)이 기존 스키마를 그대로 유지하는지 확인
"""
import datetime as dt
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import screen_entry as se  # noqa: E402

KST = se.KST


class PureHelpers(unittest.TestCase):
    def test_bar_complete_edges(self):
        self.assertFalse(se.bar_complete("202612301000", dt.datetime(2026, 12, 30, 10, 35, tzinfo=KST)))
        self.assertTrue(se.bar_complete("202612301000", dt.datetime(2026, 12, 30, 11, 0, tzinfo=KST)))
        self.assertTrue(se.bar_complete("202612300900", dt.datetime(2026, 12, 30, 10, 35, tzinfo=KST)))
        # 15시 봉은 15:00~15:30 — 15:30 에 완성
        self.assertFalse(se.bar_complete("202612301500", dt.datetime(2026, 12, 30, 15, 23, 0, tzinfo=KST)))
        self.assertFalse(se.bar_complete("202612301500", dt.datetime(2026, 12, 30, 15, 29, 59, tzinfo=KST)))
        self.assertTrue(se.bar_complete("202612301500", dt.datetime(2026, 12, 30, 15, 30, 0, tzinfo=KST)))
        # 이전 거래일 봉은 완성
        self.assertTrue(se.bar_complete("202612291500", dt.datetime(2026, 12, 30, 9, 5, tzinfo=KST)))

    def test_pullback_info(self):
        # 라온시큐어 2026-12-30 10:35: 현재가 27,050 · 5선 27,260 · 10선 26,680 · 20선 25,476
        p = se.pullback_info(27050, 27260, 26680, 25476, False)
        self.assertTrue(p["between_5_10"])
        self.assertEqual((p["diff5"], p["diff10"], p["diff20"]), (-210, 370, 1574))
        self.assertEqual((p["gap5_pct"], p["gap10_pct"], p["gap20_pct"]), (-0.77, 1.39, 6.18))
        self.assertFalse(p["below_ma20"])
        # 한컴위드 10:35: 현재가 7,060 · 5선 7,278 · 10선 7,076 → 10선 아래라 눌림 아님
        h = se.pullback_info(7060, 7278, 7076, 6635, False)
        self.assertFalse(h["between_5_10"])
        # 위험(20일선 이탈)은 눌림과 별개
        d = se.pullback_info(9200, 9500, 9100, 9400, True)
        self.assertTrue(d["between_5_10"])
        self.assertTrue(d["below_ma20"])

    def test_orange_info(self):
        # 라온시큐어 10:35: 현재 47.7 · 5봉 최저 31.7 → 주땡이(≤14) 아님, 일반 과매도(≤30)도 아님
        o = se.orange_info(47.7, 31.7, 3, True)
        self.assertFalse(o["hit"])
        self.assertFalse(o["provisional"])
        self.assertFalse(o["oversold30"])
        self.assertEqual((o["current"], o["min5"], o["threshold"]), (47.7, 31.7, 14))
        # 14 이하 + 미완성 마지막 봉 → 잠정
        o2 = se.orange_info(12.0, 11.0, 0, False)
        self.assertTrue(o2["hit"])
        self.assertTrue(o2["provisional"])
        self.assertTrue(o2["oversold30"])
        # 14 이하 + 확정 봉 → 충족
        o3 = se.orange_info(12.0, 11.0, 2, True)
        self.assertTrue(o3["hit"])
        self.assertFalse(o3["provisional"])
        # 30 이하는 터치했지만 14 초과 → 주땡이 아님 (일반 과매도와 구분)
        o4 = se.orange_info(25.0, 22.5, 1, True)
        self.assertFalse(o4["hit"])
        self.assertTrue(o4["oversold30"])

    def test_yellow_info(self):
        # 라온시큐어 10:35: 스토 1봉 전 교차 · MACD 없음 → 노란신호 X
        y = se.yellow_info(1, None, "none", True)
        self.assertTrue(y["stoch_cross"])
        self.assertFalse(y["macd_cross"])
        self.assertEqual(y["state"], "fail")
        self.assertFalse(y["provisional"])
        # 같은 봉 동시 교차 · 마지막 봉 미완성 → 잠정
        y2 = se.yellow_info(0, 0, "sync", False)
        self.assertTrue(y2["sync"] and y2["mode"] == "sync")
        self.assertTrue(y2["provisional"])
        self.assertEqual(y2["state"], "provisional")
        # 같은 봉 동시 교차 · 확정 봉 → 충족
        y3 = se.yellow_info(0, 0, "sync", True)
        self.assertEqual(y3["state"], "pass")
        self.assertFalse(y3["provisional"])
        # 1~2봉 차이 순차 교차 — v60부터 확정 충족이 아니다(제외)
        y4 = se.yellow_info(2, 1, "seq", True)
        self.assertTrue(y4["seq"] and y4["state"] == "fail")
        self.assertEqual(y4["mode"], "seq")
        # 같은 봉(과거 1봉 전) 동시 교차 + 마지막 봉 미완성 → 직전 마감봉의 동시 교차 = 확정
        y6 = se.yellow_info(1, 1, "sync", False, end_known=True)
        self.assertTrue(y6["sync"] and y6["mode"] == "sync")
        self.assertEqual(y6["state"], "pass")
        # 같은 봉 동시 교차(이번 봉)인데 마지막 봉이 끝 분까지 안 찼으면 마감 미확인
        y7 = se.yellow_info(0, 0, "sync", True, end_known=False)
        self.assertEqual(y7["state"], "unknown")
        # 확정 봉 기준 지난(2봉 전) 동시 교차는 과거 — 충족 아님
        y8 = se.yellow_info(2, 2, "sync", True)
        self.assertEqual(y8["state"], "fail")
        # 3봉 전 교차는 최근 2봉 밖
        y5 = se.yellow_info(3, None, "none", True)
        self.assertFalse(y5["stoch_cross"])

    def test_params_unchanged(self):
        # 기존 파라미터 그대로 (화면·기존 스캐너와 같은 값)
        self.assertEqual(se.PARAMS["gold_vx"], 3.0)
        self.assertEqual(se.PARAMS["gold_rise"], 2.0)
        self.assertEqual(se.PARAMS["rsi_period"], 14)
        self.assertEqual(se.PARAMS["rsi_oversold"], 30)
        self.assertEqual(se.PARAMS["rsi_strict"], 14)
        self.assertEqual(se.PARAMS["cross_within"], 2)


class AnalyzeCompat(unittest.TestCase):
    """analyze() 를 합성 일봉·60분봉으로 돌려 새 필드·기존 키를 함께 확인한다."""

    def setUp(self):
        self._orig = (se.history, se.minutes_60, se.bars60, se.LIVE_ROWS, se.NOW)

    def tearDown(self):
        se.history, se.minutes_60, se.bars60, se.LIVE_ROWS, se.NOW = self._orig

    def _daily(self):
        # 2026-10-01 ~ 2026-12-30 (65거래일) — 끝 5일은 완만하게 눌린 가격 (현재가가 5일선과 10일선 사이)
        dates = []
        d = dt.date(2026, 10, 1)
        while d <= dt.date(2026, 12, 30):
            if d.weekday() < 5:
                dates.append(d.isoformat())
            d += dt.timedelta(days=1)
        closes = [100.0] * (len(dates) - 5) + [112.0, 111.0, 109.0, 107.0, 106.0]
        return [{"date": t, "close": c, "open": c, "high": c * 1.01, "low": c * 0.99, "volume": 1000} for t, c in zip(dates, closes)]

    def _bars(self, golden_ago_bars=6, last_bar="202612301000"):
        """60분봉 합성 — 최근 valid_bars 안에 황금봉 1개(직전 봉 대비 거래량 10배 · +3%)."""
        bars = []
        # 2026-12-21 ~ 12-29 각 7봉(09~15시) + 마지막 날 1봉(last_bar, 보통 미완성)
        for day in ("20261221", "20261222", "20261223", "20261224", "20261225", "20261228", "20261229"):
            for h in range(9, 16):
                bars.append(f"{day}{h:02d}00")
        keys = bars + [last_bar]
        n = len(keys)
        g = n - 1 - golden_ago_bars   # 황금봉 위치
        out = []
        for i, k in enumerate(keys):
            o = 100.0
            c = 100.0
            v = 100.0
            if i == g:
                c = 103.0
                v = 1000.0     # 직전 봉 100 → 10배
            out.append({"k": k, "o": o, "h": max(o, c), "l": min(o, c), "c": c, "v": v})
        return out

    def _run(self, now, bars=None, daily=None):
        daily = daily or self._daily()
        bars = bars or self._bars()
        se.history = lambda code, days=120: daily
        se.minutes_60 = lambda code: []
        se.bars60 = lambda mins: bars
        se.LIVE_ROWS = {}
        se.NOW = now
        return se.analyze(("테스트종목", "900001"))

    def test_analyze_adds_v59_fields(self):
        r = self._run(dt.datetime(2026, 12, 30, 15, 40, tzinfo=KST))
        self.assertIsNone(r["err"])
        it = r["item"]
        self.assertIsNotNone(it, "analyze 결과 item 없음: " + str(r.get("skip")))
        # 기존 키 유지 (하위 호환)
        for k in ("code", "name", "price", "rise", "status", "pattern", "a_state", "b_state", "cross_mode",
                  "strict_trigger", "gold_bar", "gold_count", "daily_ma", "rsi", "stoch", "macd", "last_bar", "last_close", "reason"):
            self.assertIn(k, it)
        # 새 키
        self.assertIn("bar_complete", it)
        self.assertTrue(it["bar_complete"])
        self.assertIn("above_3ma", it["gold_bar"])
        self.assertIn("min_ago", it["rsi"])
        pb = it["pullback"]
        self.assertEqual((pb["ma5"], pb["ma10"], pb["ma20"]), (it["daily_ma"]["ma5"], it["daily_ma"]["ma10"], it["daily_ma"]["ma20"]))
        self.assertEqual(pb["between_5_10"], pb["ma5"] >= it["price"] >= pb["ma10"])
        o = it["orange"]
        self.assertEqual(o["rsi_period"], 14)
        self.assertEqual(o["threshold"], 14)
        self.assertEqual(o["min5"], it["rsi"]["rsi_min"])
        self.assertEqual(o["current"], it["rsi"]["value"])
        self.assertEqual(o["hit"], it["rsi"]["strict_hit"])
        y = it["yellow"]
        self.assertEqual(y["stoch_cross"], it["stoch"]["recent"])
        self.assertEqual(y["macd_cross"], it["macd"]["recent"])
        self.assertEqual(y["cross_within"], 2)
        self.assertTrue(y["approx"])
        self.assertIn(y["state"], ("pass", "fail", "provisional", "unknown"))

    def test_incomplete_last_bar_not_complete(self):
        # 10:35 기준 — 마지막 10:00 봉은 미완성
        r = self._run(dt.datetime(2026, 12, 30, 10, 35, tzinfo=KST))
        it = r["item"]
        self.assertIsNotNone(it)
        self.assertFalse(it["bar_complete"])
        self.assertEqual(it["orange"]["min_ago"], it["rsi"]["min_ago"])
        # 금어봉은 과거 봉이라 bar_complete 와 무관하게 그대로
        self.assertIn("vx", it["gold_bar"])
        self.assertIn("above_3ma", it["gold_bar"])
        # 15시 봉이 마지막이면 15:23 은 미완성, 15:30 이후 완성
        r2 = self._run(dt.datetime(2026, 12, 30, 15, 23, tzinfo=KST), bars=self._bars(last_bar="202612301500"))
        self.assertFalse(r2["item"]["bar_complete"])
        r3 = self._run(dt.datetime(2026, 12, 30, 15, 35, tzinfo=KST), bars=self._bars(last_bar="202612301500"))
        self.assertTrue(r3["item"]["bar_complete"])

    def test_gold_above_3ma_flag(self):
        it = self._run(dt.datetime(2026, 12, 30, 15, 40, tzinfo=KST))["item"]
        g = it["gold_bar"]
        # 60분봉 황금봉 종가 103 > 일봉 5·10·20선(≈106·100·100 이상)… 3선 위 여부는 pos 와 above_3ma 가 같은 뜻
        self.assertEqual(g["above_3ma"], g["pos"] == "above_all")
        self.assertEqual(g["above_3ma"], g["above_all"] and not g["in_band"])
        self.assertEqual(it["pullback"]["ma5"], it["daily_ma"]["ma5"])


class LiveDataCompat(unittest.TestCase):
    def test_entry_json_keeps_legacy_schema(self):
        p = ROOT / "data" / "entry.json"
        if not p.exists():
            self.skipTest("data/entry.json 없음")
        d = json.loads(p.read_text(encoding="utf-8"))
        self.assertIn("items", d)
        for it in d["items"][:5]:
            for k in ("code", "name", "price", "rise", "status", "pattern", "daily_ma", "rsi", "stoch", "macd", "last_bar"):
                self.assertIn(k, it)
        self.assertIn("gold_vx", d["params"])
        self.assertEqual(d["params"]["gold_vx"], 3.0)


if __name__ == "__main__":
    unittest.main(verbosity=1)
