"""「5·10일선 눌림 | K-Market 모의」(v56) 단위·정합성 테스트.

실행: python scripts/test_pullback.py
- 가상 정답 사례(지시서 §7) · 경계값 · 누락/혼입 · 실제 12/28 저장본 대조
"""
from __future__ import annotations

import copy
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import pullback510 as pb  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
KST = pb.KST
D1 = "2026-12-29"
D1C = "20261229"


def _at(s):
    return dt.datetime.fromisoformat(s).replace(tzinfo=KST) if dt.datetime.fromisoformat(s).tzinfo is None \
        else dt.datetime.fromisoformat(s)


def hbar(date_c, slot, o, h, l, c, fetched="2026-12-29T16:00", mins=None, quality="actual"):
    """1분봉(기본 1개)으로 60분봉 하나 만들기"""
    if mins is None:
        mins = [{"ts": f"{date_c}{slot:02d}00", "o": o, "h": h, "l": l, "c": c, "v": 1.0}]
    bars = pb.build_hour_bars(mins, _at(fetched), quality)
    return [b for b in bars if b["slot"] == slot and b["date"] == f"{date_c[:4]}-{date_c[4:6]}-{date_c[6:8]}"][0]


def cand(T=10800.0, B1=10200.0, B2=10000.0, B3=9800.0, code="000001", d_date="2026-12-28"):
    return {"code": code, "name": "가상종목", "d_date": d_date, "T": T, "B1": B1, "B2": B2, "B3": B3,
            "amt": 100_000_000_000, "w5_prev": 9000.0, "w5_curr": 9500.0}


def base_bars(fetched="2026-12-29T16:00", **over):
    """정답 사례 P(09:00) · Q(10:00) · R(11:00)"""
    P = over.get("P", (10200, 10250, 10000, 10100))
    Q = over.get("Q", (10100, 10400, 10050, 10300))
    R = over.get("R", (10300, 10350, 10200, 10280))
    out = []
    if P: out.append(hbar(D1C, 9, *P, fetched=fetched))
    if Q: out.append(hbar(D1C, 10, *Q, fetched=fetched))
    if R: out.append(hbar(D1C, 11, *R, fetched=fetched))
    return out


class GoldenExampleTest(unittest.TestCase):
    """지시서 §7 가상 정답: T=10800, B1=10200, B2=10000, B3=9800"""

    def test_golden_example(self):
        res = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "review")            # R 이 지난 뒤 → 과거 복기
        lv = res["levels"]
        self.assertEqual(lv["E"], 10250.0)
        self.assertEqual(lv["S"], 10000.0)
        self.assertEqual(lv["T"], 10800.0)
        self.assertEqual(lv["gain"], 550.0)
        self.assertEqual(lv["loss"], 250.0)
        self.assertAlmostEqual(lv["rr"], 2.2)
        rec = res["record"]
        self.assertIsNotNone(rec)
        self.assertEqual(rec["status"], "보유")
        self.assertEqual(rec["entry"]["price"], 10250.0)
        self.assertEqual(rec["key"], "000001_2026-12-28_202612290900_202612291000_202612291100")
        self.assertEqual(rec["fees"], "비용 미반영")
        self.assertEqual(rec["ohlc_quality"], "actual")
        # P·Q·R 봉 기록
        self.assertEqual(res["phase"]["P"]["h"], 10250.0)
        self.assertEqual(res["phase"]["Q"]["c"], 10300.0)
        self.assertEqual(res["phase"]["R"]["l"], 10200.0)

    def test_waiting_before_any_bar(self):
        res = pb.evaluate_d1(cand(), [], _at("2026-12-29T09:05"), D1)
        self.assertEqual(res["status"], "waiting")
        self.assertEqual(res["status_label"], "대기")
        self.assertEqual(res["status_text"], pb.TXT_WAIT)
        self.assertIsNone(res["levels"])

    def test_confirm_after_q_waiting_r(self):
        res = pb.evaluate_d1(cand(), base_bars(R=None), _at("2026-12-29T11:05"), D1)
        self.assertEqual(res["status"], "confirm")
        self.assertEqual(res["status_label"], "반등 확인")
        self.assertEqual(res["status_text"], "10,250원 위에서 마감했습니다. 다음 한 봉만 봅니다.")
        self.assertIsNone(res["record"])

    def test_p_found_waiting_q_message(self):
        res = pb.evaluate_d1(cand(), base_bars(Q=None, R=None), _at("2026-12-29T10:05"), D1)
        self.assertEqual(res["status"], "waiting")
        self.assertEqual(res["levels"]["E"], 10250.0)
        self.assertIn("10,250원 위", res["status_text"])

    def test_status_texts_fixed(self):
        self.assertEqual(pb.STATUS_LABEL["waiting"], "대기")
        self.assertEqual(pb.STATUS_LABEL["confirm"], "반등 확인")
        self.assertEqual(pb.STATUS_LABEL["excluded"], "제외")
        self.assertEqual(pb.STATUS_LABEL["insufficient"], "자료 부족")
        self.assertEqual(pb.TXT_WAIT, "5일선과 10일선 사이에서 마감한 음봉을 기다립니다.")
        self.assertEqual(pb.TXT_CONFIRM.format(E="10,250"), "10,250원 위에서 마감했습니다. 다음 한 봉만 봅니다.")
        self.assertEqual(pb.TXT_EXCL_B2, "10일선 아래에서 마감해 오늘 관찰을 끝냅니다.")
        self.assertEqual(pb.TXT_INSUFF, "60분봉 고저가(또는 완성 시각)를 확인할 수 없어 기록을 보류합니다.")


