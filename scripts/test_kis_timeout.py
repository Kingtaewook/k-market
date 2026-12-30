"""K-Market v61 (2026-12-31) KIS 타임아웃 복구 테스트 — 오프라인 · 가짜 응답

배경: 2026-12-30 GitHub Actions 에서 openapi.koreainvestment.com:9443 연결이 ConnectTimeout(20초)에
걸리자 live_update 가 97묶음을 33분간 기다리다 0종목으로 실패하고, update_data 는 종목마다
KIS 뉴스를 20초씩 기다렸다. 이 테스트는 다음을 확인한다.
  - 연결 타임아웃 짧게(4초)·1회 재시도 후 회로 차단 · 차단 뒤 호출은 즉시 건너뜀
  - live_update: 묶음 3개 연속 연결 실패 → 조기 중단 (나머지 묶음을 기다리지 않음)
  - live_update 정규장: KIS 실패/0종목 → 네이버 금융 공개 시세로 자동 대체 저장
  - live_update NXT: KIS 실패 → 직전 live.json 유지, 예외 없이 정상 종료(워크플로 실패 아님)
  - sources.kis_news: 첫 타임아웃에서 회로가 차단돼 종목별 호출이 20초씩 반복되지 않음

실행: python3 scripts/test_kis_timeout.py
"""
import datetime as dt
import io
import json
import os
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import sources  # noqa: E402
import live_update as lu  # noqa: E402


class FakeResp:
    def __init__(self, j):
        self._j = j
        self.headers = {}

    def json(self):
        return self._j


def conn_timeout():
    return requests.exceptions.ConnectTimeout("connect timeout=4")


class KisRequestTest(unittest.TestCase):
    def setUp(self):
        sources.kis_reset()
        sources._TOKEN = "test-token"
        os.environ["KIS_APP_KEY"] = "k"
        os.environ["KIS_APP_SECRET"] = "s"

    def tearDown(self):
        sources.kis_reset()
        sources._TOKEN = None

    def test_short_timeout_retry_once_then_trip(self):
        calls = []

        def fake_request(method, url, timeout=None, **kw):
            calls.append(timeout)
            raise conn_timeout()

        with mock.patch.object(sources.S, "request", side_effect=fake_request), mock.patch.object(sources.time, "sleep"):
            with self.assertRaises(requests.exceptions.ConnectTimeout):
                sources.kis_request("GET", sources.KIS + "/x")
        self.assertEqual(calls, [sources.KIS_TIMEOUT, sources.KIS_TIMEOUT])   # 재시도 1회 포함 2번
        self.assertEqual(sources.KIS_TIMEOUT[0], 4)                            # 연결 타임아웃은 짧게
        self.assertTrue(sources.kis_tripped())
        # 차단 뒤에는 네트워크를 아예 타지 않는다
        with mock.patch.object(sources.S, "request", side_effect=AssertionError("호출하면 안 됨")):
            with self.assertRaises(RuntimeError):
                sources.kis_call("/uapi/x", "TEST", {})
            with self.assertRaises(RuntimeError):
                sources.kis_token()

    def test_recovers_after_one_retry(self):
        seq = [conn_timeout(), FakeResp({"rt_cd": "0", "output": {}})]

        def fake_request(method, url, timeout=None, **kw):
            v = seq.pop(0)
            if isinstance(v, Exception):
                raise v
            return v

        with mock.patch.object(sources.S, "request", side_effect=fake_request), mock.patch.object(sources.time, "sleep"):
            r = sources.kis_request("GET", sources.KIS + "/x")
        self.assertEqual(r.json()["rt_cd"], "0")
        self.assertFalse(sources.kis_tripped())

    def test_kis_call_rate_limit_retry(self):
        seq = [FakeResp({"rt_cd": "1", "msg_cd": "EGW00201"}), FakeResp({"rt_cd": "0", "output": {"ok": 1}})]
        with mock.patch.object(sources.S, "request", side_effect=lambda *a, **k: seq.pop(0)), mock.patch.object(sources.time, "sleep"):
            j, more = sources.kis_call("/uapi/x", "TEST", {})
        self.assertEqual(j["output"]["ok"], 1)

    def test_kis_news_stops_after_first_timeout(self):
        n = {"c": 0}

        def fake_request(method, url, timeout=None, **kw):
            n["c"] += 1
            raise conn_timeout()

        with mock.patch.object(sources.S, "request", side_effect=fake_request), mock.patch.object(sources.time, "sleep"):
            out = sources.kis_news(lambda t: "중립", pages=15)
        self.assertEqual(out, {})
        self.assertEqual(n["c"], 2)            # 첫 호출의 재시도(2번)만 — 15페이지×2번이 아니다
        self.assertTrue(sources.kis_tripped())
        with mock.patch.object(sources.S, "request", side_effect=AssertionError("호출하면 안 됨")):
            self.assertEqual(sources.kis_news(lambda t: "중립", code="005930"), {})


