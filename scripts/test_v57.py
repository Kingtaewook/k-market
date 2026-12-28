"""K-Market v57 단위·정합성 테스트 — 영문 혼합 종목코드 · +12%·500억↑ 비교군 · 장중 포착 이력.

실행: python scripts/test_v57.py

1) 영문 혼합 종목코드(페스카로 0015S0 · 우선주 00680K 등) 허용 / 비정상 코드 차단 — codes · 목록(load_listing) · sources · app.js 정적
2) `자료 부족` vs `조건 미달` 분리 — classify_wide_quote · build_wide_group · _update_candidate_list
3) 장중 포착 이력(first_seen_at) vs 현재 조건 유지(active) — 최초 보존 · 이탈(left_at) · 재진입(last_reentered_at) · polled_at/quote_ts 구분 · 멱등
4) 비교군(+12%·500억↑)이 메인 5·10일선 눌림 후보군을 오염시키지 않는지 — 실제 12/28 저장본 대조
"""
from __future__ import annotations

import copy
import datetime as dt
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import codes as cm  # noqa: E402
import pullback510 as pb  # noqa: E402
import update_data as ud  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
KST = pb.KST


def _at(s):
    d = dt.datetime.fromisoformat(s)
    return d if d.tzinfo else d.replace(tzinfo=KST)


def _q(code, chg, amt, ts, close=10000.0, name=None):
    return {"code": code, "name": name or code, "close": close, "chg": chg, "amt": amt, "quote_ts": ts}


class CodesRegexTest(unittest.TestCase):
    """1) 영문 혼합 종목코드 정규식 — 허용/차단."""

    def test_valid_codes(self):
        for c in ("005930", "000660", "0015S0", "0158S0", "0126Z0", "0009K0", "00680K", "03473K", "37550L"):
            self.assertTrue(cm.is_stock_code(c), c)
            self.assertIsNotNone(cm.CODE_RE.fullmatch(c), c)

    def test_normalize_lowercase_and_spaces(self):
        self.assertEqual(cm.normalize_code(" 0015s0 "), "0015S0")
        self.assertTrue(cm.is_stock_code(" 0015s0 "))

    def test_invalid_codes_blocked(self):
        for bad in ("", None, "12345", "1234567", "0015 S0", "ABCDEF", "0015-0", "0015S!", "0015s",
                    "SPAC", "KOSPI", "0015S0X", "０015S0"):
            self.assertFalse(cm.is_stock_code(bad), repr(bad))

    def test_prepare_code_pads_only_digits(self):
        self.assertEqual(cm.prepare_code(5930), "005930")
        self.assertEqual(cm.prepare_code("5930"), "005930")
        self.assertEqual(cm.prepare_code("0015S0"), "0015S0")
        self.assertEqual(cm.prepare_code("BADK"), "BADK")          # 영문 코드는 zfill 금지 → 차단 유지
        self.assertFalse(cm.is_stock_code(cm.prepare_code("BADK")))

    def test_code_bucket_keeps_numeric_parity(self):
        for n in ("000070", "005930", "100790", "060720"):
            self.assertEqual(cm.code_bucket(n), int(n) % 5, n)
        for a in ("0015S0", "00680K", "03473K"):
            self.assertIn(cm.code_bucket(a), range(5))


