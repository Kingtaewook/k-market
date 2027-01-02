/* K-Market v62 (2027-01-02) 1단계 「수식 연구실」 테스트 — assets/formula-lab.js 단위 + jsdom UI
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node --test scripts/test_v62_lab.js
 *
 * 1) 안전한 수식 파서 — 사칙연산·비교·&&/||/AND/OR·괄호·우선순위 (eval·Function 없음)
 * 2) 3값 논리 — null(미확인) 전파 · 통과로 세지 않음
 * 3) 잘못된 문법 · 미지원(2단계) 변수 · 없는 변수 · 조건/숫자 구분 — 한국어 오류
 * 4) 변수 어댑터 rowOf — 실제 entry.json·10:35 fixture 값, conditions.js 판정과 일치
 * 5) 수식 저장(최대 20) · 이름 덮어쓰기 · 적용 · 삭제 · 기본값 · 저장 차단 시 세션 유지
 * 6) 홈 보기 전환(홈형/보드형) localStorage 저장
 * 7) 복기 노트 — 추가·삭제·최대 80·빈 내용 오류·기록 당시 수식 불러오기
 * 8) 워치 알림 미리보기 설정 — 기본값 · 토글 3종 저장 · 실제 자료로 예시 알림
 * 9) jsdom UI — 홈 스위치 → 보드형(집계·통과만 보기·행 근거·교차 비교) → #/formula(칩·미리보기·저장)
 *    → 복기 노트 → 헤더 워치 버튼(베젤·토글 3종·체험용 안내) → 새로 불러와도 유지
 * 10) 정적 — index.html ?v=62 · formula-lab.js 순서 · sw.js kmarket-v62 · CSS 아이보리/딥 틸 토큰만
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, "data");
const labSrc = fs.readFileSync(path.join(root, "assets/formula-lab.js"), "utf8");
const appSrc = fs.readFileSync(path.join(root, "assets/app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const css = fs.readFileSync(path.join(root, "assets/formula-lab.css"), "utf8");
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "entry_20261230_1035.json"), "utf8"));
const realEntry = JSON.parse(fs.readFileSync(path.join(dataDir, "entry.json"), "utf8"));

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
    if (k.endsWith(`${path.sep}conditions.js`) || k.endsWith(`${path.sep}formula-lab.js`)) delete require.cache[k];
  }
  const C = require("../assets/conditions.js");
  const L = require("../assets/formula-lab.js");
  return { C, L };
}
function resetStore() {
  for (const k of Object.keys(store)) delete store[k];
  throwOn = null;
  if (L && typeof L._resetSession === "function") L._resetSession();
}
const { C, L } = fresh();
const CLEAN = { GOLD3: true, GV: 6, C: 10000, MA5: 10200, MA10: 9800, MA20: 9500, RSI: 40, RMIN: 25, YELLOW: false, STO_UP: false, MACD_UP: false };
const run = (expr, patch = {}) => L.compile(expr)({ ...CLEAN, ...patch });
const throws = (expr, re) => { assert.throws(() => L.compile(expr), (e) => { assert.match(e.message, re, `메시지: ${e.message}`); return true; }); };

// ============================================================ 1) 파서 — 정상 수식
test("1) 파서 — 사칙연산·비교·&&/||/AND/OR·괄호·우선순위", () => {
  assert.strictEqual(labSrc.includes("eval("), false, "eval 사용 없음");
  assert.strictEqual(/new\s+Function/.test(labSrc), false, "new Function 사용 없음");

  assert.strictEqual(run("GOLD3 && C <= MA5 && C >= MA10"), true, "기본 눌림 식");
  assert.strictEqual(run("GOLD3 && C <= MA5 && C >= MA10", { C: 11000 }), false, "5일선 위면 탈락");
  assert.strictEqual(run("GOLD3 && C <= MA5 && C >= MA10", { GOLD3: false }), false, "3선 위 아님");

  assert.strictEqual(run("RSI <= 30"), false);
  assert.strictEqual(run("C > 5000 AND RSI < 50"), true, "AND 단어");
  assert.strictEqual(run("C > 5000 and RSI < 50"), true, "소문자 and");
  assert.strictEqual(run("C > 5000 OR RSI < 10"), true, "OR 단어");
  assert.strictEqual(run("C < 5000 || RSI < 10"), false, "둘 다 거짓");
  assert.strictEqual(run("C > 5000 AND RSI < 10 OR RMIN <= 30"), true, "우선순위: AND가 먼저");
  assert.strictEqual(run("C > 5000 AND (RSI < 10 OR RMIN <= 30)"), true, "괄호로 묶음");
  assert.strictEqual(run("C < 5000 AND (RSI < 50 OR RMIN <= 30)"), false, "괄호 안 OR·밖 AND");
  assert.strictEqual(run("!(RSI < 10)"), true, "! 부정");
  assert.strictEqual(run("!(GOLD3 && RSI > 30)"), false, "괄호 부정");

  assert.strictEqual(run("(MA5 + MA10) / 2 >= C"), true, "사칙연산 + 괄호");
  assert.strictEqual(run("(MA5 + MA10) / 2 < C"), false);
  assert.strictEqual(run("GV * 2 >= 12"), true, "곱셈");
  assert.strictEqual(run("GV / 2 == 3"), true, "나눗셈·==");
  assert.strictEqual(run("RSI - RMIN != 0"), true, "뺄셈·!=");
  assert.strictEqual(run("C <= -1"), false, "음수");
  assert.strictEqual(run("C >= 10000 && GV >= 5 && RMIN <= 14 && YELLOW"), false, "네 조건 모두 — YELLOW 미충족");
  assert.strictEqual(run("c>=ma10 and rmin<=30"), true, "소문자 변수·연산자");
  assert.strictEqual(run("GOLD3 == YELLOW"), false, "참/거짓 == 비교");
  assert.strictEqual(run("GOLD3 == GOLD3"), true);
  assert.strictEqual(run("1 + 2 * 3 == 7"), true, "곱셈 우선순위");
  assert.strictEqual(run("(1 + 2) * 3 == 7"), false);
});

// ============================================================ 2) 3값 논리 — null 전파
test("2) 3값 논리 — null(미확인) 전파, 통과로 세지 않음", () => {
  assert.strictEqual(run("C > 5000", { C: null }), null, "값이 없으면 비교는 null");
  assert.strictEqual(run("RSI <= 30", { RSI: null }), null);
  assert.strictEqual(run("RSI <= 30", { RSI: undefined }), null);
  assert.strictEqual(run("C > 5000 && RSI <= 30", { RSI: null }), null, "true && null = null");
  assert.strictEqual(run("C > 5000 && RSI <= 30", { RSI: null, RMIN: null }) && true, null);
  assert.strictEqual(run("C < 5000 && RSI <= 30", { RSI: null }), false, "false && null = false");
  assert.strictEqual(run("C > 5000 || RSI <= 30", { RSI: null }), true, "true || null = true");
  assert.strictEqual(run("C < 5000 || RSI <= 30", { RSI: null }), null, "false || null = null");
  assert.strictEqual(run("!(RSI <= 30)", { RSI: null }), null, "!null = null");
  assert.strictEqual(run("C + 1 > MA10", { C: null }), null, "null 산술 → null");
  assert.strictEqual(run("GV >= 5 && GOLD3", { GV: null, GOLD3: false }), false, "황금봉 없음 → false (미확인 아님)");
  assert.strictEqual(run("GV >= 5 && GOLD3", { GV: null, GOLD3: true }), null, "GV 미확인 → null");
  assert.strictEqual(run("C / 0 > 1", { C: 0 }), null, "0으로 나눔 → null");

  // 실제 항목: 10:35 fixture 한국정보인증 — 스토캐스틱·MACD 같은 봉 교차지만 마감 미확인 → YELLOW null(미확인)
  const han = fixture.items.find((it) => it.name === "한국정보인증");
  const x = L.rowOf(han);
  assert.strictEqual(x.YELLOW, null, "마감 미확인 노란신호 = null");
  assert.strictEqual(x.STO_UP, true);
  assert.strictEqual(x.MACD_UP, true);
  const set = L.evalSet("YELLOW", [han]);
  assert.strictEqual(set.pass, 0, "null 은 통과로 세지 않음");
  assert.strictEqual(set.unknown, 1, "미확인으로 따로 집계");
  assert.strictEqual(set.fail, 0);
});

// ============================================================ 3) 오류 메시지
test("3) 잘못된 문법 · 없는 변수 · 2단계 변수 — 한국어 오류", () => {
  throws("", /1~260자/);
  throws("   ", /1~260자/);
  throws("C > " + "1".repeat(300), /1~260자/);
  throws("(C > 1", /닫는 괄호/);
  throws("C > 1)", /연산자 또는 괄호/);
  throws("C >= ", /연산자에서 끝났어요|뒤에 변수나 숫자/);
  throws("C >= 1 AND", /뒤에 변수나 숫자를/);
  throws("RSI", /비교 조건을 완성하세요/);
  throws("C + 1", /비교 조건을 완성하세요/);
  throws("GOLD3 > 1", /조건과 숫자를 구분하세요/);
  throws("1 && 2", /조건과 숫자를 구분하세요/);
  throws("C > YELLOW", /조건과 숫자를 구분하세요/);
  throws("!C", /! 뒤에는 조건/);
  throws("-GOLD3", /- 뒤에는 숫자/);
  throws("FOO > 1", /"FOO"라는 변수는 없어요/);
  throws("C > 1 && BAR <= 2", /"BAR"라는 변수는 없어요/);
  for (const v of ["VWAP", "ORH", "AMT", "VX", "BREAK", "AVWAP"]) throws(`${v} > 1`, new RegExp(v + ".*2단계에서 지원"));
  throws("C = 1", /같다는 ==/);
  throws("C > 1 & RSI < 30", /그리고\(AND\)는/);
  throws("C > 1 | RSI < 30", /또는\(OR\)는/);
  throws("C >= 1; DROP TABLE", /변수 자리에 올 수 없/);
  throws("C > 1 +", /뒤에 변수나 숫자를/);
  assert.doesNotThrow(() => L.compile("GOLD3 && C <= MA5 && C >= MA10"));
  // 오류여도 적용 중인 수식은 남는다
  resetStore();
  assert.strictEqual(L.applyFormula("VWAP > 1", "나쁜 식").error !== undefined, true, "잘못된 식 저장 거부");
  assert.strictEqual(L.loadFormulas().saved.length, 0, "저장 안 됨");
  assert.strictEqual(L.activeExpr(), L.DEFAULT_EXPR, "기본값 유지");
});

// ============================================================ 4) 변수 어댑터 — 실제 자료
test("4) rowOf — fixture·실제 entry.json 값, conditions.js 판정과 일치", () => {
  const raon = fixture.items.find((it) => it.name === "라온시큐어");
  const x = L.rowOf(raon);
  assert.strictEqual(x.C, 27050);
  assert.strictEqual(x.MA5, 27260);
  assert.strictEqual(x.MA10, 26680);
  assert.strictEqual(x.MA20, 25476);
  assert.strictEqual(x.GV, 3.27);
  assert.strictEqual(x.GOLD3, true, "라온시큐어 = 3선 위 황금봉");
  assert.strictEqual(x.RSI, 47.7);
  assert.strictEqual(x.RMIN, 31.7);
  assert.strictEqual(x.YELLOW, false);
  assert.strictEqual(x.STO_UP, true, "스토캐스틱 1봉 전 교차");
  assert.strictEqual(x.MACD_UP, false);

  const hancom = fixture.items.find((it) => it.name === "한컴위드");
  assert.strictEqual(L.rowOf(hancom).GOLD3, false, "한컴위드 황금봉은 3선 안 → 3선 위 아님");
  const hyundai = fixture.items.find((it) => it.name === "현대해상");
  assert.strictEqual(L.rowOf(hyundai).GOLD3, false, "현대해상 황금봉 3선 안");
  assert.strictEqual(L.rowOf(hyundai).GV, 6.12);

  // conditions.js 판정과 같은 기준인지: fixture 6종목 GOLD3 = evalGold3.state pass
  const st = { active: { gold3: true, pull510: false, orange: false, yellow: false }, params: { ...C.SCHEMA.params } };
  for (const it of fixture.items) {
    const ev = C.evaluateItem(it, st, { asOf: fixture.as_of, closed: fixture.closed });
    assert.strictEqual(L.rowOf(it).GOLD3, ev.checks.gold3.state === "unknown" ? null : ev.checks.gold3.above, `${it.name} GOLD3`);
  }

  // 실제 entry.json 87종목 — 전부 값이 나오고(미확인 포함) 기본 수식 통과 건수가 계산된다
  const s = L.evalSet(L.DEFAULT_EXPR, realEntry.items);
  assert.strictEqual(s.total, realEntry.items.length);
  assert.strictEqual(s.pass, 1, "실데이터 기본 눌림 통과 1종목(유니온)");
  assert.strictEqual(s.rows.find((r) => r.v === true).it.name, "유니온");
  assert.strictEqual(s.unknown, 0, "실데이터는 미확인 0");
  const gold = L.evalSet("GOLD3 && GV >= 5", realEntry.items);
  assert.ok(gold.pass >= 1 && gold.pass < s.total, "GOLD3 && GV >= 5 는 일부 통과");
  // 주땡이·노란신호 변수도 값이 있다
  assert.strictEqual(typeof L.rowOf(realEntry.items[0]).RMIN, "number");
});

// ============================================================ 5) 수식 저장
test("5) 수식 저장 — 이름·적용·덮어쓰기·최대 20개·삭제·기본값", () => {
  resetStore();
  assert.strictEqual(L.activeExpr(), L.DEFAULT_EXPR, "처음엔 기본 수식");
  assert.strictEqual(L.activeInfo().custom, false);
  assert.strictEqual(L.loadFormulas().saved.length, 0);

  const r1 = L.applyFormula("GOLD3 && YELLOW", " 노란 신호 ");
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(L.activeExpr(), "GOLD3 && YELLOW");
  assert.strictEqual(L.activeInfo().custom, true);
  assert.strictEqual(L.activeInfo().name, "노란 신호", "공백 정리한 이름");
  assert.strictEqual(L.loadFormulas().saved.length, 1);
  assert.ok(store["km-formula-v62"], "km-formula-v62 키에 저장");
  assert.strictEqual(store["km-mycond-v1"], undefined, "기존 km-mycond-v1 키는 건드리지 않음");

  // 같은 이름 → 덮어쓰기
  assert.strictEqual(L.applyFormula("GOLD3 && GV >= 5", "노란 신호").ok, true);
  assert.strictEqual(L.loadFormulas().saved.length, 1);
  assert.strictEqual(L.loadFormulas().saved[0].expr, "GOLD3 && GV >= 5");
  // 이름 없이 → 적용만
  assert.strictEqual(L.applyFormula("RMIN <= 14").ok, true);
  assert.strictEqual(L.loadFormulas().saved.length, 1, "이름 없으면 저장 안 함");
  assert.strictEqual(L.activeExpr(), "RMIN <= 14");
  // 잘못된 식은 저장 거부
  assert.match(L.applyFormula("VWAP > 1", "x").error, /2단계/);
  assert.strictEqual(L.activeExpr(), "RMIN <= 14", "적용 중인 식 유지");

  // 최대 20개
  resetStore();
  for (let i = 0; i < 20; i++) assert.strictEqual(L.applyFormula(`C > ${i}`, `식${i}`).ok, true, `저장 ${i}`);
  assert.strictEqual(L.loadFormulas().saved.length, 20);
  assert.match(L.applyFormula("C > 99", "식20").error, /최대 20개/);
  assert.strictEqual(L.loadFormulas().saved.length, 20, "20개 넘지 않음");
  assert.strictEqual(L.applyFormula("C > 999", "식5").ok, true, "같은 이름 덮어쓰기는 20개라도 교체");
  assert.strictEqual(L.loadFormulas().saved.length, 20);
  assert.strictEqual(L.loadFormulas().saved.find((f) => f.name === "식5").expr, "C > 999");

  // 적용·삭제
  const first = L.loadFormulas().saved.find((f) => f.name === "식0");
  assert.strictEqual(L.applySaved(first.id).ok, true);
  assert.strictEqual(L.activeExpr(), "C > 0");
  L.removeSaved(first.id);
  assert.strictEqual(L.loadFormulas().saved.length, 19);
  assert.strictEqual(L.applySaved(first.id).error !== undefined, true, "삭제한 수식은 적용 불가");

  L.resetFormula();
  assert.strictEqual(L.activeExpr(), L.DEFAULT_EXPR);
  assert.strictEqual(L.activeInfo().custom, false);
});

// ============================================================ 6) 홈 보기 전환
test("6) 홈 보기 전환 — 홈형/보드형 localStorage 저장", () => {
  resetStore();
  assert.strictEqual(L.view(), "home", "기본 홈형");
  assert.strictEqual(L.setView("board"), "board");
  assert.strictEqual(store["km-home-view-v62"], "board");
  assert.strictEqual(L.view(), "board");
  assert.strictEqual(L.setView("home"), "home");
  assert.strictEqual(L.view(), "home");
  assert.strictEqual(L.setView("엉뚱한 값"), "home", "알 수 없는 값은 home");
  const htmlBoard = L.viewSwitchHtml("board");
  assert.match(htmlBoard, /data-lb-view="home"[\s\S]*data-lb-view="board"/);
  assert.match(htmlBoard, /aria-pressed="true">보드형/);
});

// ============================================================ 7) 복기 노트
test("7) 복기 노트 — 추가·삭제·최대 80건·기록 당시 수식 불러오기", () => {
  resetStore();
  assert.strictEqual(L.addNote("   ", L.DEFAULT_EXPR, "").error, "복기할 내용을 적어 주세요.");
  assert.strictEqual(L.addNote("눌림 보며 기다림", "VWAP > 1", "").error !== undefined, true, "잘못된 식은 노트도 거부");
  const a = L.addNote("눌림 보며 기다림. 내일은 거래대금 많은 종목만.", "GOLD3 && YELLOW", "오늘의 후보 3종목 중 1종목 통과", Date.UTC(2027, 0, 2, 3, 30));
  assert.strictEqual(a.ok, true);
  const notes = L.loadNotes().notes;
  assert.strictEqual(notes.length, 1);
  assert.strictEqual(notes[0].expr, "GOLD3 && YELLOW");
  assert.strictEqual(notes[0].at, "2027-01-02 12:30", "KST 기록 시각");
  assert.strictEqual(notes[0].summary, "오늘의 후보 3종목 중 1종목 통과");
  assert.ok(store["km-review-notes-v62"], "km-review-notes-v62 키");
  // 최신 글이 위로
  const b = L.addNote("두 번째", "RMIN <= 14", "");
  assert.strictEqual(L.loadNotes().notes[0].id, b.id);
  assert.strictEqual(L.getNote(a.id).text, "눌림 보며 기다림. 내일은 거래대금 많은 종목만.");
  L.removeNote(b.id);
  assert.strictEqual(L.loadNotes().notes.length, 1);
  // 최대 80건
  resetStore();
  for (let i = 0; i < 80; i++) assert.strictEqual(L.addNote(`노트 ${i}`, L.DEFAULT_EXPR, "").ok, true);
  assert.strictEqual(L.loadNotes().notes.length, 80);
  assert.match(L.addNote("하나 더", L.DEFAULT_EXPR, "").error, /최대 80건/);
  assert.strictEqual(L.loadNotes().notes.length, 80, "80건 유지");
  // 깨진 저장값은 무시
  store["km-review-notes-v62"] = "{not json";
  assert.deepStrictEqual(L.loadNotes().notes, []);
});

// ============================================================ 8) 워치 알림 미리보기 설정
test("8) 워치 미리보기 — 기본값·토글 3종 저장·실제 자료 예시 알림·체험용 안내", () => {
  resetStore();
  const def = L.loadWatchPrefs();
  assert.deepStrictEqual(def, { firstPass: false, confirm: true, exit: true }, "기본 토글");
  assert.deepStrictEqual(L.WATCH_KINDS.map(([k]) => k), ["firstPass", "confirm", "exit"]);
  L.setWatchPref("firstPass", true);
  assert.strictEqual(L.loadWatchPrefs().firstPass, true);
  assert.ok(store["km-watch-preview-v62"]);
  L.setWatchPref("exit", false);
  assert.deepStrictEqual(L.loadWatchPrefs(), { firstPass: true, confirm: true, exit: false });
  L.setWatchPref("없는키", true);
  assert.strictEqual(L.loadWatchPrefs().exit, false, "모르는 키는 무시");

  // 자료: 항목 2개 — 하나는 수식 통과, 하나는 추세 이탈
  const items = [
    { code: "111111", name: "통과종목", price: 1000, status: "watching", daily_ma: { ma5: 1050, ma10: 950, ma20: 900 }, rsi: { value: 40, rsi_min: 30 }, gold_bar: { vx: 4, above_all: true, pos: "above_all" }, stoch: { cross_ago: 5 }, macd: { cross_ago: null } },
    { code: "222222", name: "이탈종목", price: 800, status: "broken", daily_ma: { ma5: 900, ma10: 850, ma20: 900 }, rsi: { value: 30, rsi_min: 20 } },
  ];
  const model = { entry: { as_of: "2026-12-30T20:12:32+09:00", items }, candidates: [items[0]] };
  resetStore();
  L.applyFormula("GOLD3 && C <= MA5 && C >= MA10", "기본 눌림");
  const prefs = { firstPass: true, confirm: true, exit: true };
  const alerts = L.watchAlerts(model, prefs);
  assert.strictEqual(alerts.length, 2);
  assert.strictEqual(alerts[0].name, "통과종목", "후보 먼저");
  assert.strictEqual(alerts[0].kind, "firstPass");
  assert.strictEqual(alerts[1].kind, "exit");
  // 이탈 토글 끄면 이탈 알림 빠짐
  const onlyPass = L.watchAlerts(model, { firstPass: true, confirm: false, exit: false });
  assert.strictEqual(onlyPass.length, 1);
  // 아무것도 안 맞으면 빈 목록 → 베젤은 '알림 대기'
  assert.strictEqual(L.watchAlerts(model, { firstPass: false, confirm: false, exit: false }).length, 0);
  const htmlWait = L.watchModalHtml({ entry: { items: [] }, candidates: [] });
  assert.match(htmlWait, /알림 대기/);
  assert.match(htmlWait, /화면 미리보기 · 체험용입니다/);
  assert.match(htmlWait, /실제 진동·푸시 알림은 발송되지 않고/);
  assert.match(htmlWait, /data-lb-pref="firstPass"[\s\S]*data-lb-pref="confirm"[\s\S]*data-lb-pref="exit"/);
  L.setWatchPref("firstPass", true);
  const htmlHit = L.watchModalHtml(model);
  assert.match(htmlHit, /lb-bezel/);
  assert.match(htmlHit, /관찰 종료선 이탈/, "이탈 우선 + 수식 처음 통과 토글");
  assert.match(htmlHit, /통과종목/);
});

// ============================================================ 9) localStorage 차단
test("9) localStorage 차단 시 — 이번 창에서만 유지 + 안내 문구", () => {
  resetStore();
  throwOn = "set";
  const r = L.applyFormula("GOLD3", "차단 테스트");
  assert.strictEqual(r.ok, true, "차단돼도 적용은 됨");
  assert.strictEqual(L.sessionOnly(), true);
  assert.strictEqual(L.activeExpr(), "GOLD3", "메모리에 유지");
  assert.strictEqual(L.sessionOnly(), true);
  assert.match(L.formulaCardHtml({ candidates: [] }), /기기 저장이 막혀 지금 열어 둔 화면에서만 유지됩니다/);
  assert.strictEqual(L.addNote("차단 중 노트", "GOLD3", "").ok, true);
  assert.strictEqual(L.loadNotes().notes.length, 1);
  assert.strictEqual(L.setView("board"), "board");
  throwOn = null;
  resetStore();
});

// ============================================================ 10) jsdom UI
const { JSDOM, VirtualConsole } = require("jsdom");
const cfgJs = fs.readFileSync(path.join(root, "assets/config.js"), "utf8");
const condJs = fs.readFileSync(path.join(root, "assets/conditions.js"), "utf8");
const frJs = fs.readFileSync(path.join(root, "assets/formula-review.js"), "utf8");
const appJs = fs.readFileSync(path.join(root, "assets/app.js"), "utf8");
const cssMain = fs.readFileSync(path.join(root, "assets/style.css"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  w.alert = () => {}; w.confirm = () => true; w.prompt = () => "이름";
  const fr = JSON.parse(fs.readFileSync(path.join(dataDir, "formula_review.json"), "utf8"));
  const over = {
    "entry.json": fixture,
    "formula_review.json": fr,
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
  w.eval(cfgJs); w.eval(condJs); w.eval(frJs); w.eval(labSrc); w.eval(appJs);
  return { dom, w, errors };
}
async function waitFor(w, pred, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (pred(w)) return true; await sleep(40); }
  return false;
}
const T = (w, sel) => (w.document.querySelector(sel)?.textContent || "").replace(/\s+/g, " ").trim();
const $$ = (w, sel) => Array.from(w.document.querySelectorAll(sel));
const txt = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();

test("10) jsdom UI — 홈 보드형 → #/formula 수식·노트 → 헤더 워치 미리보기", async () => {
  // 정적 확인
  assert.match(html, /\?v=62/);
  assert.match(html, /assets\/formula-review\.js\?v=62"[\s\S]{0,160}assets\/formula-lab\.js\?v=62"[\s\S]{0,160}assets\/app\.js\?v=62"/, "formula-lab.js 는 formula-review.js 뒤·app.js 앞");
  assert.match(html, /assets\/formula-lab\.css\?v=62/);
  assert.match(sw, /CACHE = "kmarket-v62"/);
  assert.ok(sw.includes("assets/formula-lab.js?v=62") && sw.includes("assets/formula-lab.css?v=62"), "sw.js SHELL 에 포함");
  assert.ok(css.includes("--accent") || /var\(--accent\)/.test(css), "기존 토큰 사용");
  assert.strictEqual(/#5b4bdb|#6d5efc/i.test(css), false, "formula-lab.css 는 옛 보라색을 쓰지 않는다");
  assert.match(html, /id="watch-preview"/, "헤더 워치 미리보기 버튼");
  assert.match(appSrc, /L\.bind\(\$app, \{ page, redraw: rerender, model: \(\) => v62Model\(page\) \}\)/, "app.js 가 KM_LAB.bind 연결");
  assert.match(appSrc, /page === "routine" \|\| page === "formula"\) && ENTRY === null/, "#/formula 에서도 entry.json 불러옴");

  const { w, errors, dom } = boot("#/");
  await waitFor(w, (win) => !!win.document.querySelector("#home-cands [data-fr-home]"));
  await sleep(150);
  assert.strictEqual(errors.length, 0, "홈 부팅 오류 0: " + errors.join(" / "));

  // ---------- 홈형: 스위치만 추가, 기존 홈 그대로 ----------
  const swBtns = $$(w, ".lb-homebar [data-lb-view]");
  assert.strictEqual(swBtns.length, 2, "홈형/보드형 스위치 2개");
  assert.strictEqual(swBtns[0].getAttribute("aria-pressed"), "true", "기본 홈형");
  assert.ok(w.document.querySelector("#home-cands .hc-row"), "홈형은 기존 오늘의 후보 그대로");
  assert.strictEqual(w.document.querySelector("[data-lb-board]"), null, "홈형에는 보드 없음");

  // ---------- 보드형으로 전환 ----------
  swBtns[1].click();
  await waitFor(w, (win) => !!win.document.querySelector("[data-lb-board] .lb-totals"));
  await sleep(100);
  assert.strictEqual(w.localStorage.getItem("km-home-view-v62"), "board", "보기 방식 localStorage 저장");
  assert.ok(w.document.querySelector("[data-lb-view='board']").getAttribute("aria-pressed") === "true");
  const totals = $$(w, "[data-lb-board] .lb-total").map((el) => txt(el));
  assert.deepStrictEqual(totals.map((t) => t.replace(/[0-9]/g, "").replace(/\s+/g, "")), ["전체종목", "타점충족종목", "타점근접종목", "눌림대기종목", "추세이탈종목"], "상태별 5칸");
  assert.match(txt(w.document.querySelector("[data-lb-board] .lb-total.k-total")), /84/, "전체 = entry.scanned 84 (fixture)");
  assert.match(txt(w.document.querySelector("[data-lb-board] .lb-total.k-near")), /21/, "타점 근접 21");
  assert.match(txt(w.document.querySelector("[data-lb-board] .lb-total.k-watching")), /53/, "눌림 대기 53");
  assert.match(txt(w.document.querySelector("[data-lb-board] .lb-total.k-broken")), /10/, "추세 이탈 10");
  assert.match(T(w, "[data-lb-board] .lb-expr"), /GOLD3 && C <= MA5 && C >= MA10/, "기본 수식 표시");
  const allRows = $$(w, "[data-lb-board] .lb-brow[data-lb-row]");
  assert.strictEqual(allRows.length, fixture.items.length, "전체 검색 종목 행 수 = entry items");
  const passCount = Number(T(w, "[data-lb-board] .lb-listhead .acc"));
  assert.strictEqual(passCount, 2, "기본 수식 통과 2종목 (라온시큐어·유니온)");
  assert.match(txt(allRows[0]), /라온시큐어|유니온/, "통과 종목이 맨 위");
  assert.ok(allRows[0].querySelector(".lb-mk.yes"), "수식 통과 ✓");
  assert.ok($$(w, "[data-lb-board] .lb-brow.lb-bhead span").length === 5, "표 머리 5칸");

  // 통과만 보기
  w.document.querySelector("[data-lb-only]").click();
  await waitFor(w, (win) => win.document.querySelectorAll("[data-lb-board] .lb-brow[data-lb-row]").length === 2);
  assert.strictEqual($$(w, "[data-lb-board] .lb-brow[data-lb-row]").length, 2, "통과만 보기 → 2종목");
  assert.strictEqual(w.document.querySelector("[data-lb-only]").getAttribute("aria-pressed"), "true");
  w.document.querySelector("[data-lb-only]").click();
  await waitFor(w, (win) => win.document.querySelectorAll("[data-lb-board] .lb-brow[data-lb-row]").length === fixture.items.length);

  // 행 → 판정 근거 모달
  w.document.querySelector("[data-lb-board] .lb-brow[data-lb-row]").click();
  assert.ok(w.document.querySelector("[data-lb-modal] .lb-modal"), "행 모달 열림");
  const rowModal = T(w, "[data-lb-modal] .lb-modal");
  for (const k of ["황금봉", "3선 위", "5·10선 눌림", "최저 RSI (최근 5봉)", "주땡이", "스토캐스틱 상향 교차", "MACD 상향 교차", "노란신호 (자체 근사)", "내 수식"]) {
    assert.ok(rowModal.includes(k), "행 근거 항목: " + k);
  }
  w.document.querySelector("[data-lb-modal] [data-lb-close]").click();
  assert.strictEqual(w.document.querySelector("[data-lb-modal]"), null, "모달 닫힘");

  // 교차까지 비교 모달
  w.document.querySelector("[data-lb-compare]").click();
  const cmp = w.document.querySelector("[data-lb-modal] .lb-modal");
  assert.ok(cmp, "비교 모달 열림");
  const heads = $$(w, "[data-lb-modal] .lb-cmp thead th").map(txt);
  assert.ok(heads.length >= 2 && heads.length <= 4, "조건 + 홈 후보 열: " + heads.join(" / "));
  assert.strictEqual(heads[0], "조건");
  const rowLabels = $$(w, "[data-lb-modal] .lb-cmp tbody th").map(txt);
  for (const k of ["황금봉", "3선 위", "5·10 눌림", "최저 RSI", "주땡이 (≤14)", "스토캐스틱 교차", "MACD 교차", "노란신호", "내 수식"]) {
    assert.ok(rowLabels.includes(k), "비교 행: " + k);
  }
  assert.match(T(w, "[data-lb-modal] .lb-modal"), /미확인|✓|×/, "값 또는 미확인 표기");
  assert.match(T(w, "[data-lb-modal] .lb-modal"), /자체 근사/);
  w.document.querySelector("[data-lb-modal] [data-lb-close]").click();

  // ---------- 새로 불러와도 보드형 유지 ----------
  assert.strictEqual(w.localStorage.getItem("km-home-view-v62"), "board");

  // ---------- #/formula — 수식 카드 + 복기 노트 ----------
  w.location.hash = "#/formula";
  await waitFor(w, (win) => !!win.document.querySelector("[data-lb-formula]") && !!win.document.querySelector("#formula-view .fr-review"));
  await sleep(150);
  assert.strictEqual(errors.length, 0, "formula 화면 오류 0: " + errors.join(" / "));
  const ta = w.document.querySelector("[data-lb-expr-input]");
  assert.ok(ta, "수식 입력창");
  assert.strictEqual(ta.value, "GOLD3 && C <= MA5 && C >= MA10", "기본 수식이 입력창에");
  assert.match(T(w, "[data-lb-feedback]"), /오늘의 후보 \d종목/, "미리보기 대상은 오늘의 후보");
  assert.match(T(w, "[data-lb-feedback]"), /\d+ \/ \d+ 통과/);
  assert.ok(ta.maxLength === 260 || ta.getAttribute("maxlength") === "260", "최대 260자");

  // 잘못된 수식 → 한국어 오류 + 적용 중 수식 유지
  ta.value = "VWAP > 100";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.match(T(w, "[data-lb-feedback]"), /2단계에서 지원/);
  assert.match(T(w, "[data-lb-feedback]"), /적용 중인 수식은 그대로 유지/);
  ta.value = "C > ";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.match(T(w, "[data-lb-feedback]"), /뒤에 변수나 숫자|연산자/);
  ta.value = "FOO > 1";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.match(T(w, "[data-lb-feedback]"), /"FOO"라는 변수는 없어요/);

  // 연산자 칩 삽입
  ta.value = "GOLD3";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  const andChip = $$(w, "[data-lb-token]").find((b) => b.textContent.trim() === "AND");
  assert.ok(andChip, "AND 칩");
  ta.setSelectionRange(5, 5);
  andChip.click();
  assert.match(ta.value, /GOLD3\s+AND\s+$/, "칩이 커서 자리에 들어감");
  const varChip = $$(w, "[data-lb-token]").find((b) => b.textContent.trim() === "YELLOW");
  assert.ok(varChip, "변수 칩 YELLOW");
  varChip.click();
  assert.match(ta.value, /YELLOW/, "변수 칩 삽입");
  assert.match(T(w, "[data-lb-feedback]"), /\d+ \/ \d+ 통과/, "유효한 식이 되면 미리보기");

  // 저장 (빈 이름 → 오류 표시 확인용: 잘못된 식)
  ta.value = "VWAP > 1";
  w.document.querySelector("[data-lb-save]").click();
  assert.match(T(w, "[data-lb-err]"), /2단계에서 지원/, "저장 시 오류 표시");
  assert.strictEqual(JSON.parse(w.localStorage.getItem("km-formula-v62") || "null")?.saved?.length || 0, 0, "잘못된 식은 저장 안 됨");

  // 올바른 식 + 이름 → 저장하고 적용
  ta.value = "GOLD3 && YELLOW";
  w.document.querySelector("[data-lb-name]").value = "노란신호 겹침";
  w.document.querySelector("[data-lb-save]").click();
  await waitFor(w, (win) => !!win.document.querySelector("[data-lb-apply]"));
  await sleep(120);
  assert.match(T(w, "[data-lb-feedback]"), /지금 적용 중인 수식입니다/, "적용 직후 문구");
  assert.match(T(w, "[data-lb-formula] .lb-saved"), /노란신호 겹침/, "저장 목록에 표시");
  assert.match(T(w, "[data-lb-formula] .lb-saved"), /1 \/ 20/);
  assert.match(T(w, "[data-lb-formula] .lb-ok"), /노란신호 겹침/);
  const savedStore = JSON.parse(w.localStorage.getItem("km-formula-v62"));
  assert.strictEqual(savedStore.saved.length, 1);
  assert.strictEqual(savedStore.active, "GOLD3 && YELLOW");
  assert.strictEqual(w.localStorage.getItem("km-mycond-v1"), null, "기존 조건 저장 키와 충돌 없음");

  // 기본값 버튼 → 기본 수식 복귀
  w.document.querySelector("[data-lb-reset]").click();
  await waitFor(w, (win) => (win.document.querySelector("[data-lb-expr-input]")?.value || "") === L.DEFAULT_EXPR);
  assert.strictEqual(w.document.querySelector("[data-lb-expr-input]").value, L.DEFAULT_EXPR);
  assert.strictEqual(JSON.parse(w.localStorage.getItem("km-formula-v62")).saved.length, 1, "저장 목록은 그대로");

  // 저장한 수식 적용 → 다시 GOLD3 && YELLOW
  w.document.querySelector("[data-lb-apply]").click();
  await waitFor(w, (win) => (win.document.querySelector("[data-lb-expr-input]")?.value || "") === "GOLD3 && YELLOW");
  assert.strictEqual(w.document.querySelector("[data-lb-expr-input]").value, "GOLD3 && YELLOW");

  // 예시 수식 칩 → 입력창에 들어감
  const preset = $$(w, "[data-lb-preset]").find((b) => /네 조건 모두/.test(b.textContent));
  assert.ok(preset, "네 조건 모두 예시");
  preset.click();
  assert.strictEqual(w.document.querySelector("[data-lb-expr-input]").value, "GOLD3 && C <= MA5 && C >= MA10 && RMIN <= 14 && YELLOW");
  assert.match(T(w, "[data-lb-feedback]"), /미리보기입니다/);

  // 저장한 수식 삭제
  w.document.querySelector("[data-lb-del]").click();
  await waitFor(w, (win) => !win.document.querySelector("[data-lb-del]"));
  assert.strictEqual(JSON.parse(w.localStorage.getItem("km-formula-v62")).saved.length, 0, "삭제됨");

  // 입력창을 기본 수식으로 되돌린 뒤 복기 노트를 기록한다 (노트에는 입력창의 수식이 저장된다)
  w.document.querySelector("[data-lb-reset]").click();
  await waitFor(w, (win) => (win.document.querySelector("[data-lb-expr-input]")?.value || "") === L.DEFAULT_EXPR);

  // ---------- 복기 노트 ----------
  const noteIn = w.document.querySelector("[data-lb-note-input]");
  assert.ok(noteIn, "복기 노트 입력창");
  assert.match(T(w, "[data-lb-notes]"), /0 \/ 80/);
  // 빈 내용 → 오류
  w.document.querySelector("[data-lb-note-add]").click();
  assert.match(T(w, "[data-lb-note-err]"), /복기할 내용을 적어 주세요/);
  noteIn.value = "라온시큐어 5·10 눌림 보며 기다렸다. 거래대금 확인 필요.";
  w.document.querySelector("[data-lb-note-add]").click();
  await waitFor(w, (win) => !!win.document.querySelector("[data-lb-note]"));
  assert.match(T(w, "[data-lb-notes]"), /1 \/ 80/);
  assert.match(T(w, "[data-lb-note]"), /라온시큐어 5·10 눌림 보며 기다렸다/);
  assert.ok(w.document.querySelector("[data-lb-note] .lb-expr").textContent.includes("GOLD3 && C <= MA5 && C >= MA10"), "기록 당시 수식 저장");
  const noteStore = JSON.parse(w.localStorage.getItem("km-review-notes-v62"));
  assert.strictEqual(noteStore.notes.length, 1);
  assert.match(noteStore.notes[0].at, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.match(noteStore.notes[0].summary, /통과/, "통과 요약 저장");

  // 다른 수식으로 바꾼 뒤 → 기록 당시 수식 불러오기
  const ta2 = w.document.querySelector("[data-lb-expr-input]");
  ta2.value = "RMIN <= 14";
  w.document.querySelector("[data-lb-name]").value = "";
  w.document.querySelector("[data-lb-save]").click();
  await waitFor(w, (win) => (win.document.querySelector("[data-lb-expr-input]")?.value || "") === "RMIN <= 14");
  w.document.querySelector("[data-lb-note-load]").click();
  await waitFor(w, (win) => (win.document.querySelector("[data-lb-expr-input]")?.value || "") === "GOLD3 && C <= MA5 && C >= MA10");
  assert.strictEqual(w.document.querySelector("[data-lb-expr-input]").value, "GOLD3 && C <= MA5 && C >= MA10", "기록 당시 수식 복원");
  assert.match(T(w, "[data-lb-formula] .lb-ok"), /노트의 수식을 불러왔어요/);

  // 노트 삭제
  w.document.querySelector("[data-lb-note-del]").click();
  await waitFor(w, (win) => !win.document.querySelector("[data-lb-note]"));
  assert.strictEqual(JSON.parse(w.localStorage.getItem("km-review-notes-v62")).notes.length, 0);

  // ---------- 헤더 워치 미리보기 모달 ----------
  const wp = w.document.querySelector("#watch-preview");
  assert.ok(wp, "헤더 워치 버튼");
  wp.click();
  await waitFor(w, (win) => !!win.document.querySelector("[data-lb-modal] .lb-bezel"));
  const wm = T(w, "[data-lb-modal] .lb-modal");
  assert.match(wm, /워치 알림 미리보기/);
  assert.match(wm, /화면 미리보기 · 체험용입니다/, "체험용 안내");
  assert.match(wm, /실제 진동·푸시 알림은 발송되지 않고/);
  const prefs = $$(w, "[data-lb-modal] [data-lb-pref]");
  assert.deepStrictEqual(prefs.map((c) => c.getAttribute("data-lb-pref")), ["firstPass", "confirm", "exit"], "알림 순간 토글 3종");
  assert.ok(wm.includes("내 수식 처음 통과") && wm.includes("추가 신호 확정") && wm.includes("관찰 종료선 이탈"));
  assert.deepStrictEqual(prefs.map((c) => c.checked), [false, true, true], "기본 토글");

  // 토글 → 저장 + 베젤 다시 그림
  prefs[0].checked = true;
  prefs[0].dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(80);
  assert.deepStrictEqual(JSON.parse(w.localStorage.getItem("km-watch-preview-v62")).prefs, { firstPass: true, confirm: true, exit: true });
  assert.ok(w.document.querySelector("[data-lb-modal] .lb-bezel"), "토글 뒤에도 베젤 유지");
  // 종료 알림 끄기
  const p2 = $$(w, "[data-lb-modal] [data-lb-pref]");
  p2[2].checked = false;
  p2[2].dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(80);
  assert.deepStrictEqual(JSON.parse(w.localStorage.getItem("km-watch-preview-v62")).prefs, { firstPass: true, confirm: true, exit: false });
  assert.match(T(w, "[data-lb-modal] .lb-modal"), /지금 자료 미리보기/);
  w.document.querySelector("[data-lb-modal] [data-lb-close]").click();
  await sleep(40);
  assert.strictEqual(w.document.querySelector("[data-lb-modal]"), null, "워치 모달 닫힘");

dom.window.close();
});

test("10-b) jsdom UI — 보기 방식·수식이 저장된 상태로 다시 열면 보드형 + 내 수식으로 시작", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const b = bootWithStorage("#/", { "km-home-view-v62": "board", "km-formula-v62": JSON.stringify({ v: 1, active: "RMIN <= 14", saved: [{ id: "f1", name: "주땡이", expr: "RMIN <= 14", at: "2027-01-02T03:00:00Z" }] }) });
  await waitFor(b.w, (win) => !!win.document.querySelector("[data-lb-board] .lb-totals"));
  await sleep(150);
  assert.strictEqual(b.errors.length, 0, "오류 0: " + b.errors.join(" / "));
  assert.ok(b.w.document.querySelector("[data-lb-board]"), "보드형으로 바로 시작");
  assert.match(T(b.w, "[data-lb-board] .lb-expr"), /RMIN <= 14/, "저장된 내 수식 사용");
  assert.match(T(b.w, "[data-lb-board] .lb-tag"), /내 수식/);
  assert.strictEqual(Number(T(b.w, "[data-lb-board] .lb-listhead .acc")), 0, "RMIN <= 14 통과 0종목 (fixture)");
  // 워치 토글도 저장값으로 시작
  b.w.document.querySelector("#watch-preview").click();
  await sleep(60);
  assert.ok(b.w.document.querySelector("[data-lb-modal] .lb-bezel"), "워치 모달 베젤");
  b.w.document.querySelector("[data-lb-modal] [data-lb-close]").click();
  // 자료가 거의 없는 종목만 비교하면 값이 없는 항목은 글자 그대로 「미확인」
  b.w.KM_LAB.openCompareModal({ entry: { as_of: "2026-12-30T20:12:32+09:00" }, candidates: [{ code: "999999", name: "자료없음", price: 1000 }] });
  const cmpText = T(b.w, "[data-lb-modal] .lb-cmp");
  assert.match(cmpText, /자료없음/);
  assert.match(cmpText, /미확인/, "값이 없는 항목은 미확인 글자로");
  assert.match(T(b.w, "[data-lb-modal] .lb-modal"), /내 수식/);
  b.dom.window.close();
});
function bootWithStorage(hash, initial) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => { const m = String((e && e.stack) || e); if (/Could not load script|Not implemented/i.test(m)) return; errors.push("jsdomError: " + m.split("\n").slice(0, 2).join(" | ")); });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  const dom = new JSDOM(html, { url: "https://kingtaewook.github.io/k-market/" + hash, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  for (const [k, v] of Object.entries(initial)) w.localStorage.setItem(k, v);
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.alert = () => {}; w.confirm = () => true;
  const fr = JSON.parse(fs.readFileSync(path.join(dataDir, "formula_review.json"), "utf8"));
  const over = { "entry.json": fixture, "formula_review.json": fr, "warnings.json": { w: {} }, "golden.json": { rows: [] }, "market_all.json": { as_of: "2026-12-29", fields: ["close", "chg", "amount", "last_date"], rows: {} } };
  w.fetch = async (url) => {
    const m = String(url).match(/(?:^|\/)data\/([^?]+)/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      if (Object.prototype.hasOwnProperty.call(over, name)) { const body = JSON.stringify(over[name]); return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body }; }
      const f = path.join(dataDir, name);
      if (fs.existsSync(f)) { const t = fs.readFileSync(f, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; }
    }
    return { ok: false, status: 404, json: async () => null, text: async () => "" };
  };
  w.addEventListener("error", (e) => errors.push("window error: " + (e.message || e.error)));
  w.eval(cfgJs); w.eval(condJs); w.eval(frJs); w.eval(labSrc); w.eval(appJs);
  return { dom, w, errors };
}