class LiveUpdateFallbackTest(unittest.TestCase):
    def setUp(self):
        sources.kis_reset()
        sources._TOKEN = "test-token"
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name)
        os.environ["KIS_APP_KEY"] = "k"
        os.environ["KIS_APP_SECRET"] = "s"
        os.environ.pop("RUN_MODE", None)
        codes = [str(100000 + i).zfill(6) for i in range(600)]
        (self.data / "stocks.json").write_text(json.dumps([[f"종목{i}", c, "KOSPI", ""] for i, c in enumerate(codes)], ensure_ascii=False), encoding="utf-8")
        (self.data / "groups.json").write_text(json.dumps({"themes": [], "industries": []}), encoding="utf-8")
        (self.data / "market_all.json").write_text(json.dumps({"fields": ["close"], "rows": {}}), encoding="utf-8")
        self.codes = codes

    def tearDown(self):
        self.tmp.cleanup()
        sources.kis_reset()
        sources._TOKEN = None
        os.environ.pop("KIS_APP_KEY", None)
        os.environ.pop("KIS_APP_SECRET", None)

    def _stub_modules(self):
        stubs = {}
        for name in ("market_news", "screen_entry", "pullback510"):
            m = types.ModuleType(name)
            m.collect_and_save_if_stale = lambda *a, **k: None
            stubs[name] = m
        return mock.patch.dict(sys.modules, stubs)

    def test_kis_all_aborts_early_on_connection_timeout(self):
        calls = {"n": 0}

        def fake_request(method, url, timeout=None, **kw):
            calls["n"] += 1
            raise conn_timeout()

        with mock.patch.object(sources, "kis_request", side_effect=fake_request), mock.patch.object(lu.time, "sleep"):
            rows, kospi, fails = lu.kis_all(self.codes, "J")
        self.assertEqual(rows, {})
        self.assertIsNone(kospi)
        self.assertEqual(calls["n"], lu.KIS_EARLY_FAIL)   # 3묶음 실패 만에 중단 (KIS_EARLY_FAIL=3)
        self.assertGreaterEqual(fails, lu.KIS_EARLY_FAIL)
        self.assertTrue(sources.kis_tripped())
        # 두 번째 호출은 회로 차단으로 네트워크 없이 바로 빈 결과
        with mock.patch.object(sources, "kis_request", side_effect=AssertionError("호출하면 안 됨")):
            rows2, _, fails2 = lu.kis_all(self.codes, "J")
        self.assertEqual(rows2, {})
        self.assertEqual(fails2, len(self.codes) // 30)

    def test_main_falls_back_to_naver_when_kis_fails(self):
        naver_rows = {c: [100.0 + i, 0.01, 1e9] for i, c in enumerate(self.codes)}

        def stub_naver():
            return naver_rows, {"close": 2500.0, "chg": 0.005}, 0

        with mock.patch.object(lu, "DATA", self.data), \
                mock.patch.object(lu, "is_trading", return_value=True), \
                mock.patch.object(lu, "kis_all", side_effect=RuntimeError("ConnectTimeout")), \
                mock.patch.object(lu, "naver_all", side_effect=stub_naver), \
                mock.patch.object(lu, "save_journal"), \
                self._stub_modules(), \
                mock.patch.object(sys, "argv", ["live_update.py"]):
            buf = io.StringIO()
            with redirect_stdout(buf):
                lu.main()
        out = json.loads((self.data / "live.json").read_text(encoding="utf-8"))
        self.assertEqual(len(out["rows"]), 600)
        self.assertEqual(out["source"], "네이버 금융 (한국투자증권 대체)")
        self.assertEqual(out["kospi"]["close"], 2500.0)
        self.assertIn("네이버 금융", buf.getvalue())

    def test_main_nxt_keeps_previous_live_on_kis_failure(self):
        prev = {"updated_at": "2026-12-30T15:47+09:00", "source": "한국투자증권 · NXT", "rows": {"000001": [1, 0.0, None]}}
        (self.data / "live.json").write_text(json.dumps(prev, ensure_ascii=False), encoding="utf-8")
        with mock.patch.object(lu, "DATA", self.data), \
                mock.patch.object(lu, "is_trading", return_value=True), \
                mock.patch.object(lu, "kis_all", side_effect=RuntimeError("ConnectTimeout")), \
                self._stub_modules(), \
                mock.patch.object(sys, "argv", ["live_update.py", "--nxt", "--brief"]):
            buf = io.StringIO()
            with redirect_stdout(buf):          # 예외 없이 정상 종료돼야 한다 (워크플로 실패로 만들지 않음)
                lu.main()
        after = json.loads((self.data / "live.json").read_text(encoding="utf-8"))
        self.assertEqual(after, prev)            # 직전 자료 유지
        self.assertIn("::warning::", buf.getvalue())

    def test_main_regular_keeps_previous_when_both_sources_fail(self):
        prev = {"updated_at": "2026-12-30T15:35+09:00", "source": "한국투자증권", "rows": {"000001": [1, 0.0, None]}}
        (self.data / "live.json").write_text(json.dumps(prev, ensure_ascii=False), encoding="utf-8")
        with mock.patch.object(lu, "DATA", self.data), \
                mock.patch.object(lu, "is_trading", return_value=True), \
                mock.patch.object(lu, "kis_all", side_effect=RuntimeError("ConnectTimeout")), \
                mock.patch.object(lu, "naver_all", return_value=({}, None, 0)), \
                self._stub_modules(), \
                mock.patch.object(sys, "argv", ["live_update.py"]):
            buf = io.StringIO()
            with redirect_stdout(buf):
                lu.main()
        after = json.loads((self.data / "live.json").read_text(encoding="utf-8"))
        self.assertEqual(after, prev)
        self.assertIn("::warning::", buf.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=2)