class ListingFilterTest(unittest.TestCase):
    """목록 수집(update_data.load_listing) — FDR KRX 목록에서 영문 혼합 코드를 버리지 않는다."""

    class _DF:
        def __init__(self, rows):
            self._rows = rows

        def iterrows(self):
            for r in self._rows:
                yield None, r

    def test_load_listing_keeps_alphanumeric(self):
        krx = [
            {"Code": "005930", "Name": "삼성전자", "Market": "KOSPI", "Close": 70000, "ChagesRatio": 1.0,
             "Amount": 1e11, "Marcap": 4e14},
            {"Code": "0015S0", "Name": "페스카로", "Market": "KOSDAQ", "Close": 13220, "ChagesRatio": 26.39,
             "Amount": 1.12e11, "Marcap": 1.27e11},
            {"Code": "00680K", "Name": "미래에셋증권2우B", "Market": "KOSPI", "Close": 8670, "ChagesRatio": -1.37,
             "Amount": 1.8e9, "Marcap": 1.1e11},
            {"Code": "BADK", "Name": "이상한코드", "Market": "KOSDAQ", "Close": 1, "ChagesRatio": 0,
             "Amount": 0, "Marcap": 0},          # 5자리 → 차단
            {"Code": "ABCDEF", "Name": "전부영문", "Market": "KOSDAQ", "Close": 1, "ChagesRatio": 0,
             "Amount": 0, "Marcap": 0},          # 첫 글자 영문 → 차단
        ]
        # load_listing 은 2,000개 넘을 때만 저장한다 → 합성 숫자 코드로 채운다
        krx += [{"Code": f"{i:06d}", "Name": f"가상{i}", "Market": "KOSDAQ", "Close": 1000, "ChagesRatio": 0,
                 "Amount": 1e8, "Marcap": 1e10} for i in range(2000, 2100)] + \
               [{"Code": f"{i:06d}" + "", "Name": f"가상{i}", "Market": "KOSDAQ", "Close": 1000, "ChagesRatio": 0,
                 "Amount": 1e8, "Marcap": 1e10} for i in range(500000, 501900)]
        desc = [{"Code": "005930", "Sector": "반도체"}, {"Code": "0015S0", "Sector": "자동차부품"}]

        class FakeFDR:
            @staticmethod
            def StockListing(kind):
                return ListingFilterTest._DF(krx if kind == "KRX" else desc)

        fake_mod = types.SimpleNamespace(StockListing=FakeFDR.StockListing)
        old = ud.DATA
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            (tmp / "stocks.json").write_text("[]", encoding="utf-8")
            try:
                ud.DATA = tmp
                with mock.patch.dict(sys.modules, {"FinanceDataReader": fake_mod}):
                    rows, snap = ud.load_listing()
                saved = json.loads((tmp / "stocks.json").read_text(encoding="utf-8"))
            finally:
                ud.DATA = old
        got = {r[1]: r for r in rows}
        self.assertEqual(len(rows), 2003)                   # 합성 2000 + 005930 + 0015S0 + 00680K (BADK·ABCDEF 차단)
        self.assertIn("0015S0", got)
        self.assertEqual(got["0015S0"][0], "페스카로")
        self.assertEqual(got["0015S0"][3], "자동차부품")
        self.assertIn("00680K", got)
        self.assertNotIn("BADK", got)
        self.assertNotIn("ABCDEF", got)
        self.assertIn("0015S0", snap)
        self.assertEqual(len(saved), 2003)

    def test_sources_and_app_have_no_digit_only_code_filter(self):
        src = (ROOT / "scripts" / "sources.py").read_text(encoding="utf-8")
        upd = (ROOT / "scripts" / "update_data.py").read_text(encoding="utf-8")
        app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
        f1 = (ROOT / "supabase" / "functions" / "kis-market" / "index.ts").read_text(encoding="utf-8")
        f2 = (ROOT / "supabase" / "functions" / "kis-quote" / "index.ts").read_text(encoding="utf-8")
        # \d{6} 로 종목코드를 거르던 자리들이 모두 사라졌는지
        self.assertNotIn(r"\d{6}", src)
        self.assertIn("is_stock_code", src)
        self.assertNotIn(".isdigit()", upd.replace("c.isdigit()", ""))  # code_bucket 내부 제외
        self.assertIn("is_stock_code(code)", upd)
        self.assertNotIn(r"/^\d{6}$/", app)
        self.assertIn("STOCK_CODE_RE = /^[0-9][0-9A-Z]{5}$/", app)
        self.assertIn("isStockCode(a1", app)
        self.assertIn("normCode(parts[1]) || trackedCodes()[0]", app)  # 소문자 코드 상세 진입""".replace('"""',''))
        for f in (f1, f2):
            self.assertNotIn(r"\d{6}", f)
            self.assertIn("[0-9][0-9A-Z]{5}", f)


