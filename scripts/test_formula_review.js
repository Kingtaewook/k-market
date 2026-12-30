/* K-Market v60 「내 검색식과 자동 복기」 테스트 — 조건 모듈(conditions.js) · 복기 모듈(formula-review.js) 단위 + jsdom UI
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node --test scripts/test_formula_review.js
 *
 * 1) 기본식 A/B/C · 홈 전체 프로필과 요약 문구
 * 2) 개인 검색식 저장(이름 검증 · 주땡이 RSI 상한 · 조건 하나 이상)
 * 3) 이름 변경 · 삭제 · 홈에 적용
 * 4) 개인 검색식 최대 20개
 * 5) localStorage 복원 · 저장 차단(SecurityError/quota) 시 세션 유지 + 안내
 * 6) 노란신호 v60: 최근 마감한 같은 봉 동시 교차만 확정(잠정 · 순차 제외 · 마감 미확인)
 * 7) 주땡이 RSI 상한 · 잠정 · 미확인
 * 8) 포착은 같은 종목·같은 날·같은 식에 하루 첫 1건 (A/B 다른 시각 각각)
 * 9) D+1/D+3/D+5 거래일 · 거래일 공백 · 종가 누락 · 대기 · 거래일 미확인
 * 10) 통계: 상승 비율(보합 포함 분모) · 단순평균 · 표본 없으면 없음
 * 11) 10:35 fixture 재현: A=1(라온시큐어) · B=0 · C=0 · 홈 전체=3
 * 12) jsdom UI: 홈 「내 검색식」 저장 → #/formula 복기 → 종목 상세 이유
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, "data");
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "entry_20261230_1035.json"), "utf8"));

// ------------------------------------------------------------ localStorage 스텁 (차단 스위치 포함)
const store = {};
let throwOn = null;   // "get" | "set" | null
globalThis.localStorage = {
  getItem(k) { if (throwOn === "get") throw new Error("SecurityError"); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem(k, v) { if (throwOn === "set") throw new Error("QuotaExceededError"); store[k] = String(v); },
  removeItem(k) { delete store[k]; },
};
function fresh() {
  for (const k of Object.keys(require.cache)) {
    if (k.endsWith(`${path.sep}conditions.js`) || k.endsWith(`${path.sep}formula-review.js`)) delete require.cache[k];
  }
  const C = require("../assets/conditions.js");
  const F = require("../assets/formula-review.js");
  return { C, F };
}
function resetStore(v) {
  for (const k of Object.keys(store)) delete store[k];
  throwOn = null;
  if (v !== undefined) store["km-mycond-v1"] = JSON.stringify(v);
}
const { C, F } = fresh();

const fx = (name) => fixture.items.find((it) => it.name === name);
const raon = fx("라온시큐어"), hancom = fx("한컴위드"), hyundai = fx("현대해상");
const clone = (o, patch = {}) => JSON.parse(JSON.stringify({ ...o, ...patch }));
const state = (active) => ({ active: { gold3: false, pull510: false, orange: false, yellow: false, ...active }, params: { ...C.SCHEMA.params } });

// ------------------------------------------------------------ 1
test("1) 기본식 A/B/C 와 홈 전체 — 프로필·요약", () => {
  resetStore();
  const list = F.profiles();
  assert.deepStrictEqual(list.slice(0, 3).map((f) => f.id), ["A", "B", "C"]);
  assert.deepStrictEqual(Object.keys(list[0].active).filter((k) => list[0].active[k]), ["gold3", "pull510"]);
  assert.deepStrictEqual(Object.keys(list[1].active).filter((k) => list[1].active[k]), ["gold3", "pull510", "orange"]);
  assert.deepStrictEqual(Object.keys(list[2].active).filter((k) => list[2].active[k]), ["gold3", "pull510", "orange", "yellow"]);
  assert.ok(list.every((f) => f.preset === true));
  assert.strictEqual(list.length, 3, "저장한 개인 검색식이 없으면 기본식 3개만");
  const cur = F.activeProfile(C.load(), list);
  assert.strictEqual(cur.id, "A", "기본값(황금봉 3선 위 + 눌림) = A");
  assert.strictEqual(F.summary(list[0]), "황금봉 3선 위 + 5·10 눌림");
  assert.strictEqual(F.summary(list[2]), "황금봉 3선 위 + 5·10 눌림 + 5봉 최저 RSI ≤ 14 + 노란신호 동시 확정");
  assert.strictEqual(F.summary({ id: "all", active: state({}).active, params: { ...C.SCHEMA.params } }), "위험 제외 후 선정한 홈 후보 전체");
});

// ------------------------------------------------------------ 2
test("2) 개인 검색식 저장 — 조건 조합·이름 검증·주땡이 RSI 상한", () => {
  resetStore();
  const base = C.load();
  C.save({ ...base, active: { gold3: false, pull510: false, orange: false, yellow: false }, saved: [] });
  assert.match(F.edit("add", "", null, null).error, /1~40자/);
  assert.match(F.edit("add", "   ", null, null).error, /1~40자/);
  assert.match(F.edit("add", "가".repeat(41), null, null).error, /1~40자/);
  assert.match(F.edit("add", "A", null, null).error, /이미 쓰는 이름/);
  assert.match(F.edit("add", "홈 전체", null, null).error, /이미 쓰는 이름/);
  assert.match(F.edit("add", "빈 조건", null, null).error, /조건을 하나 이상/, "켠 조건이 없으면 저장 불가");
  C.setActive("gold3", true);
  C.setActive("orange", true);
  assert.match(F.edit("add", "RSI0", null, "0").error, /0 초과 100 이하/);
  assert.match(F.edit("add", "RSI101", null, "101").error, /0 초과 100 이하/);
  // 눌림만 — 황금봉 3선 위만 해제, 5·10 눌림만 켜 둔 조합
  C.save({ ...base, active: { gold3: false, pull510: true, orange: false, yellow: false }, params: { ...base.params }, saved: [], selectedId: "" });
  const r = F.edit("add", "  눌림만  ", null, null);
  assert.ok(r.ok && r.id, JSON.stringify(r));
  let s = C.load();
  assert.strictEqual(s.saved.length, 1);
  assert.strictEqual(s.saved[0].name, "눌림만", "이름 앞뒤 공백·중복 공백 정리");
  assert.deepStrictEqual(s.saved[0].active, { gold3: false, pull510: true, orange: false, yellow: false });
  assert.strictEqual(s.params.orange_rsi_max, 14);
  assert.strictEqual(s.selectedId, r.id);
  assert.match(F.edit("add", "눌림만", null, null).error, /이미 쓰는 이름/);
  // 주땡이 포함 + RSI 상한 10
  C.setActive("orange", true);
  const r2 = F.edit("add", "주땡이10", null, "10");
  assert.ok(r2.ok, JSON.stringify(r2));
  const p2 = F.profiles().find((f) => f.id === r2.id);
  assert.strictEqual(p2.params.orange_rsi_max, 10);
  assert.strictEqual(F.summary(p2), "5·10 눌림 + 5봉 최저 RSI ≤ 10");
  assert.strictEqual(C.load().params.orange_rsi_max, 10);
  assert.strictEqual(C.load().saved.length, 2);
});

// ------------------------------------------------------------ 3
test("3) 이름 변경 · 삭제 · 홈에 적용", () => {
  resetStore();
  C.save({ ...C.load(), active: { gold3: false, pull510: true, orange: false, yellow: false }, saved: [], selectedId: "" });
  const { id } = F.edit("add", "눌림만", null, null);
  assert.ok(F.edit("rename", "눌림 전용", id).ok);
  assert.strictEqual(C.load().saved[0].name, "눌림 전용");
  assert.match(F.edit("rename", "A", id).error, /이미 쓰는 이름/);
  // 홈에 적용 — A 로 되돌렸다가 개인 검색식 다시 적용
  assert.ok(F.apply("A"));
  assert.strictEqual(C.load().active.gold3, true);
  assert.ok(F.apply(id));
  const s = C.load();
  assert.strictEqual(s.active.gold3, false);
  assert.strictEqual(s.active.pull510, true);
  assert.strictEqual(s.selectedId, id);
  assert.strictEqual(F.activeProfile(s).id, id);
  assert.strictEqual(F.apply("없는id"), false);
  // 삭제
  assert.ok(F.edit("remove", "", id).ok);
  assert.strictEqual(C.load().saved.length, 0);
  assert.strictEqual(C.load().selectedId, "");
});

// ------------------------------------------------------------ 4
test("4) 개인 검색식 최대 20개", () => {
  resetStore();
  C.setActive("pull510", true);
  C.setActive("gold3", true);
  for (let i = 1; i <= 20; i++) assert.ok(F.edit("add", `식${i}`, null, null).ok, `저장 ${i}`);
  assert.strictEqual(C.load().saved.length, 20);
  const over = F.edit("add", "식21", null, null);
  assert.match(over.error, /20개까지/);
  assert.strictEqual(C.load().saved.length, 20);
  const first = C.load().saved[0];
  assert.ok(F.edit("remove", "", first.id).ok);
  assert.ok(F.edit("add", "식21", null, null).ok, "하나 지우면 다시 저장");
  assert.strictEqual(C.load().saved.length, 20);
  assert.ok(C.load().saved.some((f) => f.name === "식21"));
});

// ------------------------------------------------------------ 5
test("5) localStorage 복원 · 저장 차단(SecurityError/quota) 시 화면 세션 유지 + 안내", () => {
  resetStore();
  C.setActive("orange", true);
  C.setParam("orange_rsi_max", 12);
  C.saveFormula("복원용", { ...C.load(), active: { gold3: true, pull510: false, orange: true, yellow: false }, params: { ...C.SCHEMA.params, orange_rsi_max: 12 }, saved: C.load().saved });
  const raw = JSON.parse(store["km-mycond-v1"]);
  assert.strictEqual(raw.v, 1);
  assert.strictEqual(raw.active.orange, true);
  assert.strictEqual(raw.params.orange_rsi_max, 12);
  assert.strictEqual(raw.saved[0].name, "복원용");
  // 새 모듈 인스턴스로 다시 읽기
  const b = fresh();
  const loaded = b.C.load();
  assert.strictEqual(loaded.active.orange, true);
  assert.strictEqual(loaded.active.pull510, false);
  assert.strictEqual(loaded.params.orange_rsi_max, 12);
  assert.strictEqual(loaded.saved[0].name, "복원용");
  assert.strictEqual(b.C.sessionOnly(), false);

  // quota — 저장이 막혀도 이번 화면 세션에는 유지되고 안내 문구가 나온다
  throwOn = "set";
  b.C.setActive("yellow", true);
  assert.strictEqual(b.C.sessionOnly(), true);
  const s2 = b.C.load();
  assert.strictEqual(s2.active.yellow, true, "세션 값 유지");
  assert.strictEqual(s2.active.orange, true);
  assert.match(b.F.home([raon], fixture.as_of, s2), /기기에 저장하지 못해 지금 열어 둔 화면에서만 유지됩니다/, "저장 차단 안내 문구");
  // 저장이 다시 되면 세션 플래그 해제
  throwOn = null;
  b.C.setActive("yellow", false);
  assert.strictEqual(b.C.sessionOnly(), false);
  assert.strictEqual(JSON.parse(store["km-mycond-v1"]).active.yellow, false);

  // 읽기 자체가 막힌 경우(SecurityError) — 기본값으로 뜨고 안내 문구
  throwOn = "get";
  const c = fresh();
  const d = c.C.load();
  assert.strictEqual(d.active.gold3, true);
  assert.strictEqual(c.C.sessionOnly(), true);
  assert.match(c.F.home([raon], fixture.as_of, d), /기기에 저장하지 못해/);
  throwOn = null;
});

// ------------------------------------------------------------ 6
test("6) 노란신호 v60 — 최근 마감한 같은 봉 동시 교차만 확정 · 잠정 · 순차 제외 · 마감 미확인", () => {
  resetStore();
  const mk = (extra = {}) => ({
    code: "999999", name: "테스트", price: 10000,
    gold_bar: { date: "2026-12-29", time: "10:00", vx: 4.2, rise: 3.1, high: 10300, low: 9800, close: 10200, above_all: true, in_band: false, pos: "above_all" },
    daily_ma: { ma5: 10100, ma10: 9900, ma20: 9000, below_ma20: false },
    rsi: { value: 20.0, rsi_min: 20.0, min_ago: 2 },
    stoch: { cross_ago: 0, recent: true }, macd: { cross_ago: 0, recent: true },
    last_bar: "202612301000", a_broken: false, ...extra,
  });
  const st = state({ yellow: true });
  // 장중(10:35) — 마지막 10시 봉 미완성, 이번 봉 동시 교차 = 잠정 → 충족 건수에서 제외
  const prov = C.evaluateItem(mk(), st, { asOf: "2026-12-30T10:35:00+09:00" });
  assert.strictEqual(prov.checks.yellow.state, "provisional");
  assert.strictEqual(prov.checks.yellow.mode, "sync");
  assert.strictEqual(prov.matched, false);
  assert.strictEqual(prov.provisionalOnly, true);
  // 장중(10:35) — 직전 마감봉(1봉 전) 동시 교차 + 그 봉이 :59 까지 찬 경우 = 확정
  const prevBar = C.evaluateItem(mk({ stoch: { cross_ago: 1, recent: true }, macd: { cross_ago: 1, recent: true }, prev_minute: "202612300959" }), st, { asOf: "2026-12-30T10:35:00+09:00" });
  assert.strictEqual(prevBar.checks.yellow.state, "pass");
  assert.strictEqual(prevBar.matched, true);
  // 직전 봉이 끝 분까지 안 찼으면(또는 시각 없음) 마감 미확인
  const prevUnknown = C.evaluateItem(mk({ stoch: { cross_ago: 1, recent: true }, macd: { cross_ago: 1, recent: true }, prev_minute: "202612300935" }), st, { asOf: "2026-12-30T10:35:00+09:00" });
  assert.strictEqual(prevUnknown.checks.yellow.state, "unknown");
  assert.strictEqual(C.evaluateItem(mk({ stoch: { cross_ago: 1, recent: true }, macd: { cross_ago: 1, recent: true } }), st, { asOf: "2026-12-30T10:35:00+09:00" }).checks.yellow.state, "unknown");
  // 11:00 이후 마지막 봉 마감 — 이번 봉(0) 동시 교차 + 10:59 까지 찬 봉 = 확정
  const pass = C.evaluateItem(mk({ last_minute: "202612301059" }), st, { asOf: "2026-12-30T11:00:00+09:00" });
  assert.strictEqual(pass.checks.yellow.state, "pass");
  assert.strictEqual(pass.checks.yellow.value, "동시 확정");
  // 마감 시각은 넘겼지만 1분봉이 끝 분까지 안 찼으면 마감 미확인
  const half = C.evaluateItem(mk({ last_minute: "202612301035" }), st, { asOf: "2026-12-30T11:00:00+09:00" });
  assert.strictEqual(half.checks.yellow.state, "unknown");
  // 마감된 봉 기준 1봉 전(과거) 동시 교차는 과거 — 충족 아님
  const past = C.evaluateItem(mk({ stoch: { cross_ago: 1, recent: true }, macd: { cross_ago: 1, recent: true }, last_minute: "202612301059", prev_minute: "202612300959" }), st, { asOf: "2026-12-30T11:00:00+09:00" });
  assert.strictEqual(past.checks.yellow.state, "fail");
  assert.strictEqual(past.checks.yellow.value, "과거 동시");
  // 순차 교차(1봉 차이)는 v60부터 제외
  const seq = C.evaluateItem(mk({ stoch: { cross_ago: 1, recent: true }, macd: { cross_ago: 0, recent: true }, last_minute: "202612301059", prev_minute: "202612300959" }), st, { asOf: "2026-12-30T11:00:00+09:00" });
  assert.strictEqual(seq.checks.yellow.mode, "seq");
  assert.strictEqual(seq.checks.yellow.state, "fail");
  assert.strictEqual(seq.checks.yellow.value, "순차 · 제외");
  // 데이터 없음 → 미확인
  const none = C.evaluateItem({ code: "1", name: "x", price: 100 }, st, { asOf: "2026-12-30T11:00:00+09:00" });
  assert.strictEqual(none.checks.yellow.state, "unknown");
  assert.strictEqual(none.checks.yellow.stochText, "미확인");
  // v59 에서 통과하던 라온시큐어(10:35) 는 여전히 노란신호 X (스토 1봉 전 · MACD 없음)
  const r = C.evaluateItem(raon, st, { asOf: fixture.as_of });
  assert.strictEqual(r.checks.yellow.state, "fail");
  assert.strictEqual(r.checks.yellow.stochCross, true);
  assert.strictEqual(r.checks.yellow.macdCross, false);
});

// ------------------------------------------------------------ 7
test("7) 주땡이 — RSI 상한(개인 검색식) · 잠정 · 미확인", () => {
  resetStore();
  const mk = (rsi, extra = {}) => ({ code: "999999", name: "테스트", price: 10000, daily_ma: { ma5: 10100, ma10: 9900, ma20: 9000 }, rsi, stoch: { cross_ago: null, recent: false }, macd: { cross_ago: null, recent: false }, last_bar: "202612301000", ...extra });
  const P = { ...C.SCHEMA.params };
  // 기본 상한 14 · rsi_min 12 min_ago 2 → 충족
  assert.strictEqual(C.evalOrange(mk({ value: 15, rsi_min: 12, min_ago: 2 }), P, true).state, "pass");
  // 마지막(미완성) 봉에서 최저 → 잠정
  const prov = C.evalOrange(mk({ value: 12, rsi_min: 9, min_ago: 0 }), P, false);
  assert.strictEqual(prov.state, "provisional");
  assert.strictEqual(prov.provisional, true);
  assert.strictEqual(C.evalOrange(mk({ value: 12, rsi_min: 9, min_ago: 0 }), P, true).state, "pass");
  // 개인 검색식 RSI 상한 10 — rsi.strict_threshold(14) 와 달라도 min5 로 판정
  const p10 = { ...P, orange_rsi_max: 10 };
  assert.strictEqual(C.evalOrange(mk({ value: 12, rsi_min: 11, min_ago: 1 }), P, true).state, "pass");
  assert.strictEqual(C.evalOrange(mk({ value: 12, rsi_min: 11, min_ago: 1 }), p10, true).state, "fail");
  assert.strictEqual(C.evalOrange(mk({ value: 9, rsi_min: 9, min_ago: 1 }), p10, true).state, "pass");
  // RSI 기간·타점 봉 수가 다른 데이터(예: RSI 6) → 미확인
  assert.strictEqual(C.evalOrange(mk({ value: 9, rsi_min: 9, min_ago: 1, period: 6 }), P, true).state, "unknown");
  assert.strictEqual(C.evalOrange(mk({ value: 9, rsi_min: 9, min_ago: 1, touch_bars: 3 }), P, true).state, "unknown");
  // 최저 RSI 가 미완성 봉인데 min_ago 가 없으면 마감 미확인
  assert.strictEqual(C.evalOrange(mk({ value: 9, rsi_min: 9 }), P, false).state, "unknown");
  // 상한 변경을 저장하면 개인 검색식 params 에 남는다
  const st = state({ orange: true });
  assert.strictEqual(C.evaluateItem(mk({ value: 12, rsi_min: 11, min_ago: 1 }), { ...st, params: p10 }, { asOf: "2026-12-30T11:00:00+09:00" }).matched, false);
  assert.strictEqual(C.evaluateItem(mk({ value: 12, rsi_min: 11, min_ago: 1 }), st, { asOf: "2026-12-30T11:00:00+09:00" }).matched, true);
});

// ------------------------------------------------------------ 8
test("8) 포착 — 같은 종목·같은 날·같은 식은 하루 첫 1건만 (A/B 다른 시각·가격)", () => {
  resetStore();
  const day = "2026-12-24";
  const mkA = (price) => clone(raon, { price });                             // A(황금봉 3선 위 + 눌림: 10일선 26,680 ≤ 가격 ≤ 5일선 27,260) 충족 · 주땡이 X
  const mkB = (price) => clone(raon, { price, rsi: { value: 9, rsi_min: 8, min_ago: 2, period: 14, touch_bars: 5, strict_hit: true, strict_threshold: 14 } });  // B 도 충족
  const other = clone(hancom, { price: 7060 });                              // A·B 모두 탈락
  const log = {
    version: 1,
    frames: [
      { at: `${day}T09:50:00+09:00`, items: [other, mkA(27000), clone(hyundai)], skipped: 0 },
      { at: `${day}T10:35:00+09:00`, items: [mkA(27100), other], skipped: 0 },
      { at: `${day}T13:07:00+09:00`, items: [mkB(27150), other], skipped: 0 },
      { at: `${day}T15:47:00+09:00`, items: [mkB(27200)], skipped: 0 },
      { at: `2026-12-28T10:09:00+09:00`, items: [mkA(27100)], skipped: 0 },
    ],
    sessions: ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"],
    closes: {},
  };
  const res = F.evaluate(log);
  assert.strictEqual(res.count, 5);
  const g = Object.fromEntries(res.comparison.map((x) => [x.f.id, x]));
  const A = g.A.hits, B = g.B.hits, all = g.all.hits;
  assert.strictEqual(A.length, 2, "A — 24일 1건(9:50 첫 충족) + 28일 1건");
  assert.strictEqual(A[1].at, `${day}T09:50:00+09:00`, "그날 처음 충족된 시점");
  assert.strictEqual(A[1].it.price, 27000, "그 시점 포착가");
  assert.strictEqual(A[0].at, "2026-12-28T10:09:00+09:00");
  assert.strictEqual(A[0].it.price, 27100);
  assert.strictEqual(B.length, 1, "B — 24일 13:07 첫 충족 1건 (28일은 주땡이 미충족)");
  assert.strictEqual(B[0].at, `${day}T13:07:00+09:00`, "A 와 다른 시각에 처음 충족되면 각각의 시각");
  assert.strictEqual(B[0].it.price, 27150, "B 는 그 시각의 가격");
  assert.strictEqual(all.length, 4, "홈 전체 — 24일 서로 다른 종목 3 + 28일 1 (같은 종목·날 중복 없음)");
  // 같은 날 같은 종목은 A·B 각각 한 건씩만
  assert.strictEqual(A.filter((h) => h.at.startsWith(day)).length, 1);
  assert.strictEqual(B.filter((h) => h.at.startsWith(day)).length, 1);
  // 프레임이 뒤섞여 들어와도 시각 순으로
  const res2 = F.evaluate({ ...log, frames: [...log.frames].reverse() });
  assert.strictEqual(res2.comparison.find((x) => x.f.id === "A").hits[1].at, `${day}T09:50:00+09:00`);
});

// ------------------------------------------------------------ 9
test("9) D+1·D+3·D+5 — 지수 거래일 기준 · 종가 누락 · 대기 · 거래일 미확인 · 보완", () => {
  resetStore();
  const mkA = (price) => clone(raon, { price });
  const sessions = ["2026-12-23", "2026-12-24", "2026-12-26", "2026-12-28", "2026-12-29", "2026-12-30", "2027-01-02", "2027-01-05"]; // 주말·공백 섞인 지수 거래일
  const log = {
    version: 1,
    frames: [
      { at: "2026-12-24T10:00:00+09:00", items: [mkA(27000)], skipped: 0 },   // index 1 → D+1 12-26 · D+3 12-29 · D+5 2027-01-02
      { at: "2026-12-30T10:00:00+09:00", items: [mkA(27000)], skipped: 0 },   // index 5 → D+1 2027-01-02 · D+3 없음(대기) · D+5 없음(대기)
      { at: "2026-12-27T10:00:00+09:00", items: [mkA(27000)], skipped: 0 },   // 세션 아님 — 거래일 미확인
      { at: "2027-01-05T10:00:00+09:00", items: [mkA(27000)], skipped: 0 },   // 마지막 세션 → 모두 대기
    ],
    sessions,
    closes: {
      "2026-12-26": { "042510": 27270 },   // D+1 done (+1.0%)
      // 2026-12-29 없음 → D+3 누락(missing)
      "2027-01-02": { "042510": 25920 },   // 24일 건 D+5 done(-4.0%) · 30일 건 D+1 done(-0.31%)
      // 2027-01-05 없음 → 30일 건 D+3 누락
    },
  };
  const r = F.evaluate(log);
  const A = r.comparison.find((x) => x.f.id === "A").hits;
  const by = (at) => A.find((h) => h.at === at);
  const f1 = by("2026-12-24T10:00:00+09:00");
  assert.deepStrictEqual({ s: f1.results[1].status, d: f1.results[1].date, pct: Math.round(f1.results[1].returnPct * 100) / 100 }, { s: "done", d: "2026-12-26", pct: 1 });
  assert.strictEqual(f1.results[3].status, "missing", "그 날짜 종가가 없으면 누락 — 다른 날짜 가격으로 대체하지 않는다");
  assert.strictEqual(f1.results[3].date, "2026-12-29");
  assert.strictEqual(f1.results[3].close, undefined);
  assert.strictEqual(f1.results[5].status, "done");
  assert.strictEqual(f1.results[5].date, "2027-01-02");
  assert.ok(Math.abs(f1.results[5].returnPct - (25920 / 27000 - 1) * 100) < 1e-9);
  const f2 = by("2026-12-30T10:00:00+09:00");
  assert.strictEqual(f2.results[1].status, "done");
  assert.strictEqual(f2.results[1].date, "2027-01-02", "D+1 = 포착일 다음 지수 거래일");
  assert.ok(Math.abs(f2.results[1].returnPct - (25920 / 27000 - 1) * 100) < 1e-9);
  assert.strictEqual(f2.results[3].status, "pending", "D+3 기준일(2027-01-06)이 아직 지수 일봉에 없으면 대기");
  assert.strictEqual(f2.results[5].status, "pending", "D+5 기준일이 아직 지수 일봉에 없으면 대기");
  const cal = by("2026-12-27T10:00:00+09:00");
  assert.strictEqual(cal.results[1].status, "calendar");
  assert.strictEqual(cal.results[1].label, "거래일 미확인");
  const last = by("2027-01-05T10:00:00+09:00");
  assert.strictEqual(last.results[1].status, "pending");
  assert.strictEqual(last.results[5].status, "pending");
  // 통계 — 대기·누락·확인 건수
  const s1 = r.comparison.find((x) => x.f.id === "A").stats[1];
  assert.strictEqual(s1.total, 4);
  assert.strictEqual(s1.n, 2, "D+1 종가 확인 2건(24일·30일 건)");
  assert.strictEqual(s1.waiting, 1, "대기 1건(1/5 건)");
  assert.strictEqual(s1.missing, 1, "누락·거래일 미확인 1건");
  // 보완 — 다음 수집에서 12-29 종가가 들어오면 빈칸이 채워진다
  const log2 = { ...log, closes: { ...log.closes, "2026-12-29": { "042510": 27540 } } };
  const f1b = F.evaluate(log2).comparison.find((x) => x.f.id === "A").hits.find((h) => h.at === "2026-12-24T10:00:00+09:00");
  assert.strictEqual(f1b.results[3].status, "done");
  assert.strictEqual(f1b.results[3].close, 27540);
  // 깨진 자료는 null
  assert.strictEqual(F.evaluate({ version: 1, frames: [] }), null);
  assert.strictEqual(F.evaluate(null), null);
});

// ------------------------------------------------------------ 10
test("10) 통계 — 상승 비율(보합 포함 분모) · 단순평균 · 표본 없으면 없음", () => {
  const h = (status, returnPct) => ({ results: { 1: status === "done" ? { status, returnPct } : { status } } });
  const s = F.stats([h("done", 2), h("done", 0), h("done", -1), h("pending"), h("missing"), h("calendar")], 1);
  assert.strictEqual(s.total, 6);
  assert.strictEqual(s.n, 3);
  assert.strictEqual(s.up, 1, "양수만 상승 — 보합(0)은 상승 아님");
  assert.ok(Math.abs(s.positive - 100 / 3) < 1e-9, "상승 비율 분모에 보합 포함");
  assert.ok(Math.abs(s.mean - 1 / 3) < 1e-9);
  assert.strictEqual(s.waiting, 1);
  assert.strictEqual(s.missing, 2, "누락 + 거래일 미확인");
  const e = F.stats([h("pending")], 1);
  assert.strictEqual(e.n, 0);
  assert.strictEqual(e.mean, null);
  assert.strictEqual(e.positive, null);
});

// ------------------------------------------------------------ 11
test("11) 10:35 fixture 재현 — A=1(라온시큐어) · B=0 · C=0 · 홈 전체=3", () => {
  resetStore();
  // 시각 순 정렬하지 않고 일부러 뒤섞어 넣는다 (라온시큐어가 정렬 뒤 바뀌는지 확인)
  const frame = { at: fixture.as_of, items: [clone(hyundai), clone(hancom), clone(raon)], skipped: 0 };
  const log = { version: 1, frames: [frame], sessions: [], closes: {} };
  const r = F.evaluate(log);
  const g = Object.fromEntries(r.comparison.map((x) => [x.f.id, x]));
  assert.strictEqual(g.A.stats[1].total, 1, "A = 1종목");
  assert.strictEqual(g.A.hits[0].it.code, "042510");
  assert.strictEqual(g.A.hits[0].it.name, "라온시큐어");
  assert.strictEqual(g.B.stats[1].total, 0, "B = 0종목");
  assert.strictEqual(g.C.stats[1].total, 0, "C = 0종목");
  assert.strictEqual(g.all.stats[1].total, 3, "조건 모두 해제(홈 전체) = 3종목");
  // 라온시큐어 탈락 이유(선정·탈락 근거) — 최저 RSI 31.7 · MACD 미교차
  const ck = g.B.hits.length ? null : C.evaluateItem(clone(raon), { active: { gold3: true, pull510: true, orange: true, yellow: true }, params: { ...C.SCHEMA.params } }, { asOf: fixture.as_of }).checks;
  assert.strictEqual(ck.orange.min5, 31.7);
  assert.strictEqual(ck.orange.state, "fail");
  assert.strictEqual(ck.yellow.macdCross, false);
  // D+1 은 아직 대기 (세션 없음)
  assert.strictEqual(g.A.hits[0].results[1].status, "pending");
  assert.strictEqual(g.A.stats[1].waiting, 1);
});

// ------------------------------------------------------------ 12 jsdom UI
const { JSDOM, VirtualConsole } = require("jsdom");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const cfgJs = fs.readFileSync(path.join(root, "assets/config.js"), "utf8");
const condJs = fs.readFileSync(path.join(root, "assets/conditions.js"), "utf8");
const frJs = fs.readFileSync(path.join(root, "assets/formula-review.js"), "utf8");
const appJs = fs.readFileSync(path.join(root, "assets/app.js"), "utf8");
const css = fs.readFileSync(path.join(root, "assets/style.css"), "utf8");
const frCss = fs.readFileSync(path.join(root, "assets/formula-review.css"), "utf8");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function uiLog() {
  const raonAt = (price) => clone(raon, { price, rsi: { value: 9, rsi_min: 8, min_ago: 2, period: 14, touch_bars: 5, strict_hit: true, strict_threshold: 14 } });
  return {
    version: 1,
    frames: [
      { at: "2026-12-24T10:05:30+09:00", items: [clone(raon, { price: 27000 }), clone(hancom), clone(hyundai)], skipped: 0 },
      { at: "2026-12-24T13:07:34+09:00", items: [clone(raon, { price: 27500 }), clone(hancom), clone(hyundai)], skipped: 0 },
      { at: "2026-12-28T10:09:45+09:00", items: [clone(raon, { price: 27000 }), clone(hancom), clone(hyundai)], skipped: 0 },
      { at: "2026-12-29T12:57:29+09:00", items: [raonAt(28000), clone(hancom), clone(hyundai)], skipped: 0 },
    ],
    sessions: ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"],
    closes: { "2026-12-28": { "042510": 27270 }, "2026-12-29": { "042510": 26600 }, "2026-12-30": { "042510": 25920 } },
  };
}
function boot(hash, extra = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => { const m = String((e && e.stack) || e); if (/Could not load script|Not implemented/i.test(m)) return; errors.push("jsdomError: " + m.split("\n").slice(0, 2).join(" | ")); });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  const dom = new JSDOM(html, { url: "https://kingtaewook.github.io/k-market/" + hash, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.alert = () => {}; w.confirm = () => true; w.prompt = () => "눌림 전용";
  const over = {
    "entry.json": fixture,
    "formula_review.json": uiLog(),
    "warnings.json": { w: {} },
    "golden.json": { rows: [] },
    "market_all.json": { as_of: "2026-12-29", fields: ["close", "chg", "amount", "last_date"], rows: {} },
    ...extra,
  };
  w.fetch = async (url) => {
    const m = String(url).match(/(?:^|\/)data\/([^?]+)/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      if (Object.prototype.hasOwnProperty.call(over, name)) { const body = JSON.stringify(over[name]); return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body }; }
      const f = path.join(dataDir, name);
      if (fs.existsSync(f)) { const txt = fs.readFileSync(f, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(txt), text: async () => txt }; }
    }
    return { ok: false, status: 404, json: async () => null, text: async () => "" };
  };
  w.addEventListener("error", (e) => errors.push("window error: " + (e.message || e.error)));
  w.eval(cfgJs); w.eval(condJs); w.eval(frJs); w.eval(appJs);
  return { dom, w, errors };
}
async function waitFor(w, pred, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (pred(w)) return true;
    await sleep(40);
  }
  return false;
}
const T = (w, sel) => w.document.querySelector(sel)?.textContent.replace(/\s+/g, " ").trim() || "";
const $$ = (w, sel) => Array.from(w.document.querySelectorAll(sel));

test("12) jsdom UI — 홈 내 검색식 저장 → #/formula 복기 → 종목 상세 이유", async () => {
  // 정적: v60 자산 연결
  assert.match(html, /assets\/conditions\.js\?v=60[\s\S]{0,120}assets\/formula-review\.js\?v=60[\s\S]{0,120}assets\/app\.js\?v=60/);
  assert.match(html, /assets\/formula-review\.css\?v=60/);
  assert.match(sw, /CACHE = "kmarket-v60"/);
  assert.ok(sw.includes("assets/formula-review.js?v=60") && sw.includes("assets/formula-review.css?v=60"));
  assert.ok(css.includes("--accent: #1B6B63") && frCss.includes(".fr-presets") && frCss.includes(".fr-review") && frCss.includes(".fr-flow"));
  assert.ok(!/#5b4bdb|#6d5efc/i.test(frCss), "복기 CSS 는 옛 보라색이 아니라 아이보리·딥 틸 토큰만 쓴다");
  assert.ok(/\"formula\", \"검색식 복기\", \"#\/formula\"/.test(appJs));

  const { w, errors, dom } = boot("#/");
  await waitFor(w, (win) => !!win.document.querySelector("#home-cands [data-fr-home]"));
  await sleep(120);
  assert.strictEqual(errors.length, 0, "홈 부팅 오류 0: " + errors.join(" / "));

  // 홈 — 기본식 A/B/C 버튼과 오늘 후보 기준 건수
  const presets = $$(w, "[data-fr-home] .fr-presets button");
  assert.strictEqual(presets.length, 3);
  assert.match(presets[0].textContent.replace(/\s+/g, " "), /A\s*1종목/);
  assert.match(presets[1].textContent.replace(/\s+/g, " "), /B\s*0종목/);
  assert.match(presets[2].textContent.replace(/\s+/g, " "), /C\s*0종목/);
  assert.strictEqual(presets[0].getAttribute("aria-pressed"), "true", "기본값 = A 적용 중");
  assert.ok(w.document.querySelector("[data-fr-home] a[href='#/formula']"), "홈에 자동 복기 링크");

  // 황금봉 3선 위만 해제 → 눌림만 조건 → ＋ 지금 조건 저장
  const chk = w.document.querySelector('[data-mc-cond="gold3"]');
  chk.checked = false;
  chk.dispatchEvent(new w.Event("change", { bubbles: true }));
  await waitFor(w, (win) => { const c = win.document.querySelector('[data-mc-cond="gold3"]'); return c && c.checked === false && !!win.document.querySelector("[data-fr-save]"); });
  await sleep(120);
  assert.strictEqual(T(w, "#mc-match-count"), "1종목", "눌림만 조건 → 1종목");
  const form = w.document.querySelector("[data-fr-save]");
  form.elements.name.value = "눌림만";
  form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await waitFor(w, (win) => !!win.document.querySelector("[data-fr-pick]"));
  await sleep(120);
  const saved = JSON.parse(w.localStorage.getItem("km-mycond-v1"));
  assert.strictEqual(saved.saved.length, 1);
  assert.strictEqual(saved.saved[0].name, "눌림만");
  assert.deepStrictEqual(saved.saved[0].active, { gold3: false, pull510: true, orange: false, yellow: false });
  assert.ok(w.document.querySelector("[data-fr-pick]").textContent.includes("눌림만"), "저장한 검색식 목록에 표시");
  assert.match(T(w, "[data-fr-home] .fr-caption"), /적용 중 눌림만 · 5·10 눌림/);
  // 이름 변경 (prompt 스텁 = "눌림 전용")
  w.document.querySelector("[data-fr-rename]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await waitFor(w, (win) => JSON.parse(win.localStorage.getItem("km-mycond-v1")).saved[0].name === "눌림 전용");
  assert.strictEqual(JSON.parse(w.localStorage.getItem("km-mycond-v1")).saved[0].name, "눌림 전용");

  // --- #/formula 복기 화면
  w.location.hash = "#/formula";
  await waitFor(w, (win) => !!win.document.querySelector("[data-fr-review] .fr-grid[data-fr-group]"));
  await sleep(100);
  assert.strictEqual(errors.length, 0, "#/formula 오류 0: " + errors.join(" / "));
  const sub = $$(w, ".subnav a").map((a) => `${a.textContent.trim()}=${a.getAttribute("href")}`);
  assert.ok(sub.includes("검색식 복기=#/formula") && w.document.querySelector(".subnav a.on")?.textContent.trim() === "검색식 복기", "복기 서브내비 활성: " + sub.join(","));
  const rows = $$(w, "[data-fr-review] .fr-grid[data-fr-group]").map((b) => ({ id: b.dataset.frGroup, t: b.textContent.replace(/\s+/g, " ").trim(), on: b.getAttribute("aria-pressed") }));
  assert.deepStrictEqual(rows.map((r) => r.id), ["A", "B", "C", ...Object.keys(Object.fromEntries(JSON.parse(w.localStorage.getItem("km-mycond-v1")).saved.map((f) => [f.id, 1]))), "all"], "기본식·개인 검색식·홈 전체 순");
  const row = (id) => rows.find((r) => r.id === id);
  // D+1 기본: A — 12/24 10:05 첫 포착(27,000 → 12/28 27,270 = +1.00%) · 12/28 건(→12/29 26,600 = -1.48%) → 평균 -0.24%
  assert.strictEqual(row("A").t, "A2건2건50.0%-0.24%");
  // 홈 전체 = 12/24 3종목 + 12/28 3 + 12/29 3 = 9건
  assert.strictEqual(row("all").t, "홈 전체9건3건33.3%-2.64%");
  // D+3 버튼
  const d3 = w.document.querySelector('[data-fr-n="3"]');
  d3.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(150);
  assert.strictEqual(w.document.querySelector('[data-fr-n="3"]').getAttribute("aria-pressed"), "true");
  const a3 = w.document.querySelector('[data-fr-group="A"]').textContent.replace(/\s+/g, " ").trim();
  assert.strictEqual(a3, "A2건1건0.0%-4.00%", "D+3: 12/24 건만 12/30 25,920(-4.00%) 확인 · 12/28 건 대기");
  w.document.querySelector('[data-fr-n="1"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(150);

  // 종목 카드 — 포착 시각·포착가·조건별 이유·이후 종가
  const cards = $$(w, "[data-fr-review] .fr-record");
  assert.ok(cards.length >= 2, "A 포착 내역 카드");
  const c0 = cards[0];
  assert.ok(c0.textContent.includes("라온시큐어") && c0.textContent.includes("2026-12-28 10:09"), "최신부터 — 12/28 10:09 라온시큐어: " + c0.textContent.replace(/\s+/g, " ").slice(0, 80));
  c0.open = true;
  const body = c0.querySelector(".fr-body").textContent.replace(/\s+/g, " ");
  const sum = c0.querySelector("summary").textContent.replace(/\s+/g, " ");
  assert.ok(/포착가\s*27,000원/.test(sum), "포착가 표시: " + sum);
  assert.ok(/D\+1\s*-1\.48%/.test(sum) && /D\+3\s*대기/.test(sum) && /D\+5\s*대기/.test(sum), "요약줄에 D+1·D+3·D+5: " + sum);
  assert.ok(body.includes("5·10 눌림"), "검색식 조건 요약");
  assert.ok(/황금봉 3선 위 · 충족/.test(body) && /5·10 눌림 · 충족/.test(body), "조건별 선정 이유: " + body.slice(0, 160));
  assert.ok(/주땡이 · 미충족/.test(body) && /노란신호 · 미충족/.test(body), "조건별 탈락 이유");
  assert.ok(/추가 확인 · 주땡이 \/ 노란신호/.test(body), "선택하지 않은 조건 안내");
  assert.ok(/D\+1\s+2026-12-29 26,600원 · -1\.48%/.test(body), "D+1 종가·변화율: " + body.slice(-120));
  assert.ok(/D\+3\s+대기/.test(body) && /D\+5\s+대기/.test(body), "기준일 전·수집 전은 대기");
  const c1 = cards[1];
  c1.open = true;
  const body1 = c1.querySelector(".fr-body").textContent.replace(/\s+/g, " ");
  assert.ok(c1.textContent.includes("2026-12-24 10:05"), "두 번째 카드 = 12/24 10:05 첫 포착");
  assert.ok(/D\+1\s+2026-12-28 27,270원 · \+1\.00%/.test(body1), "D+1 12/28 종가 27,270 · +1.00%: " + body1.slice(-120));
  assert.ok(/D\+3\s+2026-12-30 25,920원 · -4\.00%/.test(body1), "D+3 12/30 종가 25,920 · -4.00%");
  assert.ok(/D\+5\s+대기/.test(body1), "D+5 대기");

  // 검색식 행을 누르면 그 검색식 포착 내역으로 바뀐다 (개인 검색식 '눌림 전용')
  const savedId = JSON.parse(w.localStorage.getItem("km-mycond-v1")).saved[0].id;
  const sBtn = w.document.querySelector(`[data-fr-group="${savedId}"]`);
  assert.ok(sBtn, "개인 검색식 행");
  assert.match(sBtn.textContent.replace(/\s+/g, " "), /눌림 전용\s*2건2건/);
  sBtn.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(150);
  assert.ok(w.document.querySelector(`[data-fr-group="${savedId}"]`).getAttribute("aria-pressed") === "true");
  assert.ok(T(w, "[data-fr-review] .fr-detail").includes("눌림 전용"));
  assert.ok(w.document.querySelector("[data-fr-back]"), "개인 검색식은 홈에 적용 버튼");
  w.document.querySelector("[data-fr-back]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await waitFor(w, (win) => (win.location.hash === "#/" || win.location.hash === "") && !!win.document.querySelector("#home-cands [data-fr-home]"));
  assert.ok(w.location.hash === "#/" || w.location.hash === "", "홈에 적용 → 홈으로 이동");
  assert.match(T(w, "[data-fr-home] .fr-caption"), /적용 중 눌림 전용/);

  // 복기 자료가 비어 있을 때(첫 수집 전) 안내
  const { w: w0, errors: e0 } = boot("#/formula", { "formula_review.json": { version: 1, frames: [], sessions: [], closes: {} } });
  await waitFor(w0, (win) => (win.document.getElementById("app")?.textContent || "").includes("아직 포착 기록이 없습니다"));
  await sleep(120);
  assert.strictEqual(e0.length, 0, "빈 복기 화면 오류 0");
  assert.match(T(w0, "#formula-view"), /검색식 자동 복기/);
  assert.match(T(w0, "#formula-view"), /아직 포착 기록이 없습니다/);
  dom.window.close(); w.close(); w0.close();
});
