"""KRX 종목코드 검증 (v57 · 2026-12-29)

KRX 는 2026년부터 영문이 섞인 6자리 종목코드를 쓴다 (예: 페스카로 `0015S0`, 엘리스 `0158S0`,
우선주 `00680K`·`03473K`). 기존 숫자 6자리(`\\d{6}` / `isdigit()`) 필터에 이런 코드가 모두 빠져
목록·시세·저장·검색에서 누락되고 있었다.

- 모든 KRX 종목코드는 6자리이고 **첫 글자는 숫자**, 나머지 5자리는 숫자 또는 영문 대문자다.
  (실측: 2026-12-28 FinanceDataReader `StockListing("KRX")` 2,883개 전부 `[0-9][0-9A-Z]{5}` 통과,
   그중 영문 혼합 109개. 이 가운데 24개는 끝 글자가 K/L 인 우선주라서 끝 글자 숫자만 허용하면
   `00680K`(미래에셋증권2우B)·`03473K`(SK우) 같은 우선주를 놓치게 된다.)
- 비정상 문자열(5자리·7자리·공백·특수문자·전부 영문 등)은 차단한다.
"""
from __future__ import annotations

import re

# 첫 글자 숫자 + 나머지 5자리 숫자/영문 대문자 (숫자 6자리 코드와 영문 혼합 코드 모두 포함)
CODE_PATTERN = r"[0-9][0-9A-Z]{5}"
CODE_RE = re.compile(rf"^{CODE_PATTERN}$")


def normalize_code(code) -> str:
    """종목코드를 비교 가능한 형태로 — 앞뒤 공백 제거 + 영문 대문자."""
    return str(code if code is not None else "").strip().upper()


def is_stock_code(code) -> bool:
    """KRX 6자리 종목코드인지 (숫자 6자리 + 영문 혼합 신형 코드 모두 허용)."""
    return bool(CODE_RE.fullmatch(normalize_code(code)))


def prepare_code(code) -> str:
    """원본 코드 → 비교용 문자열. 숫자만으로 된 짧은 코드(예: 5930)만 6자리로 0을 채운다.
    영문이 섞인 코드는 0을 채우지 않는다 — 4자리 `BADK` 가 `00BADK` 로 바뀌어 통과하는 것을 막는다."""
    c = normalize_code(code)
    return c.zfill(6) if c.isdigit() and len(c) < 6 else c


def code_bucket(code, n: int = 5) -> int:
    """재무 순환 수집용 그룹 번호 — 숫자 코드는 기존 `int(code) % n` 과 같게 유지."""
    c = normalize_code(code)
    if c.isdigit():
        return int(c) % n
    return sum(ord(ch) for ch in c) % n