class WideClassifyTest(unittest.TestCase):
    """2) 자료 부족 vs 조건 미달 분리 + 비교군 판정."""

    def test_classify_boundaries(self):
        W = pb.WIDE_AMT_MIN
        self.assertEqual(pb.classify_wide_quote({"chg": 0.12, "amt": W})[0], "match")      # 경계 포함 (+12.00%, 500억)
        self.assertEqual(pb.classify_wide_quote({"chg": 0.1199, "amt": W})[0], "below")    # 등락률 미달
        self.assertEqual(pb.classify_wide_quote({"chg": 0.12, "amt": W - 1})[0], "below")  # 거래대금 미달
        self.assertEqual(pb.classify_wide_quote({"chg": None, "amt": W})[0], "missing_data")
        self.assertEqual(pb.classify_wide_quote({"chg": 0.2, "amt": None})[0], "missing_data")
        self.assertEqual(pb.classify_wide_quote({})[0], "missing_data")
        self.assertNotEqual(pb.classify_wide_quote({"chg": 0.2, "amt": None})[0], "below")

    def _warn(self):
        return {"as_of": "2026-12-28", "updated_at": "2026-12-28T06:40+09:00",
                "w": {"053800": ["투자경고"], "999999": ["관리종목"]}}

    def _prev(self, n=25, base=1000.0):
        return [base + i for i in range(n)]

    def test_missing_ma_is_data_shortage_not_below(self):
        ts = "2026-12-28T15:30:00+09:00"
        quotes = {"111111": {"close": 2000.0, "chg": 0.15, "amt": 6e10, "exchange": "KRX", "quote_ts": ts},
                  "222222": {"close": 1000.0, "chg": 0.05, "amt": 6e10, "exchange": "KRX", "quote_ts": ts},
                  "333333": {"close": 1500.0, "chg": 0.13, "amt": None, "exchange": "KRX", "quote_ts": ts}}
        names = {"111111": "일봉부족", "222222": "조건미달", "333333": "거래대금없음"}
        prev = {"111111": [1000.0] * 5}          # 20개 미만 → MA 계산 불가(자료 부족)
        cmp = pb.build_wide_group(quotes, "2026-12-28", "2026-12-29", prev_by_code=prev, name_of=names,
                                  warnings_doc=self._warn(), jeom_today=set(), now=_at("2026-12-29T01:30"),
                                  quote_meta={"kind": "market_all", "exchange": "KRX", "quote_ts": ts, "rows": 3})
        self.assertEqual(cmp["counts"]["matched"], 1)
        self.assertEqual(cmp["counts"]["below"], 1)                 # 222222 만 조건 미달
        self.assertEqual(cmp["counts"]["missing_quote"], 1)         # 333333 은 자료 부족
        cand = cmp["candidates"][0]
        self.assertEqual(cand["code"], "111111")
        self.assertEqual(cand["data_status"], "missing_data")
        self.assertEqual(cand["status"], "insufficient")
        self.assertEqual(cand["status_label"], "자료 부족")
        self.assertIsNone(cand["B1"])
        # 자료 부족 후보는 D+1 갱신에서도 판정 보류(조건 미달로 바뀌지 않는다)
        pb._update_candidate_list(cmp["candidates"], "2026-12-29", _at("2026-12-29T10:00"), cmp["records"],
                                  lambda code: {"quality": "actual", "bars": [], "source": "t", "fetched_at": None})
        self.assertEqual(cmp["candidates"][0]["status"], "insufficient")
        self.assertEqual(cmp["candidates"][0]["data_status"], "missing_data")

    def test_ok_candidate_has_ma_and_risk(self):
        ts = "2026-12-28T15:30:00+09:00"
        quotes = {"0015S0": {"close": 13220.0, "chg": 0.2639, "amt": 112212320890.0, "exchange": "KRX", "quote_ts": ts},
                  "053800": {"close": 410000.0, "chg": 0.1452, "amt": 490841442500.0, "exchange": "KRX", "quote_ts": ts}}
        prev = {"0015S0": self._prev(25, 10000.0), "053800": self._prev(25, 300000.0)}
        cmp = pb.build_wide_group(quotes, "2026-12-28", "2026-12-29", prev_by_code=prev,
                                  name_of={"0015S0": "페스카로", "053800": "안랩"},
                                  warnings_doc=self._warn(), jeom_today=set(), now=_at("2026-12-29T01:30"),
                                  quote_meta={"kind": "market_all", "exchange": "KRX", "quote_ts": ts, "rows": 2})
        self.assertEqual([c["code"] for c in cmp["candidates"]], ["0015S0"])
        c = cmp["candidates"][0]
        self.assertEqual(c["data_status"], "ok")
        self.assertTrue(c["approx"])
        self.assertEqual(c["label"], "근사")
        self.assertEqual(c["exchange"], "KRX")
        self.assertEqual(c["quote_ts"], ts)
        self.assertGreater(c["B1"], c["B2"])
        self.assertGreater(c["B2"], c["B3"])
        # 위험 지정(투자경고) 종목은 비교군 후보에서 제외 — 메인과 같은 위험 필터
        self.assertEqual([e["code"] for e in cmp["excluded"]], ["053800"])
        self.assertIn("투자경고", cmp["excluded"][0]["detail"])


