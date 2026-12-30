"""K-Market v60 「내 검색식과 자동 복기」 — scripts/formula_journal.py 테스트 (오프라인 · 합성 자료)

실행: python3 scripts/test_formula_journal.py
  - 홈 후보 최대 3종목 선정 (10:35 fixture · 위험 제외 · 순서)
  - 포착 프레임 기록(같은 시각 중복 방지 · 시점 불일치 제외) · 최근 60일 보관
  - D+1·D+3·D+5 정산: 지수 거래일 기준(주말·휴장 공백) · 종가 누락(거래량 0 · 날짜 없음) ·
    다른 날짜 가격 대체 금지 · 이후 수집에서 보완 · 실패해도 기존 값 유지
  - 공개 기록(data/formula_review.json)에 개인 검색식 이름·설정이 들어가지 않는 구조
  - screen_entry.py v60: bars60 마지막 1분 시각 · yellow_info 동시 교차 확정/잠정/순차 제외
"""
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import formula_journal as fj  # noqa: E402
import screen_entry as se  # noqa: E402

FIXTURE = json.loads((ROOT / "scripts/fixtures/entry_20261230_1035.json").read_text(encoding="utf-8"))


def item_of(name):
    return next(it for it in FIXTURE["items"] if it["name"] == name)


class CandidateSelect(unittest.TestCase):
    def test_fixture_home_candidates(self):
        # 위험 태그·거래대금 없이: 3선 도달 + 근접(near) 순서 → fixture 안 순서대로 라온시큐어·한컴위드·현대해상
        c = fj.top_candidates(FIXTURE, warnings={}, golden={}, market_all={})
        self.assertEqual([x["code"] for x in c], ["042510", "054920", "001450"])
        # 거래대금이 있으면 큰 순 (app.js topCandidates 와 같은 5번째 키)
        ma = {"fields": ["amount"], "rows": {"042510": [80_565_607_650], "054920": [132_231_890_830], "001450": [6_608_831_250]}}
        c2 = fj.top_candidates(FIXTURE, warnings={}, golden={}, market_all=ma)
        self.assertEqual([x["code"] for x in c2], ["054920", "042510", "001450"])
        # 홈 후보는 최대 3종목
        self.assertEqual(len(fj.top_candidates(FIXTURE, warnings={}, golden={}, market_all={}, limit=2)), 2)

    def test_exclusions(self):
        base = fj.top_candidates(FIXTURE, warnings={}, golden={}, market_all={})
        # 1순위 위험 태그 → 제외 (다음 후보가 올라온다)
        w = {"042510": ["관리종목"]}
        c = fj.top_candidates(FIXTURE, warnings=w, golden={}, market_all={})
        self.assertNotIn("042510", [x["code"] for x in c])
        self.assertEqual(len(c), 3)
        # golden 점상(점상한가) → 제외
        g = {"rows": [{"code": "054920", "tf": "60", "vx": 9.0, "rise": 3.0, "jeomsang": True, "day_amt": 1}]}
        c2 = fj.top_candidates(FIXTURE, warnings={}, golden=g, market_all={})
        self.assertNotIn("054920", [x["code"] for x in c2])
        # 황금봉 수식에 못 미치는 golden 줄의 jeomsang 은 보지 않는다 (app.js goldByCode 와 같음)
        g_low = {"rows": [{"code": "054920", "tf": "60", "vx": 1.0, "rise": 0.5, "jeomsang": True}]}
        self.assertIn("054920", [x["code"] for x in fj.top_candidates(FIXTURE, warnings={}, golden=g_low, market_all={})])

    def test_broken_and_spac_excluded(self):
        fx = json.loads(json.dumps(FIXTURE))
        raon = next(it for it in fx["items"] if it["code"] == "042510")
        raon["a_state"] = "broken"
        raon["a_broken"] = True
        han = next(it for it in fx["items"] if it["code"] == "054920")
        han["name"] = "한컴위드스팩"
        c = fj.top_candidates(fx, warnings={}, golden={}, market_all={})
        codes = [x["code"] for x in c]
        self.assertNotIn("042510", codes, "A 이탈(broken) 제외")
        self.assertNotIn("054920", codes, "스팩 제외")
        # 3선 하단 이탈(below) 제외
        hy = next(it for it in fx["items"] if it["code"] == "001450")
        hy["price"] = 100
        self.assertNotIn("001450", [x["code"] for x in fj.top_candidates(fx, warnings={}, golden={}, market_all={})])


