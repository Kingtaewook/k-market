/* K-Market v60 (2026-12-30) — 「내 조건으로 좁히기」 판정 모듈 (v60: 노란신호 동시 교차 확정 기준 · 개인 검색식 저장소)
 *
 * 오늘의 후보(최대 3종목)를 사용자가 고른 조건(AND)으로 좁히고, 조건별 값·탈락 이유를 한글로 설명한다.
 * 화면(assets/app.js)은 이 모듈의 조건 레지스트리(conditions) · 판정 엔진(evaluateItem) · 저장소(load/save)만 쓴다.
 *
 * ■ 판정 기준 (기존 K-Market data/entry.json · scripts/screen_entry.py 재사용)
 *   ① gold3   「황금봉 3선 위 발생」
 *        - 60분봉 황금봉(키움 수식: V ≥ V(1)×3.0 · C ≥ O×1.02, 최근 10거래일 안) = gold_bar
 *        - 발생 당시 일봉 종가 5·10·20선 모두 위(position "3선 위" = pos === "above_all")이면 충족
 *        - 발생 날짜·시간, 직전 봉 대비 거래량 배수, 고가·저가, 당시 3선 값 표시
 *   ② pull510 「5일선과 10일선 사이 눌림」
 *        - 반드시 일봉 종가 단순이동평균(SMA5·SMA10·SMA20). 60분봉 이평선 사용 금지.
 *        - 5일선 ≥ 현재가 ≥ 10일선 → 충족. 현재가와 각 선의 가격 차이·이격률 표시.
 *        - 현재가 < 20일선(또는 60분 확정 종가 < 20일선)은 별도 경고(빨간색). 눌림 충족과 별개로 표시.
 *   ③ orange  「주황땡땡이 발생」
 *        - 60분봉 RSI(14) — 최근 5봉 안 최저 RSI ≤ 14 → 충족 (현재 RSI와 최저 RSI 각각 표시)
 *        - 일반 과매도 기준 RSI 30과 구분한다. (rsi.touch는 30 이하, strict_hit은 14 이하)
 *        - 최저 RSI가 마지막(미완성) 봉에서 나왔고 그 봉이 아직 진행 중이면 「잠정」으로 분리한다.
 *   ④ yellow  「노란신호 발생」 — K-Market 자체 근사 기준 (v60 엄격화)
 *        - 스토캐스틱(12,5,5) 상향 교차와 MACD(12,26,9) 상향 교차가 **최근 마감한 같은 60분봉**에서 동시에 나야 확정
 *          (장중 새 봉이 진행 중이면 직전 마감봉의 동시 교차를 본다 — cross_ago == lastComplete ? 0 : 1)
 *        - 진행 중인 봉에서 난 동시 교차는 「잠정」으로 분리 — 확정 통과 건수에서 뺀다.
 *        - 1~2봉 차이의 순차 교차(seq)는 v60부터 확정 충족이 아니다(제외).
 *        - 마지막 봉이 정말 끝까지 차 있는지(last_minute/prev_minute 가 :59·15:30)도 확인 — 아니면 「마감 미확인」
 *        - ⚠ 노란신호는 음봉의달인 원본 수식이 확인되지 않았으므로 K-Market 자체 근사 기준이다.
 *
 * ■ 확장 구조
 *   - 새 조건은 CONDITION_LIST 에 {id,label,group,implemented,evaluate} 한 줄을 더하면 화면·필터에 자동 반영된다.
 *   - 미구현 조건(TODO_DEFS)은 레지스트리에 자리만 있고 evaluate 대신 상태 "미구현"을 돌려준다.
 *     원본 수식이 확인되지 않은 지표(돼지바·연주노·54기법·피보나치128 등)는 임의로 계산하지 않는다.
 *   - SCHEMA.params 의 수치(기준값)를 바꾸면 판정에 바로 반영된다. (나만의 검색식 저장: saveFormula/loadFormula)
 *   - localStorage 키: km-mycond-v1  { v, active:{조건:on/off}, params:{기준값}, saved:[저장한 검색식], selectedId }
 *     저장이 막히면(SecurityError·quota) 이번 화면 세션에만 유지하고 sessionOnly() 가 true 가 된다.
 */