class RegularQuotesTest(unittest.TestCase):
    """정규장(KRX) 저장값 — live 정규장 우선, NXT 마감 뒤에는 market_all 정규장 일봉 종가."""

    def test_live_regular_preferred(self):
        live = {"date": "2026-12-28", "session": "regular", "updated_at": "2026-12-28T15:47+09:00",
                "source": "한국투자증권",
                "rows": {"0015S0": [13220.0, 0.2639, 112212320890.0], "BAD": [1, 0.5, 9e10],
                         "005930": [70000.0, 0.01, 1e10]}}
        q, meta = pb.regular_quotes("2026-12-28", live, {"as_of": "2026-12-28", "fields": [], "rows": {}})
        self.assertEqual(meta["kind"], "live_regular")
        self.assertEqual(meta["exchange"], "KRX")
        self.assertEqual(meta["quote_ts"], "2026-12-28T15:47+09:00")
        self.assertIn("0015S0", q)
        self.assertNotIn("BAD", q)
        self.assertEqual(q["0015S0"]["source"], "data/live.json · 정규장 시세 (한국투자증권)")

    def test_nxt_live_is_ignored_for_regular(self):
        live = {"date": "2026-12-28", "session": "nxt", "updated_at": "2026-12-28T20:12+09:00",
                "rows": {"229640": [54800.0, 0.2342, 148162508850.0]}}
        ma = {"as_of": "2026-12-28", "fields": ["close", "chg", "amount"],
              "rows": {"0015S0": [13220.0, 0.26386, 112212320890.0]}}
        q, meta = pb.regular_quotes("2026-12-28", live, ma)
        self.assertEqual(meta["kind"], "market_all")
        self.assertEqual(meta["quote_ts"], "2026-12-28T15:30:00+09:00")
        self.assertIn("0015S0", q)
        self.assertNotIn("229640", q)              # NXT 가격을 정규장 조건에 쓰지 않는다
        self.assertEqual(q["0015S0"]["exchange"], "KRX")

    def test_no_matching_day_returns_none(self):
        q, meta = pb.regular_quotes("2026-12-29", {"date": "2026-12-28", "session": "regular", "rows": {"005930": [1, 0, 1]}},
                                    {"as_of": "2026-12-28", "fields": ["close", "chg", "amount"], "rows": {}})
        self.assertEqual(q, {})
        self.assertEqual(meta["kind"], "none")