class BoundaryTest(unittest.TestCase):
    def test_q_close_equal_e_excluded(self):
        res = pb.evaluate_d1(cand(), base_bars(Q=(10100, 10400, 10050, 10250), R=None), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "excluded")
        self.assertIn("종가", res["detail"])
        self.assertIsNone(res["record"])

    def test_q_low_equal_s_excluded(self):
        res = pb.evaluate_d1(cand(), base_bars(Q=(10100, 10400, 10000, 10300), R=None), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "excluded")

    def test_q_high_equal_t_excluded(self):
        res = pb.evaluate_d1(cand(), base_bars(Q=(10100, 10800, 10050, 10300), R=None), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "excluded")

    def test_q_bearish_excluded(self):
        res = pb.evaluate_d1(cand(), base_bars(Q=(10400, 10450, 10050, 10300), R=None), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "excluded")

    def test_r_low_touch_only_no_fill(self):
        res = pb.evaluate_d1(cand(), base_bars(R=(10300, 10350, 10250, 10280)), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "review")
        rec = res["record"]
        self.assertEqual(rec["status"], "미체결")
        self.assertIsNone(rec["entry"])
        self.assertIn("미체결", rec["exit_reason"])

    def test_r_low_above_e_no_fill(self):
        res = pb.evaluate_d1(cand(), base_bars(R=(10300, 10350, 10260, 10280)), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["record"]["status"], "미체결")

    def test_p_e_equals_s_excluded(self):
        res = pb.evaluate_d1(cand(), base_bars(P=(10100, 10100, 10100, 10050), Q=None, R=None),
                             _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "excluded")
        self.assertIn("고가와 저가가 같아", res["status_text"])

    def test_rr_below_two_excluded(self):
        # T=10700 → 이익폭 450 < 2*250=500 → 손익비 1.8배 → 제외
        res = pb.evaluate_d1(cand(T=10700.0), base_bars(), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "excluded")
        self.assertIn("손익비 2배 미만", res["status_text"])
        self.assertIn("1.80배", res["detail"])

    def test_rr_exactly_two_passes(self):
        # T=10750 → 이익폭 500 = 2*250 → 통과
        res = pb.evaluate_d1(cand(T=10750.0), base_bars(Q=(10100, 10400, 10050, 10300), R=(10300, 10400, 10200, 10300)),
                             _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "review")
        self.assertEqual(res["record"]["status"], "보유")
        self.assertAlmostEqual(res["levels"]["rr"], 2.0)

    def test_close_below_b2_excluded(self):
        res = pb.evaluate_d1(cand(), [hbar(D1C, 9, 10200, 10250, 9800, 9900)], _at("2026-12-29T10:05"), D1)
        self.assertEqual(res["status"], "excluded")
        self.assertEqual(res["status_text"], pb.TXT_EXCL_B2)
        self.assertIn("10일선", res["detail"])

    def test_r_open_below_e_skipped(self):
        res = pb.evaluate_d1(cand(), base_bars(R=(10200, 10250, 10100, 10280)), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["status"], "review")
        self.assertEqual(res["record"]["status"], "미체결")
        self.assertIn("E 아래로 출발", res["record"]["exit_reason"])

    def test_r_open_at_or_above_t_skipped(self):
        res = pb.evaluate_d1(cand(), base_bars(R=(10800, 10850, 10200, 10700)), _at("2026-12-29T16:00"), D1)
        self.assertEqual(res["record"]["status"], "미체결")
        self.assertIn("T 이상으로 출발", res["record"]["exit_reason"])

    def test_entry_bar_loss_s_priority(self):
        # 진입봉에서 S·T 모두 닿음 → S 우선 손실
        res = pb.evaluate_d1(cand(), base_bars(R=(10300, 10850, 9950, 10300)), _at("2026-12-29T16:00"), D1)
        rec = res["record"]
        self.assertEqual(rec["status"], "손실")
        self.assertEqual(rec["exit"]["price"], 10000.0)
        self.assertFalse(rec["entry_bar_target"])

    def test_entry_bar_target_only_when_close_ge_t_and_no_s(self):
        res = pb.evaluate_d1(cand(), base_bars(R=(10300, 10850, 10200, 10800)), _at("2026-12-29T16:00"), D1)
        rec = res["record"]
        self.assertEqual(rec["status"], "목표")
        self.assertTrue(rec["entry_bar_target"])
        self.assertEqual(rec["exit"]["price"], 10800.0)
        self.assertAlmostEqual(rec["pnl_pct"], round((10800 / 10250 - 1) * 100, 2))

    def test_entry_bar_high_t_but_close_below_not_target(self):
        res = pb.evaluate_d1(cand(), base_bars(R=(10300, 10850, 10200, 10700)), _at("2026-12-29T16:00"), D1)
        rec = res["record"]
        self.assertEqual(rec["status"], "보유")     # 고가만으로 목표 인정 안 함
        self.assertFalse(rec["entry_bar_target"])

    def test_after_entry_same_bar_minutes_order(self):
        # 진입 뒤 12:00 봉: 분봉에서 T가 먼저(11:01) 닿고 S는 나중(11:02) → 목표
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        mins = [{"ts": f"{D1C}1201", "o": 10400, "h": 10810, "l": 10400, "c": 10800, "v": 1.0},
                {"ts": f"{D1C}1202", "o": 10800, "h": 10800, "l": 9990, "c": 10000, "v": 1.0}]
        b = hbar(D1C, 12, 0, 0, 0, 0, mins=mins)
        out = pb.evaluate_exit(rec, [b], _at("2026-12-29T16:00"))
        self.assertEqual(out["status"], "목표")
        self.assertEqual(out["exit"]["price"], 10800.0)

    def test_after_entry_same_minute_s_priority(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        mins = [{"ts": f"{D1C}1201", "o": 10400, "h": 10810, "l": 9980, "c": 10000, "v": 1.0}]  # 같은 분에 S·T
        b = hbar(D1C, 12, 0, 0, 0, 0, mins=mins)
        out = pb.evaluate_exit(rec, [b], _at("2026-12-29T16:00"))
        self.assertEqual(out["status"], "손실")
        self.assertEqual(out["exit"]["price"], 10000.0)

    def test_after_entry_no_minutes_s_priority(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        b = hbar(D1C, 12, 10300, 10850, 9950, 10300)
        b["mins"] = []
        out = pb.evaluate_exit(rec, [b], _at("2026-12-29T16:00"))
        self.assertEqual(out["status"], "손실")
        self.assertEqual(out["exit"]["price"], 10000.0)

    def test_gap_down_records_open(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        gap = hbar("20261230", 9, 9900, 10050, 9850, 10000, fetched="2026-12-30T16:00")   # 시가 9,900 < S 10,000
        out = pb.evaluate_exit(rec, [gap], _at("2026-12-30T10:05"))
        self.assertEqual(out["status"], "손실")
        self.assertEqual(out["exit"]["price"], 9900.0)
        self.assertTrue(out["gap"])

    def test_gap_up_target_limited_to_t(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        gap = hbar("20261230", 9, 10900, 11000, 10850, 10950, fetched="2026-12-30T16:00")   # 시가 10,900 > T 10,800
        out = pb.evaluate_exit(rec, [gap], _at("2026-12-30T10:05"))
        self.assertEqual(out["status"], "목표")
        self.assertEqual(out["exit"]["price"], 10800.0)
        self.assertTrue(out["gap"])

    def test_period_end_third_trading_day_close(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        rec2 = copy.deepcopy(rec)
        d2 = hbar("20261230", 9, 10300, 10400, 10200, 10300, fetched="2026-12-30T16:00")
        # 12-31 휴장 · 01-01 휴장 → 세 번째 거래일은 2027-01-04
        d3a = hbar("20270104", 14, 10300, 10400, 10250, 10400, fetched="2027-01-04T16:00")
        d3b = hbar("20270104", 15, 10400, 10500, 10300, 10500, fetched="2027-01-04T16:00")
        out = pb.evaluate_exit(rec, [d2, d3a, d3b], _at("2027-01-04T16:00"))
        self.assertEqual(out["status"], "기간 종료")
        self.assertEqual(out["exit"]["price"], 10500.0)
        self.assertEqual(out["exit"]["date"], "2027-01-04")
        # 세 번째 거래일 장 마감 전에는 아직 보유 (14:30 — 14:00 봉이 아직 미완성)
        d3a_open = hbar("20270104", 14, 10300, 10400, 10250, 10400, fetched="2027-01-04T14:30")
        self.assertFalse(d3a_open["is_complete"])
        out2 = pb.evaluate_exit(rec2, [d2, d3a_open], _at("2027-01-04T14:30"))
        self.assertEqual(out2["status"], "보유")

    def test_short_bar_included_in_exit_monitoring(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        short = hbar(D1C, 15, 10280, 10300, 9950, 10000)
        out = pb.evaluate_exit(rec, [short], _at("2026-12-29T15:47"))
        self.assertEqual(out["status"], "손실")
        self.assertEqual(out["exit"]["price"], 10000.0)

    def test_unresolved_becomes_mikyeol(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        out = pb.evaluate_exit(rec, [], _at("2026-12-30T16:00"))
        self.assertEqual(out["status"], "미결")


class MissingAndLeakTest(unittest.TestCase):
    def test_gap_between_p_and_q_not_bridged(self):
        # P 09:00, 10:00 봉이 없고 Q 성격의 봉이 11:00 → 이어 붙이지 않는다 → 자료 부족
        bars = [hbar(D1C, 9, 10200, 10250, 10000, 10100), hbar(D1C, 11, 10100, 10400, 10050, 10300)]
        res = pb.evaluate_d1(cand(), bars, _at("2026-12-29T12:05"), D1)
        self.assertEqual(res["status"], "insufficient")
        self.assertIn("자료 공백", res["detail"])

    def test_gap_between_q_and_r_not_bridged(self):
        bars = [hbar(D1C, 9, 10200, 10250, 10000, 10100), hbar(D1C, 10, 10100, 10400, 10050, 10300),
                hbar(D1C, 12, 10300, 10350, 10200, 10280)]
        res = pb.evaluate_d1(cand(), bars, _at("2026-12-29T13:05"), D1)
        self.assertEqual(res["status"], "insufficient")

    def test_weekly_fewer_than_six_weeks(self):
        hist = [["2026-11-27", 101], ["2026-12-04", 102], ["2026-12-11", 103],
                ["2026-12-18", 104], ["2026-12-24", 105], ["2026-12-28", 106]]   # 12-28 진행 주는 제외 → 완료 주 5개
        w = pb.weekly_ma_check(hist, "2026-12-28")
        self.assertFalse(w["ok"])
        self.assertEqual(w["weeks"], 5)
        self.assertIn("6개 미만", w["reason"])

    def test_in_progress_week_excluded_real_data(self):
        comp = json.loads((DATA / "companies" / "100790.json").read_text(encoding="utf-8"))
        w = pb.weekly_ma_check(comp["history_w"], "2026-12-28")
        self.assertTrue(w["ok"])
        self.assertEqual(w["curr_date"], "2026-12-24")
        self.assertEqual(w["prev_date"], "2026-12-18")
        self.assertAlmostEqual(w["w5_curr"], 20474.0)
        self.assertAlmostEqual(w["w5_prev"], 18418.0)
        # 진행 주(12-28 종가 24,400)를 넣었다면 21,406 이 나왔을 것 — 그것이 아님을 확인
        self.assertNotAlmostEqual(w["w5_curr"], 21406.0)

    def test_week_complete_when_d_is_last_trading_day(self):
        # D=2026-12-24(목, 다음 거래일 12-28 월) → 그 주(12-24)는 완료 주로 포함
        hist = [["2026-11-13", 10], ["2026-11-20", 11], ["2026-11-27", 12], ["2026-12-04", 13],
                ["2026-12-11", 14], ["2026-12-18", 15], ["2026-12-24", 16]]
        w = pb.weekly_ma_check(hist, "2026-12-24")
        self.assertTrue(w["ok"])
        self.assertEqual(w["curr_date"], "2026-12-24")
        self.assertAlmostEqual(w["w5_curr"], (12 + 13 + 14 + 15 + 16) / 5)

    def test_1422_incomplete_14h_bar_blocked(self):
        # 14:22 에는 14:00 시작 봉(end 15:00)이 미완성 → P 로 쓰면 안 된다
        bars = [hbar(D1C, 9, 10300, 10350, 10250, 10300, fetched="2026-12-29T14:22"),
                hbar(D1C, 14, 10200, 10250, 10000, 10100, fetched="2026-12-29T14:22")]
        b14 = [b for b in bars if b["slot"] == 14][0]
        self.assertFalse(b14["is_complete"])
        self.assertEqual(b14["end_ts"], "2026-12-29T15:00:00+09:00")
        res = pb.evaluate_d1(cand(), bars, _at("2026-12-29T14:22"), D1)
        self.assertEqual(res["status"], "waiting")     # 14:00 봉은 P 로 인정되지 않음
        self.assertIsNone(res["levels"])
        self.assertEqual(res["last_bar_start"], "2026-12-29T09:00:00+09:00")
        # 15:02 에는 완성 → P 인정
        bars2 = [hbar(D1C, 9, 10300, 10350, 10250, 10300, fetched="2026-12-29T15:02"),
                 hbar(D1C, 14, 10200, 10250, 10000, 10100, fetched="2026-12-29T15:02")]
        res2 = pb.evaluate_d1(cand(), bars2, _at("2026-12-29T15:02"), D1)
        self.assertEqual(res2["status"], "waiting")
        self.assertEqual(res2["phase"]["P"]["ts"], "2026-12-29T14:00:00+09:00")
        self.assertEqual(res2["last_bar_start"], "2026-12-29T14:00:00+09:00")

    def test_is_complete_timing_0902(self):
        # is_complete = fetched_at >= end_ts (09:00 봉의 end_ts = 10:00)
        m = [{"ts": f"{D1C}0900", "o": 10200, "h": 10250, "l": 10000, "c": 10100, "v": 1.0}]
        b0959 = pb.build_hour_bars(m, _at("2026-12-29T09:59"), "actual")[0]
        b1000 = pb.build_hour_bars(m, _at("2026-12-29T10:00"), "actual")[0]
        b1002 = pb.build_hour_bars(m, _at("2026-12-29T10:02"), "actual")[0]
        self.assertFalse(b0959["is_complete"])
        self.assertTrue(b1000["is_complete"])
        self.assertTrue(b1002["is_complete"])
        self.assertEqual(b1002["start_ts"], "2026-12-29T09:00:00+09:00")
        self.assertEqual(b1002["end_ts"], "2026-12-29T10:00:00+09:00")

    def test_short_bar_is_not_complete(self):
        m = [{"ts": f"{D1C}1500", "o": 10200, "h": 10250, "l": 10000, "c": 10100, "v": 1.0}]
        b = pb.build_hour_bars(m, _at("2026-12-29T16:00"), "actual")[0]
        self.assertTrue(b["short"])
        self.assertFalse(b["is_complete"])
        self.assertTrue(b["done"])
        self.assertEqual(b["end_ts"], "2026-12-29T15:30:00+09:00")

    def test_approx_excluded_from_stats(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        rec["ohlc_quality"] = "approx"
        rec["in_stats"] = False
        ok = copy.deepcopy(rec)
        ok["key"] = ok["key"] + "_2"
        ok["ohlc_quality"] = "actual"
        ok["in_stats"] = True
        st = pb._stats([rec, ok])
        self.assertEqual(st["records_total"], 2)
        self.assertEqual(st["in_stats"], 1)
        self.assertEqual(st["excluded_from_stats"], 1)

    def test_approx_quality_never_judged(self):
        # 종가 복제(근사)만 있으면 approx → 판정하지 않고 자료 부족
        flat = [{"ts": f"{D1C}09{mm:02d}", "o": 100.0, "h": 100.0, "l": 100.0, "c": 100.0, "v": 1.0} for mm in range(0, 5)]
        self.assertEqual(pb.classify_quality(flat), "approx")
        real = pb.parse_naver_ohlc_json([
            {"localDateTime": "20261229090100", "openPrice": 100, "highPrice": 105, "lowPrice": 99,
             "currentPrice": 104, "accumulatedTradingVolume": 10},
            {"localDateTime": "20261229090200", "openPrice": 104, "highPrice": 106, "lowPrice": 103,
             "currentPrice": 105, "accumulatedTradingVolume": 25},
        ])
        self.assertEqual(pb.classify_quality(real), "actual")
        self.assertEqual(real[1]["v"], 15.0)
        # fchart 1분봉은 시·고·저가 전부 null → 종가 근사로만 파싱
        xml = ('<item data="202612290900|null|null|null|10200|100" />'
               '<item data="202612290901|null|null|null|10250|250" />')
        fch = pb.parse_fchart_minutes(xml)
        self.assertEqual(len(fch), 2)
        self.assertEqual(pb.classify_quality(fch), "approx")

    def test_duplicate_key_prevented(self):
        rec = pb.evaluate_d1(cand(), base_bars(), _at("2026-12-29T16:00"), D1)["record"]
        recs = []
        pb._upsert_record(recs, rec)
        pb._upsert_record(recs, copy.deepcopy(rec))
        self.assertEqual(len(recs), 1)

    def test_duplicate_candidate_apply_keeps_single_record(self):
        c = cand()
        recs = []
        bars = base_bars()
        now = _at("2026-12-29T16:00")
        r1 = pb.evaluate_d1(c, bars, now, D1)
        pb._apply_candidate_result(c, r1, recs, now)
        r2 = pb.evaluate_d1(c, bars, now, D1)
        pb._apply_candidate_result(c, r2, recs, now)
        self.assertEqual(len(recs), 1)
        self.assertEqual(c["record_key"], recs[0]["key"])

    def test_night_price_does_not_overwrite_d_candidate(self):
        # doc 이 이미 D=2026-12-28 로 고정된 뒤, leaders.json 의 종가가 야간 시세(18,340)로 바뀌어도
        # as_of 가 같으면 다시 만들지 않는다 (T=24,400 유지).
        old_cwd = pb.DATA, pb.OUT
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            (tmp / "companies").mkdir()
            leaders = json.loads((DATA / "leaders.json").read_text(encoding="utf-8"))
            for code in ("100790", "060720"):
                (tmp / "companies" / f"{code}.json").write_text(
                    (DATA / "companies" / f"{code}.json").read_text(encoding="utf-8"), encoding="utf-8")
            (tmp / "warnings.json").write_text(json.dumps({"as_of": "2026-12-28", "updated_at": "2026-12-28T06:40+09:00",
                                                            "w": {"005930": ["투자경고"]}}), encoding="utf-8")
            (tmp / "golden.json").write_text(json.dumps({"rows": []}), encoding="utf-8")
            (tmp / "leaders.json").write_text(json.dumps(leaders, ensure_ascii=False), encoding="utf-8")
            try:
                pb.DATA = tmp
                pb.OUT = tmp / "pullback.json"
                prev = {"100790": [19790, 19560, 18870, 21900, 19850, 18290, 18280, 17420, 19530, 18580,
                                   19950, 20300, 22250, 22350, 20850, 20750, 21750, 21600, 23350],
                        "060720": [16450, 17110, 16530, 17370, 16190, 15120, 15690, 16910, 18000, 17470,
                                   17430, 16730, 15430, 16210, 16050, 16600, 16870, 16440, 16180]}
                doc1 = pb.scan(now=_at("2026-12-29T01:30"), fetch_minutes=lambda c, n: {"quality": "actual", "mins": [],
                                                                                      "source": "test", "fetched_at": n},
                               daily_fetcher=lambda c, d: prev[c])
                self.assertEqual(doc1["candidates"][0]["T"], 24400.0)
                # 야간 시세로 leaders 종가를 바꿔치기해도 (as_of 동일) D 고정값은 그대로
                night = copy.deepcopy(leaders)
                for r in night["rows"]:
                    if r["code"] == "100790":
                        r["close"] = 23950.0      # 20:12 야간 시세 흉내
                (tmp / "leaders.json").write_text(json.dumps(night, ensure_ascii=False), encoding="utf-8")
                doc2 = pb.scan(now=_at("2026-12-29T01:50"), fetch_minutes=lambda c, n: {"quality": "actual", "mins": [],
                                                                                      "source": "test", "fetched_at": n},
                               daily_fetcher=lambda c, d: prev[c])
                self.assertEqual(doc2["candidates"][0]["T"], 24400.0)
                self.assertEqual(doc2["candidates"][0]["B3"], 20481.0)
                # 다음 날 장중에 leaders.as_of 가 오늘(12-29)로 바뀌어도 장 마감 전에는 새 D 로 받지 않는다
                self.assertFalse(pb._should_accept_new_d("2026-12-29", _at("2026-12-29T10:00")))
                self.assertTrue(pb._should_accept_new_d("2026-12-29", _at("2026-12-29T15:47")))
            finally:
                pb.DATA, pb.OUT = old_cwd

    def test_due_bypass_cooldown_after_bar_close(self):
        doc_a = {"updated_at": "2026-12-29T10:05:00+09:00", "bar_marker": "2026-12-29T09:00:00+09:00",
                 "d_next": "2026-12-29"}
        # 10:20 — 새 봉 없음 → 쿨다운 (15분)
        due, _ = pb.is_due(_at("2026-12-29T10:20"), doc_a)
        self.assertFalse(due)
        # 11:05 — 10:00 봉 마감(11:00)+2분 지남 · 아직 안 찍힘 → 쿨다운 무시
        due, why = pb.is_due(_at("2026-12-29T11:05"), doc_a)
        self.assertTrue(due)
        self.assertIn("정시+2분", why)
        # 11:01 — 아직 정시+2분 전 → 10:00 봉을 새 봉으로 인정하지 않음 (쿨다운 유지)
        doc_b = {"updated_at": "2026-12-29T10:40:00+09:00", "bar_marker": "2026-12-29T09:00:00+09:00",
                 "d_next": "2026-12-29"}
        due, _ = pb.is_due(_at("2026-12-29T11:01"), doc_b)
        self.assertFalse(due)
        due, why = pb.is_due(_at("2026-12-29T11:02"), doc_b)
        self.assertTrue(due)
        self.assertIn("정시+2분", why)
        self.assertEqual(pb.latest_complete_bar_start(_at("2026-12-29T10:01")), None)
        self.assertEqual(pb.latest_complete_bar_start(_at("2026-12-29T10:02")), "2026-12-29T09:00:00+09:00")
        self.assertEqual(pb.latest_complete_bar_start(_at("2026-12-29T15:02")), "2026-12-29T14:00:00+09:00")

    def test_source_quantity_unit_recorded(self):
        leaders = json.loads((DATA / "leaders.json").read_text(encoding="utf-8"))
        built = pb.build_d_candidates(leaders, {}, {}, _at("2026-12-29T01:30"))
        self.assertEqual(built["d_date"], "2026-12-28")
        self.assertEqual(built["d_next"], "2026-12-29")
        # 자료 없는 종목은 추측하지 않고 탈락(주봉 자료 없음/주봉 6개 미만)
        self.assertEqual(len(built["candidates"]), 0)
        self.assertTrue(all(r["reason"] for r in built["rejected"]))


class Real1228Test(unittest.TestCase):
    """실제 2026-12-28 저장본(data/leaders.json · companies/*.json) 대조"""

    PREV = {
        "100790": [19790, 19560, 18870, 21900, 19850, 18290, 18280, 17420, 19530, 18580,
                   19950, 20300, 22250, 22350, 20850, 20750, 21750, 21600, 23350],
        "060720": [16450, 17110, 16530, 17370, 16190, 15120, 15690, 16910, 18000, 17470,
                   17430, 16730, 15430, 16210, 16050, 16600, 16870, 16440, 16180],
    }

    def _build(self):
        leaders = json.loads((DATA / "leaders.json").read_text(encoding="utf-8"))
        weeks = {}
        for c in ("100790", "060720"):
            weeks[c] = json.loads((DATA / "companies" / f"{c}.json").read_text(encoding="utf-8"))["history_w"]
        return pb.build_d_candidates(leaders, self.PREV, weeks, _at("2026-12-29T01:30"))

    def test_counts(self):
        b = self._build()
        c = b["counts"]
        self.assertEqual(c["buyvent"], 55)
        self.assertEqual(c["break"], 27)
        self.assertEqual(c["near"], 28)
        self.assertEqual(c["near"] + c["break"], c["buyvent"])
        self.assertEqual(b["near"]["count"], 28)
        self.assertEqual(c["break_amt500"], 2)
        self.assertEqual(c["candidates"], 1)
        self.assertEqual(c["rejected"], 1)

    def test_candidate_100790(self):
        b = self._build()
        cand = b["candidates"][0]
        self.assertEqual(cand["code"], "100790")
        self.assertEqual(cand["name"], "미래에셋벤처투자")
        self.assertEqual(cand["T"], 24400.0)
        self.assertAlmostEqual(cand["B1"], 22370.0)
        self.assertAlmostEqual(cand["B2"], 21755.0)
        self.assertAlmostEqual(cand["B3"], 20481.0)
        self.assertAlmostEqual(cand["w5_prev"], 18418.0)
        self.assertAlmostEqual(cand["w5_curr"], 20474.0)
        self.assertEqual(cand["w5_prev_date"], "2026-12-18")
        self.assertEqual(cand["w5_curr_date"], "2026-12-24")
        self.assertEqual(cand["amt"], 87718679100)
        self.assertEqual(cand["source"]["price"]["unit"], "원")
        self.assertEqual(cand["source"]["amount"]["unit"], "원")
        self.assertEqual(cand["source_ts"], "2026-12-28T18:55:28+09:00")

    def test_rejected_060720_kh_baitek(self):
        b = self._build()
        rej = b["rejected"][0]
        self.assertEqual(rej["code"], "060720")
        self.assertEqual(rej["name"], "KH바텍")
        self.assertEqual(rej["reason"], "정배열 미충족")
        self.assertIn("10일선 16,667 < 20일선 16,676", rej["detail"])
        self.assertIn("9원 차이", rej["detail"])
        self.assertEqual(round(rej["B2"]), 16667)
        self.assertEqual(round(rej["B3"]), 16676)
        self.assertAlmostEqual(rej["B1"], 16964.0)
        self.assertAlmostEqual(rej["w5_prev"], 14640.0)
        self.assertAlmostEqual(rej["w5_curr"], 15958.0)
        self.assertEqual(rej["T"], 18730.0)
        self.assertEqual(rej["amt"], 171490277520)
        self.assertFalse(rej["checks"]["daily"])
        self.assertTrue(rej["checks"]["weekly"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