class RecordAndPrune(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "formula_review.json"

    def tearDown(self):
        self.tmp.cleanup()

    def test_record_frame_and_duplicate(self):
        log = fj.record(FIXTURE, warnings={}, golden={}, market_all={}, path=self.path, live={"updated_at": "2026-12-30T10:35+09:00"})
        self.assertEqual(log["version"], 1)
        self.assertEqual(len(log["frames"]), 1)
        fr = log["frames"][0]
        self.assertEqual(fr["at"], "2026-12-30T10:35:30+09:00")
        self.assertEqual([it["code"] for it in fr["items"]], ["042510", "054920", "001450"])
        self.assertEqual(fr["skipped"], 0)
        self.assertEqual(fr["items"][0]["quote_at"], "2026-12-30T10:35+09:00")
        self.assertEqual(fr["items"][0]["price"], 27050)
        self.assertTrue(fr["items"][0]["gold_bar"]["above_all"])
        # 판정 입력값만 남긴다 (이유·목록 같은 큰 필드 없음)
        self.assertNotIn("reason", fr["items"][0])
        self.assertIn("rsi_min", fr["items"][0]["rsi"])
        self.assertIn("cross_ago", fr["items"][0]["stoch"])
        self.assertIn("ma5", fr["items"][0]["daily_ma"])
        # 같은 시각(as_of)은 다시 기록하지 않는다
        log2 = fj.record(FIXTURE, warnings={}, golden={}, market_all={}, path=self.path, live={"updated_at": "2026-12-30T10:35+09:00"})
        self.assertEqual(len(log2["frames"]), 1)

    def test_quote_date_mismatch_skipped(self):
        # 시세(live.json) 기준 시각이 포착일과 다른 날이면 그 후보를 빼고 skipped 로 센다
        log = fj.record(FIXTURE, warnings={}, golden={}, market_all={}, path=self.path, live={"updated_at": "2026-12-29T15:35+09:00"})
        fr = log["frames"][0]
        self.assertEqual(fr["items"], [])
        self.assertEqual(fr["skipped"], 3)

    def test_frames_sorted_and_pruned_60_days(self):
        old = json.loads(json.dumps(FIXTURE))
        old["as_of"] = "2026-10-01T10:00:00+09:00"
        fj.record(old, warnings={}, golden={}, market_all={}, path=self.path)
        # 60일보다 오래된 프레임은 새로 기록할 때 정리된다 (12-30 기준 2026-10-31 이전)
        fj.record(FIXTURE, warnings={}, golden={}, market_all={}, path=self.path)
        log = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual([f["at"][:10] for f in log["frames"]], ["2026-12-30"])
        # 시각 순 정렬 · 거래일·종가도 60일 창 밖은 지운다
        log["frames"].insert(0, {"at": "2026-12-01T10:00:00+09:00", "items": [{"code": "042510"}], "skipped": 0})
        log["sessions"] = ["2026-10-01", "2026-12-29", "2026-12-30"]
        log["closes"] = {"2026-10-02": {"042510": 1}, "2026-12-30": {"042510": 2, "999999": 3}}
        fj.prune(log, "2026-12-30")
        self.assertEqual([f["at"][:10] for f in log["frames"]], ["2026-12-01", "2026-12-30"])
        self.assertEqual(log["sessions"], ["2026-12-29", "2026-12-30"])
        self.assertEqual(log["closes"], {"2026-12-30": {"042510": 2}}, "창 밖 날짜와 현재 프레임에 없는 종목의 종가는 지운다")


def hist_rows(*pairs):
    """(date, close, volume) → 일봉 목록"""
    return [{"date": d, "open": c, "high": c, "low": c, "close": c, "volume": v} for d, c, v in pairs]


SESSIONS = ["2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-04", "2027-01-05", "2027-01-06"]
# 12-25 크리스마스 휴장 · 12-26~27 주말 · 2027-01-01 휴장 · 01-02~03 주말 — 거래일 계산에서 빠진다.


class Settle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "formula_review.json"
        self.log = {"version": 1, "frames": [
            {"at": "2026-12-24T10:00:00+09:00", "items": [{"code": "042510", "price": 27000}, {"code": "054920", "price": 7060}], "skipped": 0},
            {"at": "2026-12-30T10:00:00+09:00", "items": [{"code": "042510", "price": 26500}], "skipped": 0},
        ], "sessions": [], "closes": {}}
        self.path.write_text(json.dumps(self.log), encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_d1_d3_d5_with_trading_day_gaps(self):
        # 12-24(목) 이후 거래일: D+1 = 12-28(월) · D+3 = 12-30(수) · D+5 = 2027-01-04(월)
        hist = {
            "042510": hist_rows(("2026-12-24", 27000, 100), ("2026-12-25", 99999, 100),   # 12-25 는 지수 거래일이 아니다
                                ("2026-12-28", 27270, 100), ("2026-12-29", 26600, 0),     # 거래량 0 → 누락
                                ("2026-12-30", 25920, 100), ("2026-12-31", 26100, 100),
                                ("2027-01-04", 27540, 100), ("2027-01-05", 28000, 100)),
            "054920": hist_rows(("2026-12-28", 7000, 0), ("2026-12-30", 7100, 100)),
        }
        log = fj.settle(hist=hist, sessions=SESSIONS, path=self.path)
        self.assertEqual(log["sessions"], SESSIONS)
        self.assertEqual(log["closes"]["2026-12-28"], {"042510": 27270}, "D+1 — 12-25(휴장)·주말 건너뛰고 12-28 · 054920 은 거래량 0 이라 누락")
        self.assertEqual(log["closes"]["2026-12-30"], {"042510": 25920, "054920": 7100}, "D+3")
        self.assertEqual(log["closes"]["2027-01-04"], {"042510": 27540}, "D+5")
        self.assertNotIn("2026-12-25", log["closes"])
        self.assertNotIn("2026-12-29", log["closes"], "거래량 0 은 다른 날짜 가격으로 대신하지 않고 비워 둔다")
        # 12-30 포착 건: D+1 = 12-31 · D+3 = 01-05 · D+5 = 01-06(일봉 없음 → 비움)
        self.assertEqual(log["closes"]["2026-12-31"], {"042510": 26100})
        self.assertEqual(log["closes"]["2027-01-05"], {"042510": 28000})
        self.assertNotIn("2027-01-06", log["closes"])

    def test_backfill_when_close_arrives_later(self):
        # 12-24 프레임: D+1=12-28 · D+3=12-30. 처음엔 12-28 만 있고 12-30 은 없다
        hist1 = {"042510": hist_rows(("2026-12-28", 27270, 100))}
        log1 = fj.settle(hist=hist1, sessions=SESSIONS[:5], path=self.path)
        self.assertEqual(log1["closes"], {"2026-12-28": {"042510": 27270}})
        self.assertNotIn("2026-12-30", log1["closes"], "그 날짜 종가가 없으면 비워 둔다")
        # 다음 수집에서 12-30 거래량 있는 종가가 들어오면 빈칸이 채워진다
        hist2 = {"042510": hist_rows(("2026-12-28", 27270, 100), ("2026-12-30", 25920, 250))}
        log2 = fj.settle(hist=hist2, sessions=SESSIONS[:5], path=self.path)
        self.assertEqual(log2["closes"]["2026-12-30"], {"042510": 25920})
        self.assertEqual(log2["closes"]["2026-12-28"], {"042510": 27270}, "이미 채운 값은 유지")

    def test_no_erase_when_code_missing_or_failed(self):
        fj.settle(hist={"042510": hist_rows(("2026-12-28", 27270, 100))}, sessions=SESSIONS[:3], path=self.path)
        # 이번 수집에서 042510 일봉을 못 받았어도 기존 종가는 지운다거나 다른 날 것으로 바꾸지 않는다
        log = fj.settle(hist={"054920": hist_rows(("2026-12-28", 7000, 100))}, sessions=SESSIONS[:3], path=self.path)
        self.assertEqual(log["closes"]["2026-12-28"]["042510"], 27270)
        self.assertEqual(log["closes"]["2026-12-28"]["054920"], 7000)
        # hist 자체가 없으면(수집 실패) 그대로
        again = fj.settle(hist=None, sessions=SESSIONS[:3], path=self.path)
        self.assertEqual(again["closes"], log["closes"])

    def test_retention_60_days_on_settle(self):
        old = {"version": 1, "frames": [{"at": "2026-10-01T10:00:00+09:00", "items": [{"code": "042510", "price": 1}], "skipped": 0}],
               "sessions": ["2026-10-01"], "closes": {"2026-10-02": {"042510": 1}}}
        old["frames"] += self.log["frames"]
        old["sessions"] = ["2026-10-01"] + SESSIONS
        old["closes"]["2026-10-02"] = {"042510": 1}
        self.path.write_text(json.dumps(old), encoding="utf-8")
        now = dt.datetime(2026, 12, 31, 16, 0, tzinfo=se.KST)
        log = fj.settle(hist=None, sessions=[], path=self.path, now=now)
        self.assertEqual([f["at"][:10] for f in log["frames"]], ["2026-12-24", "2026-12-30"])
        self.assertNotIn("2026-10-01", log["sessions"])
        self.assertNotIn("2026-10-02", log["closes"])


class PublicLogShape(unittest.TestCase):
    def test_no_personal_formula_names_in_public_log(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "formula_review.json"
            log = fj.record(FIXTURE, warnings={}, golden={}, market_all={}, path=p)
            self.assertEqual(set(log.keys()), {"version", "frames", "sessions", "closes"})
            self.assertEqual(set(log["frames"][0].keys()), {"at", "items", "skipped"})
            allowed_item = {"code", "name", "price", "status", "last_bar", "last_close", "a_broken", "gold_bar", "daily_ma",
                            "pullback", "rsi", "stoch", "macd", "last_minute", "prev_minute", "bar_complete", "quote_at"}
            for it in log["frames"][0]["items"]:
                self.assertTrue(set(it.keys()) <= allowed_item, set(it.keys()) - allowed_item)
            txt = p.read_text(encoding="utf-8")
            self.assertNotIn("km-mycond", txt)
            self.assertNotIn("selectedId", txt)
            # 저장소의 실제 초기 파일도 같은 구조 (version 1 · 빈 frames)
            real = json.loads((ROOT / "data/formula_review.json").read_text(encoding="utf-8"))
            self.assertEqual(real["version"], 1)
            self.assertIsInstance(real["frames"], list)
            self.assertIsInstance(real["sessions"], list)
            self.assertIsInstance(real["closes"], dict)


class ScreenEntryV60(unittest.TestCase):
    def test_bars60_last_minute(self):
        mins = [("202612300900", 100.0, 10), ("202612300929", 101.0, 5), ("202612300959", 102.0, 7),
                ("202612301000", 103.0, 3), ("202612301035", 104.0, 4)]
        bars = se.bars60(mins)
        self.assertEqual([b["k"] for b in bars], ["202612300900", "202612301000"])
        self.assertEqual(bars[0]["t"], "202612300959", "9시 봉의 마지막 1분은 09:59")
        self.assertEqual(bars[1]["t"], "202612301035", "10시 봉은 10:35 까지만 찼다 (미완성)")
        self.assertTrue(se.minute_tail_ok("202612301059"))
        self.assertFalse(se.minute_tail_ok("202612301035"))
        self.assertTrue(se.minute_tail_ok("202612301530"), "15시 봉은 15:30 까지 차야 끝")
        self.assertFalse(se.minute_tail_ok("202612301500"))
        self.assertFalse(se.minute_tail_ok(None))

    def test_yellow_info_v60(self):
        # 장중(미완성) 이번 봉 동시 교차 → 잠정
        y = se.yellow_info(0, 0, "sync", False)
        self.assertEqual(y["state"], "provisional")
        self.assertTrue(y["sync"])
        # 마감된 봉 동시 교차 → 확정
        y2 = se.yellow_info(0, 0, "sync", True, end_known=True)
        self.assertEqual(y2["state"], "pass")
        # 장중 · 직전 마감봉(1봉 전) 동시 교차 → 확정 (end_known 은 prev_minute 로 판단)
        y3 = se.yellow_info(1, 1, "sync", False, end_known=True)
        self.assertEqual(y3["state"], "pass")
        self.assertEqual(y3["mode"], "sync")
        # 봉이 끝 분까지 안 찼으면 마감 미확인
        self.assertEqual(se.yellow_info(0, 0, "sync", True, end_known=False)["state"], "unknown")
        self.assertEqual(se.yellow_info(1, 1, "sync", False, end_known=False)["state"], "unknown")
        # 순차 교차는 제외
        y4 = se.yellow_info(2, 1, "seq", True)
        self.assertEqual((y4["mode"], y4["state"]), ("seq", "fail"))
        # 마감된 봉 기준 지난 동시 교차(2봉 전)는 충족 아님
        self.assertEqual(se.yellow_info(2, 2, "sync", True)["state"], "fail")


class ScreenEntryHook(unittest.TestCase):
    """screen_entry.run_scan 이 entry.json 을 저장할 때 formula_review.json 에 프레임을 남기는지 (네트워크 없이)"""

    def test_run_scan_records_frame(self):
        import update_data as ud
        with tempfile.TemporaryDirectory() as d:
            entry_path = Path(d) / "entry.json"
            formula_path = Path(d) / "formula_review.json"
            orig = (se.ENTRY, se.build_pool, se.analyze, fj.FORMULA)
            try:
                se.ENTRY = entry_path
                fj.FORMULA = formula_path
                se.build_pool = lambda: ([["가짜", "000001"]], {"gold60": 1, "amt": 0, "gold5": 0, "gold60_all": 1})
                fake = {"code": "000001", "name": "가짜", "price": 10000, "rise": 1.5, "status": "watching", "pattern": "A",
                        "a_state": "watching", "b_state": "none", "a_broken": False, "broken": False,
                        "gold_bar": {"date": "2026-12-29", "time": "10:00", "vx": 4.0, "rise": 3.0, "high": 10100, "low": 9900,
                                     "close": 10000, "open": 9700, "pos": "above_all", "band": "3선 위", "above_all": True, "in_band": False},
                        "daily_ma": {"ma5": 10100, "ma10": 9900, "ma20": 9500, "below_ma20": False},
                        "rsi": {"value": 40.0, "rsi_min": 20.0, "min_ago": 2, "period": 14, "strict_hit": False, "strict_threshold": 14, "touch_bars": 5},
                        "stoch": {"cross_ago": 1, "recent": True}, "macd": {"cross_ago": None, "recent": False},
                        "last_bar": "202612301000", "last_close": 10000, "last_minute": "202612301035", "prev_minute": "202612300959"}
                se.analyze = lambda pair: {"code": pair[1], "name": pair[0], "item": fake, "err": None, "skip": None}
                now = dt.datetime(2026, 12, 30, 15, 47, tzinfo=se.KST)
                out = se.run_scan(now=now, save_file=True)
                self.assertTrue(entry_path.exists(), "entry.json 저장")
                self.assertTrue(formula_path.exists(), "formula_review.json 기록")
                log = json.loads(formula_path.read_text(encoding="utf-8"))
                self.assertEqual(len(log["frames"]), 1)
                fr = log["frames"][0]
                self.assertEqual(fr["at"], out["as_of"])
                # live.json(실자료) updated_at 이 12-30 이면 그대로 들어가고, 다른 날이면 시점 불일치로 빠진다
                live_at = str((ud.load(ud.DATA / "live.json", {}) or {}).get("updated_at") or "")
                if live_at[:10] == "2026-12-30":
                    self.assertEqual([it["code"] for it in fr["items"]], ["000001"])
                    self.assertEqual(fr["items"][0]["last_minute"], "202612301035")
                else:
                    self.assertEqual(fr["skipped"], 1)
            finally:
                se.ENTRY, se.build_pool, se.analyze, fj.FORMULA = orig

    def test_update_data_calls_settle(self):
        src = (ROOT / "scripts/update_data.py").read_text(encoding="utf-8")
        self.assertIn("formula_journal.settle(hist=hist, sessions=", src)
        src2 = (ROOT / "scripts/screen_entry.py").read_text(encoding="utf-8")
        self.assertIn("formula_journal.record(out, live=", src2)
        # 새 예약 작업·자동주문을 추가하지 않았다
        wf = (ROOT / ".github/workflows/update-data.yml").read_text(encoding="utf-8")
        self.assertNotIn("formula_journal", wf)
        self.assertNotIn("자동주문", src2.split("formula_journal.record")[0][-200:])


if __name__ == "__main__":
    unittest.main(verbosity=1)