class CaptureLogTest(unittest.TestCase):
    """3) 장중 포착 이력 vs 현재 조건 유지 — first_seen_at 보존 · 이탈 · 재진입 · polled_at/quote_ts 분리."""

    D = "2026-12-29"

    def test_first_seen_preserved_left_reentered(self):
        entries = []
        t1, p1 = "2026-12-29T09:30:00+09:00", "2026-12-29T09:31:10+09:00"
        pb.merge_capture_log(entries, self.D, p1, [_q("0015S0", 0.131, 6.2e10, t1, 13220.0, "페스카로")],
                             quote_ts_now=t1)
        self.assertEqual(len(entries), 1)
        e = entries[0]
        self.assertEqual(e["id"], "wide_12_500:2026-12-29:0015S0")
        self.assertTrue(e["active"])
        self.assertIsNone(e["left_at"])
        self.assertIsNone(e["last_reentered_at"])
        self.assertEqual(e["first_seen_at"], t1)            # 시세 기준 시각
        self.assertEqual(e["first_polled_at"], p1)          # 조회 시각 (다름)
        self.assertNotEqual(e["first_seen_at"], e["first_polled_at"])
        self.assertEqual(e["exchange"], "KRX")
        self.assertEqual(e["data_status"], "ok")
        self.assertEqual(len(e["events"]), 1)
        self.assertEqual(e["events"][0]["kind"], "entered")

        # 같은 시세 기준 시각으로 다시 조회 → 아무것도 바뀌지 않는다(멱등). 조회 시각만 갱신.
        pb.merge_capture_log(entries, self.D, "2026-12-29T09:32:00+09:00", [_q("0015S0", 0.131, 6.2e10, t1)],
                             quote_ts_now=t1)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["first_seen_at"], t1)
        self.assertEqual(entries[0]["first_polled_at"], p1)
        self.assertEqual(len(entries[0]["events"]), 1)
        self.assertEqual(entries[0]["last_polled_at"], "2026-12-29T09:32:00+09:00")

        # 새 시세 기준 시각인데 조건은 유지 → first_seen_at 그대로, last_quote_ts 만 갱신
        t2, p2 = "2026-12-29T10:15:00+09:00", "2026-12-29T10:16:00+09:00"
        pb.merge_capture_log(entries, self.D, p2, [_q("0015S0", 0.128, 6.9e10, t2)], quote_ts_now=t2)
        self.assertEqual(entries[0]["first_seen_at"], t1)
        self.assertEqual(entries[0]["last_quote_ts"], t2)
        self.assertTrue(entries[0]["active"])
        self.assertEqual(len(entries[0]["events"]), 1)

        # 이탈 — 조회에는 있지만 조건 미달(등락률 9% 로 하락)
        t3, p3 = "2026-12-29T11:05:00+09:00", "2026-12-29T11:06:00+09:00"
        pb.merge_capture_log(entries, self.D, p3, [], quote_ts_now=t3)
        self.assertFalse(entries[0]["active"])
        self.assertEqual(entries[0]["left_at"], t3)
        self.assertEqual(entries[0]["first_seen_at"], t1)
        self.assertEqual(entries[0]["events"][-1]["kind"], "left")
        # 같은 시세 기준 시각으로 한 번 더 → 이탈 시각이 덮어써지지 않는다
        pb.merge_capture_log(entries, self.D, "2026-12-29T11:07:00+09:00", [], quote_ts_now=t3)
        self.assertEqual(entries[0]["left_at"], t3)
        self.assertEqual(sum(1 for x in entries[0]["events"] if x["kind"] == "left"), 1)

        # 재진입 — first_seen_at 은 그대로, last_reentered_at 만 갱신
        t4, p4 = "2026-12-29T12:10:00+09:00", "2026-12-29T12:11:00+09:00"
        pb.merge_capture_log(entries, self.D, p4, [_q("0015S0", 0.125, 7.1e10, t4)], quote_ts_now=t4)
        self.assertTrue(entries[0]["active"])
        self.assertIsNone(entries[0]["left_at"])
        self.assertEqual(entries[0]["last_reentered_at"], t4)
        self.assertEqual(entries[0]["first_seen_at"], t1)
        self.assertEqual(entries[0]["first_polled_at"], p1)
        self.assertEqual(entries[0]["events"][-1]["kind"], "reentered")
        # 재진입 뒤 또 유지돼도 last_reentered_at 은 다시 쓰지 않는다
        t5 = "2026-12-29T13:05:00+09:00"
        pb.merge_capture_log(entries, self.D, "2026-12-29T13:06:00+09:00", [_q("0015S0", 0.13, 7.5e10, t5)],
                             quote_ts_now=t5)
        self.assertEqual(entries[0]["last_reentered_at"], t4)
        self.assertEqual(entries[0]["first_seen_at"], t1)

    def test_missing_data_does_not_mark_left(self):
        entries = []
        t1 = "2026-12-29T09:30:00+09:00"
        pb.merge_capture_log(entries, self.D, "2026-12-29T09:31:00+09:00", [_q("0015S0", 0.13, 6e10, t1)],
                             quote_ts_now=t1)
        t2 = "2026-12-29T10:15:00+09:00"
        # 그 종목이 이번 조회에서 시세/거래대금을 확인하지 못함 → 자료 부족(missing_data), active 유지
        pb.merge_capture_log(entries, self.D, "2026-12-29T10:16:00+09:00", [],
                             missing=[{"code": "0015S0", "quote_ts": t2}], quote_ts_now=t2)
        self.assertTrue(entries[0]["active"])
        self.assertIsNone(entries[0]["left_at"])
        self.assertEqual(entries[0]["data_status"], "missing_data")
        self.assertEqual(entries[0]["events"][-1]["kind"], "missing_data")
        # 다음 조회에 시세가 돌아왔는데 조건 미달이면 그때 이탈 처리
        t3 = "2026-12-29T11:05:00+09:00"
        pb.merge_capture_log(entries, self.D, "2026-12-29T11:06:00+09:00", [], quote_ts_now=t3)
        self.assertFalse(entries[0]["active"])
        self.assertEqual(entries[0]["left_at"], t3)

    def test_other_days_untouched(self):
        entries = []
        pb.merge_capture_log(entries, "2026-12-28", "2026-12-29T01:30:00+09:00",
                             [_q("0015S0", 0.2639, 1.12e11, "2026-12-28T15:30:00+09:00")],
                             quote_ts_now="2026-12-28T15:30:00+09:00")
        pb.merge_capture_log(entries, "2026-12-29", "2026-12-29T09:31:00+09:00", [], quote_ts_now="2026-12-29T09:30:00+09:00")
        self.assertEqual(len(entries), 1)
        self.assertTrue(entries[0]["active"])                 # 다른 날짜 병합에 영향 없음
        self.assertEqual(entries[0]["d_date"], "2026-12-28")

    def test_capture_update_uses_regular_quotes_only(self):
        doc = {"d_date": "2026-12-28"}
        live_nxt = {"date": "2026-12-28", "session": "nxt", "updated_at": "2026-12-28T20:12+09:00",
                    "rows": {"0015S0": [13220.0, 0.2639, 1.12e11]}}
        ma = {"as_of": "2026-12-28", "fields": ["close", "chg", "amount"],
              "rows": {"0015S0": [13220.0, 0.2639, 1.122e11], "005930": [70000.0, 0.01, 1e10]}}
        ok = pb._update_capture(doc, _at("2026-12-29T02:30"), live_doc=live_nxt, market_all_doc=ma,
                                stocks=[["페스카로", "0015S0", "KOSDAQ", "자동차부품"], ["삼성전자", "005930", "KOSPI", "반도체"]])
        self.assertTrue(ok)
        cap = doc["capture_log"]
        self.assertEqual(cap["days"]["2026-12-28"]["quote_ts"], "2026-12-28T15:30:00+09:00")
        self.assertEqual(cap["days"]["2026-12-28"]["polled_at"], "2026-12-29T02:30:00+09:00")
        self.assertEqual([e["code"] for e in cap["entries"]], ["0015S0"])   # 005930 은 조건 미달 → 이력 없음
        e = cap["entries"][0]
        self.assertEqual(e["name"], "페스카로")
        self.assertEqual(e["first_seen_at"], "2026-12-28T15:30:00+09:00")
        self.assertEqual(e["first_polled_at"], "2026-12-29T02:30:00+09:00")