(function (global) {
  "use strict";

  const VERSION = 1;
  const STORAGE_KEY = "km-mycond-v1";

  const n = (v) => typeof v === "number" && isFinite(v);
  const won = (v) => (n(v) ? Math.round(v).toLocaleString("ko-KR") : "–");
  const pct2 = (v) => (n(v) ? `${v > 0 ? "+" : ""}${v.toFixed(2)}%` : "–");
  const mmdd = (d) => (d ? `${Number(String(d).slice(5, 7))}/${Number(String(d).slice(8, 10))}` : "–");

  // ------------------------------------------------------------ 조건 스키마 (수치 포함)
  const SCHEMA = {
    version: VERSION,
    params: {
      gold_vx_min: 3.0,        // 60분봉 황금봉: 직전 봉 대비 거래량 배수 (키움 V비율 200 → 3.0배)
      gold_rise_min: 2.0,      // 60분봉 황금봉: 시가 대비 상승률 % (키움 상승률 2)
      gold_valid_days: 10,     // 며칠(거래일) 안 발생을 볼지
      ma_short: 5,             // 일봉 SMA5
      ma_mid: 10,              // 일봉 SMA10
      ma_long: 20,             // 일봉 SMA20
      rsi_period: 14,          // 60분봉 RSI 기간
      orange_rsi_max: 14,      // 주황땡땡이: 최저 RSI ≤ 14
      orange_lookback_bars: 5, // 최근 60분봉 5개 중 최저
      rsi_oversold_ref: 30,    // 일반 과매도 기준(참고 표시용 — 주땡이 기준과 구분)
      cross_within: 2,         // 스토캐스틱·MACD 교차를 최근 몇 봉까지 볼지
    },
  };

  // ------------------------------------------------------------ 활성 조건 (화면 체크박스 4개)
  const ACTIVE_DEFS = [
    {
      id: "gold3", label: "황금봉 3선 위 발생", short: "황금봉 3선 위", defaultOn: true, implemented: true,
      desc: "60분봉 황금봉(거래량 3.0배↑ · +2%↑)이 최근 10거래일 안에 일봉 5·10·20선 위(3선 위)에서 발생",
    },
    {
      id: "pull510", label: "5일선과 10일선 사이 눌림", short: "5·10 눌림", defaultOn: true, implemented: true,
      desc: "일봉 종가 이동평균 기준 5일선 ≥ 현재가 ≥ 10일선 (60분봉 이평선 아님)",
    },
    {
      id: "orange", label: "주황땡땡이 발생", short: "주땡이", defaultOn: false, implemented: true, approx: false,
      desc: "60분봉 RSI(14) 최근 5봉 최저 ≤ 14 (일반 과매도 30과 구분)",
    },
    {
      id: "yellow", label: "노란신호 발생", short: "노란신호", defaultOn: false, implemented: true, approx: true,
      desc: "최근 확정 60분봉에서 스토캐스틱·MACD 동시 상향 교차. 순차 교차 제외 · 미완성 잠정 · K-Market 근사",
    },
  ];

  // ------------------------------------------------------------ 미구현(확장 예정) 조건 — 스텁만 둔다
  const TODO_DEFS = [
    { id: "amt", label: "거래대금", note: "기준값 미정 (1,000억↑는 1순위 필터에 따로 있음)" },
    { id: "volx", label: "거래량 배수", note: "황금봉(3.0배) 외 기준 미정" },
    { id: "sbong", label: "S봉 · 보라돌이", note: "원본 수식 미확인" },
    { id: "boll", label: "볼린저밴드", note: "기간·배수 기준 미정" },
    { id: "maalign", label: "이동평균선 정배열", note: "기준선 미정" },
    { id: "fib128", label: "피보나치 128", note: "원본 수식 미확인" },
    { id: "rule54", label: "54기법", note: "원본 수식 미확인" },
    { id: "jawsbar", label: "죠스바", note: "원본 수식 미확인 (별도 화면 #/jawsbar 근사 있음)" },
    { id: "pigbar", label: "돼지바", note: "원본 수식 미확인" },
    { id: "yeonjuno", label: "연주노", note: "원본 수식 미확인" },
    { id: "supply", label: "외국인 · 기관 수급", note: "수급 데이터 미연동" },
  ];

  // ------------------------------------------------------------ 저장소 (localStorage)
  function defaults() {
    const active = {};
    ACTIVE_DEFS.forEach((c) => { active[c.id] = c.defaultOn; });
    return { v: VERSION, active, params: { ...SCHEMA.params }, saved: [] };
  }
  let session = null, blocked = false;   // session = 저장이 막혔을 때 이번 화면에서만 들고 있는 값
  function readRaw() {
    if (session !== null) return session;
    try { return global.localStorage.getItem(STORAGE_KEY); } catch { blocked = true; return null; }
  }
  function load() {
    const d = defaults();
    try {
      const raw = JSON.parse(readRaw() || "null");
      if (!raw || typeof raw !== "object") return d;
      ACTIVE_DEFS.forEach((c) => { if (raw.active && typeof raw.active[c.id] === "boolean") d.active[c.id] = raw.active[c.id]; });
      if (raw.params && typeof raw.params === "object") {
        Object.keys(d.params).forEach((k) => { if (n(raw.params[k])) d.params[k] = raw.params[k]; });
      }
      if (Array.isArray(raw.saved)) d.saved = raw.saved.filter(f => f && typeof f.id === "string" &&
        typeof f.name === "string" && f.active && typeof f.active === "object");
      if (typeof raw.selectedId === "string") d.selectedId = raw.selectedId;
    } catch { /* 저장값이 깨졌으면 기본값 */ }
    return d;
  }
  function save(state) {
    const json = JSON.stringify({v: VERSION, active: state.active, params: state.params,
      saved: state.saved || [], selectedId: state.selectedId || ""});
    try {
      global.localStorage.setItem(STORAGE_KEY, json);
      session = null;
      blocked = false;
    } catch { session = json; blocked = true; }
    return state;
  }
  function setActive(id, on) {
    if (!ACTIVE_DEFS.some((c) => c.id === id)) return load();
    const s = load();
    s.active[id] = !!on;
    s.selectedId = "";
    return save(s);
  }
  function setParam(key, value) {
    if (!(key in SCHEMA.params) || !n(value)) return load();
    const s = load();
    s.params[key] = value;
    s.selectedId = "";
    return save(s);
  }
  function resetActive() {
    const s = load();
    ACTIVE_DEFS.forEach((c) => { s.active[c.id] = c.defaultOn; });
    s.params = { ...SCHEMA.params };
    s.selectedId = "A";
    return save(s);
  }
  // v60: UI는 중복 이름과 저장 개수를 먼저 검증한다.
  function saveFormula(name, state) {
    const s = state ? { ...state, saved: (state.saved || []) } : load();
    const item = { id: "f" + Date.now(), name: String(name || "내 검색식").slice(0, 40), at: new Date().toISOString(), active: { ...s.active }, params: { ...s.params } };
    while (s.saved.some(other => other.id === item.id)) item.id += "_";
    s.saved = (s.saved || []).filter((x) => x.name !== item.name).concat([item]).slice(-20);
    s.selectedId = item.id;
    save(s);
    return item;
  }
  function applyFormula(id) {
    const s = load(), f = (s.saved || []).find((x) => x.id === id);
    if (!f) return s;
    s.selectedId = f.id;
    ACTIVE_DEFS.forEach((c) => { if (typeof f.active[c.id] === "boolean") s.active[c.id] = f.active[c.id]; });
    if (f.params) Object.keys(s.params).forEach((k) => { if (n(f.params[k])) s.params[k] = f.params[k]; });
    return save(s);
  }

  // ------------------------------------------------------------ 판정 도우미
  // 60분봉 마지막 봉이 기준 시각(as_of)까지 완성됐는지 — 09~14시 봉은 다음 정시, 15시 봉은 15:30 마감.
  function barComplete(lastBar, asOf) {
    if (!lastBar || !asOf) return null;
    const y = +String(lastBar).slice(0, 4), mo = +String(lastBar).slice(4, 6), d = +String(lastBar).slice(6, 8), hh = +String(lastBar).slice(8, 10);
    const t = new Date(asOf).getTime();
    if (!isFinite(t) || !y || !mo || !d) return null;
    const end = (hh === 15 ? Date.UTC(y, mo - 1, d, 15, 30) : Date.UTC(y, mo - 1, d, hh + 1, 0)) - 9 * 3600000;   // KST → UTC
    return t >= end;
  }

  function evalGold3(it, P) {
    if (!it || !("gold_bar" in it)) return { id: "gold3", state: "unknown", mark: "미확인", value: "미확인", detail: "황금봉 데이터 없음", occurred: false, above: false };
    const g = it.gold_bar;
    if (!g) {
      return { id: "gold3", state: "fail", mark: "X", value: "없음", occurred: false, above: false,
        detail: `최근 ${P.gold_valid_days}거래일 안 60분봉 황금봉 없음` };
    }
    const pos = g.pos || (g.in_band ? "in_band" : g.above_all ? "above_all" : "below");
    const above = typeof g.above_3ma === "boolean" ? g.above_3ma : pos === "above_all";
    const band = g.band || (pos === "above_all" ? "3선 위" : pos === "in_band" ? "3선 안" : "3선 아래");
    const when = `${mmdd(g.date)} ${g.time || ""}`.trim();
    const vxTxt = n(g.vx) ? `${g.vx.toFixed(2)}배` : "–";
    return {
      id: "gold3", occurred: true, above, band, vx: g.vx, rise: g.rise, date: g.date, time: g.time, when,
      high: g.high, low: g.low, close: g.close, open: g.open, ma_at_gold: g.ma_at_gold || null,
      state: above ? "pass" : "fail", mark: above ? "O" : "X", value: vxTxt,
      detail: `발생 ${when} · 직전 봉 대비 거래량 ${vxTxt}${n(g.rise) ? ` · 시가대비 +${g.rise.toFixed(2)}%` : ""} · 고가 ${won(g.high)} / 저가 ${won(g.low)} · 당시 ${band}`,
      short: above ? `3선 위 ${when} · ${vxTxt}` : `${band} ${when} · ${vxTxt}`,
    };
  }

  function evalPull510(it, P) {
    const m = it && it.daily_ma, price = it && it.price;
    if (!m || !n(price) || !n(m.ma5) || !n(m.ma10)) {
      return { id: "pull510", state: "unknown", mark: "미확인", value: "미확인", detail: "일봉 이동평균·현재가 데이터 부족" };
    }
    const pb = it.pullback || {};
    const ma5 = n(pb.ma5) ? pb.ma5 : m.ma5, ma10 = n(pb.ma10) ? pb.ma10 : m.ma10, ma20 = n(pb.ma20) ? pb.ma20 : m.ma20;
    const between = typeof pb.between_5_10 === "boolean" ? pb.between_5_10 : (ma5 >= price && price >= ma10);
    const below20 = typeof pb.below_ma20 === "boolean" ? pb.below_ma20 : (n(ma20) ? price < ma20 : m.below_ma20 === true);
    const broken60 = it.a_broken === true || (n(it.last_close) && n(ma20) && it.last_close < ma20);
    const diff5 = price - ma5, diff10 = price - ma10, diff20 = n(ma20) ? price - ma20 : null;
    const gap5 = (price / ma5 - 1) * 100, gap10 = (price / ma10 - 1) * 100, gap20 = n(ma20) ? (price / ma20 - 1) * 100 : null;
    const danger = !!(below20 || broken60);
    return {
      id: "pull510", between, ma5, ma10, ma20, price, diff5, diff10, diff20, gap5, gap10, gap20,
      below20: !!below20, broken60: !!broken60, danger,
      dangerText: broken60 ? `60분 확정 종가 ${won(it.last_close)}원 < 일봉 20일선 ${won(ma20)}원 (추세 이탈)`
        : below20 ? `현재가 ${won(price)}원 < 일봉 20일선 ${won(ma20)}원 (20일선 이탈)` : "",
      state: between ? "pass" : "fail", mark: between ? "O" : "X", value: between ? "O" : "X",
      detail: `현재가 ${won(price)} · 5일선 ${won(ma5)}(차이 ${diff5 > 0 ? "+" : ""}${won(diff5)}원 · ${pct2(gap5)}) · 10일선 ${won(ma10)}(차이 ${diff10 > 0 ? "+" : ""}${won(diff10)}원 · ${pct2(gap10)}) · 20일선 ${won(ma20)}(${n(gap20) ? pct2(gap20) : "–"})`,
    };
  }

  function evalOrange(it, P, lastComplete) {
    const r = it && it.rsi;
    if (!r || !n(r.rsi_min) || r.rsi_min < 0 || r.rsi_min > 100 || (r.period != null && r.period !== P.rsi_period) ||
        (r.touch_bars != null && r.touch_bars !== P.orange_lookback_bars))
      return { id: "orange", state: "unknown", mark: "미확인", value: "미확인", detail: "60분봉 RSI 데이터 부족" };
    const th = P.orange_rsi_max, cur = n(r.value) ? r.value : null, min5 = r.rsi_min;
    const hit = r.strict_threshold === th && typeof r.strict_hit === "boolean" ? r.strict_hit : min5 <= th;
    const minAgo = n(r.min_ago) ? r.min_ago : (typeof r.min_bar_ago === "number" ? r.min_bar_ago : null);
    const provisional = !!(hit && minAgo === 0 && lastComplete === false);
    const unknown = hit && lastComplete !== true && (minAgo === null || (minAgo === 0 && lastComplete == null));
    const oversold30 = min5 <= P.rsi_oversold_ref;
    const state = unknown ? "unknown" : hit ? (provisional ? "provisional" : "pass") : "fail";
    const tail = hit ? (provisional ? " · 미완성 봉 잠정" : "") : (oversold30 ? ` · 일반 과매도(≤${P.rsi_oversold_ref}) 터치는 있음` : "");
    return {
      id: "orange", hit, provisional, current: cur, min5, threshold: th, oversold30, minAgo,
      state, mark: unknown ? "미확인" : hit ? (provisional ? "잠정" : "O") : "X", value: min5.toFixed(1),
      detail: `현재 RSI ${cur != null ? cur.toFixed(1) : "–"} · 최근 ${P.orange_lookback_bars}봉 최저 ${min5.toFixed(1)} (기준 ≤${th} · ${unknown ? "마감 미확인" : provisional ? "잠정" : hit ? "충족" : "미달"})${tail}`,
    };
  }

  function evalYellow(it, P, lastComplete) {
    const s = it && it.stoch, mc = it && it.macd;
    const valid = x => x && ((Number.isInteger(x.cross_ago) && x.cross_ago >= 0) ||
      (x.cross_ago === null && x.recent === false));
    if (!valid(s) || !valid(mc)) return { id: "yellow", state: "unknown", mark: "미확인", value: "미확인", detail: "스토캐스틱·MACD 데이터 없음", stochCross: false, macdCross: false, mode: "none", stochText:"미확인", macdText:"미확인" };
    const cw = P.cross_within;
    const sa = s && n(s.cross_ago) ? s.cross_ago : null;
    const ma = mc && n(mc.cross_ago) ? mc.cross_ago : null;
    const stochCross = sa !== null && sa <= cw;
    const macdCross = ma !== null && ma <= cw;
    const both = stochCross && macdCross;
    const mode = both ? (sa === ma ? "sync" : "seq") : "none";
    const sProv = !!(stochCross && sa === 0 && lastComplete === false);
    const mProv = !!(macdCross && ma === 0 && lastComplete === false);
    const provisional = mode === "sync" && sProv && mProv;
    const eligible = mode === "sync" && sa === (lastComplete ? 0 : 1);
    const tail = sa === 0 ? "last_minute" : "prev_minute";
    const endKnown = (!(tail in it) && sa === 0) || (/^\d{12}$/.test(it[tail]) &&
      it[tail].slice(-2) === (it[tail].slice(8,10) === "15" ? "30" : "59"));
    const state = provisional ? "provisional" :
      (mode === "sync" && (lastComplete == null || (eligible && !endKnown))) ? "unknown" :
      eligible ? "pass" : "fail";
    const ago = (a) => (a === 0 ? "이번 봉" : `${a}봉 전`);
    const stochText = stochCross ? `${ago(sa)}${sProv ? " (미완성·잠정)" : ""}` : "없음";
    const macdText = macdCross ? `${ago(ma)}${mProv ? " (미완성·잠정)" : ""}` : "없음";
    let value, detail;
    if (!both) {
      value = "X";
      detail = `스토캐스틱 상향 교차 ${stochCross ? `O (${stochText})` : "X"} · MACD 상향 교차 ${macdCross ? `O (${macdText})` : "X"}`;
    } else if (mode === "sync") {
      value = provisional ? "동시·잠정" : state === "unknown" ? "마감 미확인" : state === "pass" ? "동시 확정" : "과거 동시";
      detail = `${ago(sa)} 스토캐스틱·MACD 동시 상향 교차 · ${value}`;
    } else {
      value = "순차 · 제외";
      detail = `순차 교차 — 스토캐스틱 ${stochText} · MACD ${macdText} (${Math.abs(sa - ma)}봉 차이, ${cw}봉 안)${provisional ? " — 미완성 봉 포함 잠정" : ""}`;
    }
    return {
      id: "yellow", stochCross, macdCross, mode, provisional, stochAgo: sa, macdAgo: ma,
      stochText, macdText, sProv, mProv, state,
      mark: state === "unknown" ? "미확인" : provisional ? "잠정" : state === "pass" ? "O" : "X", value, detail,
    };
  }

  // ------------------------------------------------------------ 판정 엔진
  // state = { active:{id:bool}, params:{...} } · ctx = { asOf, closed }
  function evaluateItem(it, state, ctx) {
    const st = state && state.active ? state : load();
    const P = { ...SCHEMA.params, ...(st.params || {}) };
    const c = ctx || {};
    const lastComplete = (typeof it.bar_complete === "boolean") ? it.bar_complete : barComplete(it.last_bar, c.asOf);
    const checks = {
      gold3: evalGold3(it, P),
      pull510: evalPull510(it, P),
      orange: evalOrange(it, P, lastComplete),
      yellow: evalYellow(it, P, lastComplete),
    };
    const selected = ACTIVE_DEFS.filter((d) => st.active[d.id]).map((d) => d.id);
    const failed = selected.filter((id) => checks[id].state !== "pass");
    const matched = failed.length === 0;
    const provisionalOnly = !matched && failed.every((id) => checks[id].state === "provisional");
    return { checks, selected, matched, failed, provisionalOnly, lastComplete, params: P };
  }

  function evaluateAll(items, state, ctx) {
    return (items || []).map((it) => ({ it, ev: evaluateItem(it, state, ctx) }));
  }

  // ------------------------------------------------------------ 탈락 이유 분석 문장 (한글)
  function analyze(it, ev, trade) {
    const c = ev.checks, P = { ...SCHEMA.params, ...((ev && ev.params) || {}) };
    const gold = c.gold3, pull = c.pull510, orange = c.orange, yellow = c.yellow;
    const stat = trade && trade.stat ? trade.stat : null;
    let judgment;
    if (pull.danger) judgment = `추세 이탈 — ${pull.dangerText}. 관찰 종료`;
    else if (yellow.state === "provisional") judgment = "노란신호 잠정 — 미완성 봉에서 교차. 확정 봉 마감을 기다리는 단계";
    else if (yellow.state === "pass" && orange.state === "pass" && pull.between && gold.above) judgment = "과매도(주황땡땡이)와 노란신호까지 확인 — 실제 매매 타점(타점 발사) 확인 단계";
    else if (yellow.state === "pass" && pull.between && gold.above) judgment = "5·10일선 눌림 + 노란신호 확인 — 과매도(주황땡땡이) 확인 대기";
    else if ((orange.state === "pass" || orange.state === "provisional") && pull.between) judgment = "과매도(주황땡땡이) 구간 진입 — 노란신호(스토캐스틱·MACD 상향 교차) 대기";
    else if (gold.above && pull.between) judgment = "눌림목 관찰 단계 — 3선 위 황금봉 뒤 5·10일선 사이 눌림 구간";
    else if (gold.occurred && !gold.above) judgment = `황금봉은 났지만 ${gold.band}에서 발생 — 3선 위 발생이 아님`;
    else if (gold.above && !pull.between) judgment = pull.price > pull.ma5 ? "3선 위 황금봉 있음 — 5일선까지 눌림 대기 (아직 5일선 위)" : "3선 위 황금봉 있음 — 10일선 아래로 눌림이 깊어짐 (눌림 범위 이탈)";
    else if (!gold.occurred) judgment = pull.between ? "5·10일선 사이 눌림 구간 — 60분봉 황금봉(3선 위)이 아직 없음" : "관찰 — 황금봉·눌림 조건 모두 아직 아님";
    else judgment = "관찰";

    const nextChecks = [];
    if (!gold.occurred) nextChecks.push(`60분봉 황금봉 발생(거래량 ${P.gold_vx_min.toFixed(1)}배↑ · 시가대비 +${P.gold_rise_min}%↑)이 일봉 5·10·20선 위에서`);
    else if (!gold.above) nextChecks.push(`60분봉 황금봉이 3선 위에서 재발생 (최근 황금봉은 ${gold.band})`);
    if (!pull.between) {
      if (n(pull.price) && n(pull.ma5) && pull.price > pull.ma5) nextChecks.push(`5일선과 10일선 사이까지 눌림 (현재가 ${won(pull.price)} · 5일선 ${won(pull.ma5)} · 10일선 ${won(pull.ma10)})`);
      else if (n(pull.price) && n(pull.ma10)) nextChecks.push(`10일선 위로 회복 뒤 눌림 (현재가 ${won(pull.price)} · 10일선 ${won(pull.ma10)})`);
    }
    if (orange.state !== "pass" && orange.state !== "provisional") nextChecks.push(`주황땡땡이 발생 — 60분 RSI(${P.rsi_period}) 최근 ${P.orange_lookback_bars}봉 최저 ${P.orange_rsi_max} 이하 (지금 최저 ${n(orange.min5) ? orange.min5.toFixed(1) : "–"})`);
    else if (orange.state === "provisional") nextChecks.push(`진행 중인 봉이 마감한 뒤 RSI ${P.orange_rsi_max} 이하 여부 확인`);
    if (yellow.state === "provisional") nextChecks.push("노란신호 잠정 — 미완성 봉 확정 뒤 스토캐스틱·MACD 동시 상향 교차 확인");
    else if (yellow.state !== "pass") nextChecks.push(`노란신호 · 최근 마감한 60분봉에서 두 지표 동시 상향 교차 확인 · 스토캐스틱 ${yellow.stochText} · MACD ${yellow.macdText}`);
    if (stat !== "trigger") nextChecks.push(`실제 매매 타점: 60분 RSI ${P.rsi_oversold_ref} 이하 + 스토캐스틱·MACD 동시 상향 교차(타점 발사) — 현재 ${tradeLabel(stat)}`);

    const stopCondition = n(pull.ma20)
      ? `60분봉 확정 종가가 일봉 20일선(${won(pull.ma20)}원) 아래로 이탈하면 관찰 종료${pull.danger ? " — 지금 이미 20일선 아래(추세 이탈)" : ""}`
      : "일봉 20일선 데이터가 없어 종료 기준을 계산할 수 없음";
    return { judgment, nextChecks, stopCondition };
  }

  const TRADE_LABEL = {
    trigger: "타점 발사 (충족)", near: "미충족 · 근접 단계", watching: "미충족 · 눌림 대기",
    broken: "미충족 · 추세 이탈(A 이탈)", observe: "미충족 · B 과매도 관찰", none: "미충족 · 대상 아님",
  };
  function tradeLabel(stat) { return TRADE_LABEL[stat] || "미확인"; }

  // ------------------------------------------------------------ 공개 API
  const API = {
    VERSION, STORAGE_KEY, SCHEMA, sessionOnly: () => blocked || session !== null,
    activeDefs: ACTIVE_DEFS, todoDefs: TODO_DEFS,
    defaults, load, save, setActive, setParam, resetActive, saveFormula, applyFormula,
    barComplete, evaluateItem, evaluateAll, analyze, tradeLabel, TRADE_LABEL,
    // 개별 판정 함수 (확장·테스트용)
    evalGold3, evalPull510, evalOrange, evalYellow,
  };
  global.KM_COND = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