class CompareIsolationTest(unittest.TestCase):
    """4) 비교군이 메인 5·10일선 눌림 후보군(candidates·rejected·near·records)을 건드리지 않는다."""

    def test_build_wide_group_returns_separate_group(self):
        ts = "2026-12-28T15:30:00+09:00"
        quotes = {"060720": {"close": 18730.0, "chg": 0.1576, "amt": 170244189350.0, "exchange": "KRX", "quote_ts": ts},
                  "0015S0": {"close": 13220.0, "chg": 0.2639, "amt": 112212320890.0, "exchange": "KRX", "quote_ts": ts}}
        prev = {"060720": [16000.0 + i * 10 for i in range(25)], "0015S0": [10000.0 + i * 10 for i in range(25)]}
        warnings_doc = {"as_of": "2026-12-28", "updated_at": "2026-12-28T06:40+09:00", "w": {"005930": ["투자경고"]}}
        cmp = pb.build_wide_group(quotes, "2026-12-28", "2026-12-29", prev_by_code=prev, name_of={},
                                  warnings_doc=warnings_doc, jeom_today=set(), now=_at("2026-12-29T01:30"),
                                  quote_meta={"kind": "market_all", "exchange": "KRX", "quote_ts": ts, "rows": 2})
        for key in ("key", "title", "params", "counts", "candidates", "records", "stats", "note"):
            self.assertIn(key, cmp)
        self.assertEqual(cmp["key"], "wide_12_500")
        self.assertEqual(len(cmp["candidates"]), 2)
        # 메인 후보군 dict 형태(예: leaders.json 행)와 이름·의미가 겹치지 않는 별도 그룹
        self.assertNotIn("rejected", cmp)
        self.assertNotIn("near", cmp)
        self.assertIsInstance(cmp["records"], list)
        self.assertEqual(cmp["params"]["chg_min_pct"], 12.0)
        self.assertEqual(cmp["params"]["amt_min"], 50_000_000_000)
        self.assertEqual(cmp["params"]["rr_min"], pb.RR_MIN)
        self.assertEqual(cmp["params"]["fees"], "비용 미반영")

    def test_update_candidate_list_keeps_records_separate(self):
        # 비교군 후보에 D+1 결과를 적용해도 메인 records 리스트는 그대로 비어 있어야 한다
        main_records, cmp_records = [], []
        cand = {"code": "0015S0", "name": "페스카로", "d_date": "2026-12-28", "T": 13220.0, "B1": 12000.0,
                "B2": 11500.0, "B3": 11000.0, "data_status": "ok",
                "risk_recheck": {"ok": True, "excl": []}}
        cmp_cands = [copy.deepcopy(cand)]
        # D+1 첫 완성봉이 10일선 아래에서 마감 → 제외(기록 생성 없음)
        bars_mins = [{"ts": "202612290900", "o": 11900.0, "h": 11950.0, "l": 10900.0, "c": 11000.0, "v": 10.0}]
        fb = {"quality": "actual", "mins": bars_mins, "bars": pb.build_hour_bars(bars_mins, _at("2026-12-29T10:05"), "actual"),
              "source": "t", "fetched_at": _at("2026-12-29T10:05")}
        pb._update_candidate_list(cmp_cands, "2026-12-29", _at("2026-12-29T10:05"), cmp_records, lambda c: fb)
        self.assertEqual(cmp_cands[0]["status"], "excluded")
        self.assertEqual(main_records, [])
        self.assertEqual(cmp_records, [])


class Real1228V57Test(unittest.TestCase):
    """실제 2026-12-28 저장본(data/pullback.json · market_all.json · stocks.json) 대조."""

    @classmethod
    def setUpClass(cls):
        cls.doc = json.loads((DATA / "pullback.json").read_text(encoding="utf-8"))
        cls.ma = json.loads((DATA / "market_all.json").read_text(encoding="utf-8"))
        cls.warn = json.loads((DATA / "warnings.json").read_text(encoding="utf-8"))
        cls.stocks = json.loads((DATA / "stocks.json").read_text(encoding="utf-8"))

    def test_main_group_unchanged(self):
        c = self.doc["counts"]
        self.assertEqual(c["candidates"], 1)
        self.assertEqual(c["rejected"], 1)
        self.assertEqual(c["near"], 28)
        self.assertEqual([x["code"] for x in self.doc["candidates"]], ["100790"])
        self.assertEqual(self.doc["candidates"][0]["T"], 24400.0)
        self.assertEqual(self.doc["records"], [])

    def test_compare_group_real_1228(self):
        cmp = self.doc["compare_group"]
        self.assertEqual(cmp["key"], "wide_12_500")
        self.assertEqual(cmp["d_date"], "2026-12-28")
        self.assertEqual(cmp["d_next"], "2026-12-29")
        self.assertEqual(cmp["exchange"], "KRX")
        self.assertEqual(cmp["quote_ts"], "2026-12-28T15:30:00+09:00")
        cc = cmp["counts"]
        self.assertEqual(cc["matched"], 7)            # +12%·500억↑ 조건 충족 7종목
        self.assertEqual(cc["risk_excluded"], 1)      # 안랩 053800 투자경고
        self.assertEqual(cc["candidates"], 6)         # 위험 필터 통과 6종목
        self.assertEqual(cc["candidates_ok"], 6)
        self.assertEqual(cc["candidates_missing_data"], 0)
        self.assertEqual(cc["universe"], len(self.ma["rows"]))
        self.assertEqual(cc["below"], cc["universe"] - cc["matched"] - cc["missing_quote"])
        codes = [c["code"] for c in cmp["candidates"]]
        self.assertIn("0015S0", codes)                # 페스카로 (v57 영문 혼합 코드 수정)
        self.assertEqual(codes, ["060720", "229640", "0015S0", "032620", "468530", "038290"])  # 거래대금 순
        self.assertEqual([e["code"] for e in cmp["excluded"]], ["053800"])
        for c in cmp["candidates"]:
            self.assertTrue(c["approx"] and c["label"] == "근사")
            self.assertEqual(c["data_status"], "ok")
            self.assertEqual(c["exchange"], "KRX")
            self.assertIn("근사", c["reason"])
            self.assertGreater(c["B1"], 0)           # B1·B2·B3 는 계산되지만 정배열(B1>B2>B3)은 비교군 조건이 아니다
            self.assertGreater(c["B2"], 0)
            self.assertGreater(c["B3"], 0)
        fesk = next(c for c in cmp["candidates"] if c["code"] == "0015S0")
        self.assertEqual(fesk["name"], "페스카로")
        self.assertEqual(fesk["T"], 13220.0)
        self.assertAlmostEqual(fesk["chg"], 26.39, places=2)
        self.assertEqual(fesk["amt"], 112212320890)

    def test_compare_not_mixing_main_candidates(self):
        # 메인 통과 후보(미래에셋벤처투자 100790)는 비교군에 없고, 비교군 후보는 메인 통과 후보에 없다.
        # (KH바텍 060720 처럼 메인의 '탈락' 목록에 있던 종목이 비교군 후보로 따로 들어가는 것은 의도된 별도 그룹이다.)
        main_codes = {x["code"] for x in self.doc["candidates"]}
        cmp_codes = {c["code"] for c in self.doc["compare_group"]["candidates"]}
        self.assertNotIn("100790", cmp_codes)
        self.assertFalse(main_codes & cmp_codes)
        self.assertNotIn("060720", main_codes)
        self.assertIn("060720", cmp_codes)

    def test_capture_log_real_1228(self):
        cap = self.doc["capture_log"]
        self.assertEqual(cap["group"], "wide_12_500")
        self.assertEqual(cap["exchange"], "KRX")
        day = cap["days"]["2026-12-28"]
        self.assertEqual(day["quote_ts"], "2026-12-28T15:30:00+09:00")
        self.assertNotEqual(day["polled_at"], day["quote_ts"])
        entries = [e for e in cap["entries"] if e["d_date"] == "2026-12-28"]
        self.assertEqual(len(entries), 7)             # 조건 충족 7종목(안랩 포함) 포착 이력
        for e in entries:
            for f in ("first_seen_at", "first_polled_at", "last_reentered_at", "left_at", "active",
                      "exchange", "data_status"):
                self.assertIn(f, e)
            self.assertTrue(e["active"])
            self.assertIsNone(e["left_at"])
            self.assertEqual(e["first_seen_at"], "2026-12-28T15:30:00+09:00")
            self.assertEqual(e["data_status"], "ok")
            self.assertEqual(e["exchange"], "KRX")
        self.assertIn("0015S0", {e["code"] for e in entries})

    def test_stocks_listing_has_alphanumeric_codes(self):
        alpha = [r for r in self.stocks if not r[1].isdigit()]
        self.assertGreaterEqual(len(alpha), 109)
        got = {r[1]: r for r in self.stocks}
        self.assertEqual(got["0015S0"][0], "페스카로")
        self.assertEqual(got["0015S0"][2], "KOSDAQ")
        self.assertIn("0015S0", self.ma["rows"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
