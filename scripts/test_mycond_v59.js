/* K-Market v59 「내 조건으로 좁히기」 테스트 — 판정 모듈(assets/conditions.js) 단위 + jsdom UI 스모크
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node scripts/test_mycond_v59.js
 *
 * 1) 모듈 단위 — 2026-12-30 10:35 저장 스냅샷(fixtures/entry_20261230_1035.json) 3종목 기준
 *    라온시큐어: 황금봉 3.27배 · 3선 위 O · 5·10 눌림 O · 최저 RSI 31.7 · 주땡이 X · 스토 O · MACD X · 노란신호 X
 *    한컴위드  : 황금봉 13.72배 · 3선 위 X · 5·10 눌림 X · 최저 RSI 37.6 · 주땡이 X · 스토 O · MACD X · 노란신호 X
 *    현대해상  : 황금봉 6.12배 · 3선 위 X · 5·10 눌림 X · 최저 RSI 38.5 · 주땡이 X · 스토 O · MACD X · 노란신호 X
 *    조건 조합: 전체 해제 → 3종목 · 황금봉 3선 위 + 눌림 → 1종목 · 주땡이 추가 → 0종목 · 노란신호 추가 → 0종목
 * 2) localStorage 저장·복원, 잠정(미완성 봉) 분리, 미확인 처리, 위험(20일선 이탈)
 * 3) jsdom UI — 홈: 요약 5칸 · 체크박스 4개 · 즉시 필터 · 0종목 표시 · 비교표 · 탈락 이유 분석 · 확장 스텁 · 새로고침 유지
 */
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { JSDOM, VirtualConsole } = require("jsdom");

const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, "data");
const fixturePath = path.join(__dirname, "fixtures", "entry_20261230_1035.json");
const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

let passed = 0;
const check = (cond, msg) => { assert.ok(cond, msg); passed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ 1) 모듈 단위 (localStorage 스텁)
const store = {};
globalThis.localStorage = {
  getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
const C = require("../assets/conditions.js");

function run() {
  // 기본값 — 황금봉 3선 위 ON · 5·10 눌림 ON · 주땡이 OFF · 노란신호 OFF
  delete store[C.STORAGE_KEY];
  const def = C.load();
  check(def.active.gold3 === true && def.active.pull510 === true && def.active.orange === false && def.active.yellow === false, "기본 조건: gold3·pull510 ON / orange·yellow OFF");
  check(C.activeDefs.length === 4 && C.todoDefs.length === 11, "활성 조건 4개 · 미구현 확장 조건 11개 스텁");
  check(C.todoDefs.every((t) => t.label && t.note), "미구현 조건마다 이름·사유");
  check(/노란신호는 음봉의달인 원본 수식이 확인되지 않았으므로 K-Market 자체 근사 기준/.test(fs.readFileSync(path.join(root, "assets/app.js"), "utf8")), "노란신호 근사 기준 문구가 화면 코드에 명시");

  const ctx = { asOf: fixture.as_of, closed: fixture.closed };
  const fx = (name) => fixture.items.find((it) => it.name === name);
  const raon = fx("라온시큐어"), hancom = fx("한컴위드"), hyundai = fx("현대해상");
  check(raon && hancom && hyundai, "fixture 3종목 존재 (10:35 스냅샷)");

  // --- 종목별 판정 (브리프 테스트 사례)
  const er = C.evaluateItem(raon, def, ctx);
  check(Math.abs(er.checks.gold3.vx - 3.27) < 1e-9 && er.checks.gold3.occurred && er.checks.gold3.above === true, "라온시큐어: 황금봉 3.27배 · 3선 위 O");
  check(er.checks.gold3.state === "pass", "라온시큐어: 황금봉 3선 위 조건 충족");
  check(er.checks.gold3.date === "2026-12-24" && er.checks.gold3.time === "09:00" && er.checks.gold3.high === 29700 && er.checks.gold3.low === 27100, "라온시큐어: 발생 날짜·시간·고가·저가");
  check(er.checks.pull510.between === true && er.checks.pull510.diff5 === -210 && er.checks.pull510.diff10 === 370 && er.checks.pull510.gap5 === -0.7699 || Math.abs(er.checks.pull510.gap5 - (-210 / 27260 * 100)) < 1e-6, "라온시큐어: 5≥현재가≥10 눌림 O · 가격 차이·이격률");
  check(er.checks.orange.min5 === 31.7 && er.checks.orange.current === 47.7 && er.checks.orange.hit === false, "라온시큐어: 최저 RSI 31.7 · 현재 47.7 · 주땡이 X");
  check(er.checks.yellow.stochCross === true && er.checks.yellow.macdCross === false && er.checks.yellow.state === "fail", "라온시큐어: 스토 O · MACD X · 노란신호 X");
  check(er.matched === true && er.selected.join(",") === "gold3,pull510", "라온시큐어: 기본 조건(황금봉 3선 위+눌림) 충족");

  const eh = C.evaluateItem(hancom, def, ctx);
  check(Math.abs(eh.checks.gold3.vx - 13.72) < 1e-9 && eh.checks.gold3.occurred === true && eh.checks.gold3.above === false && eh.checks.gold3.band === "3선 안", "한컴위드: 황금봉 13.72배 · 3선 위 X(3선 안 관통)");
  check(eh.checks.pull510.between === false, "한컴위드: 5·10 눌림 X");
  check(eh.checks.orange.min5 === 37.6 && eh.checks.orange.hit === false, "한컴위드: 최저 RSI 37.6 · 주땡이 X");
  check(eh.checks.yellow.stochCross === true && eh.checks.yellow.macdCross === false && eh.checks.yellow.state === "fail", "한컴위드: 스토 O(이번 봉·미완성) · MACD X · 노란신호 X");
  check(eh.checks.yellow.sProv === true && eh.lastComplete === false, "한컴위드: 스토캐스틱 이번 봉 교차는 미완성 봉 잠정(barComplete 로 as_of 기준 판정)");
  check(eh.matched === false, "한컴위드: 기본 조건 탈락");

  const ey = C.evaluateItem(hyundai, def, ctx);
  check(Math.abs(ey.checks.gold3.vx - 6.12) < 1e-9 && ey.checks.gold3.above === false, "현대해상: 황금봉 6.12배 · 3선 위 X");
  check(ey.checks.pull510.between === false && ey.checks.orange.min5 === 38.5 && ey.checks.orange.hit === false, "현대해상: 5·10 눌림 X · 최저 RSI 38.5 · 주땡이 X");
  check(ey.checks.yellow.stochCross === true && ey.checks.yellow.macdCross === false && ey.checks.yellow.state === "fail", "현대해상: 스토 O · MACD X · 노란신호 X");
  check(ey.matched === false, "현대해상: 기본 조건 탈락");

  // --- 4가지 조건 조합 (홈 후보 3종목 기준)
  const trio = [raon, hancom, hyundai];
  const countWith = (active) => {
    const st = { active: { gold3: false, pull510: false, orange: false, yellow: false, ...active }, params: { ...C.SCHEMA.params } };
    return trio.filter((it) => C.evaluateItem(it, st, ctx).matched).length;
  };
  check(countWith({}) === 3, "조합: 전체 조건 해제 → 3종목");
  check(countWith({ gold3: true, pull510: true }) === 1, "조합: 황금봉 3선 위 + 눌림 → 1종목");
  check(countWith({ gold3: true, pull510: true, orange: true }) === 0, "조합: 주땡이 추가 → 0종목");
  check(countWith({ gold3: true, pull510: true, yellow: true }) === 0, "조합: 노란신호 추가 → 0종목");

  // --- 판단 문장 (탈락 이유 분석)
  const anR = C.analyze(raon, er, { stat: "near" });
  check(/눌림목 관찰 단계/.test(anR.judgment), "라온시큐어 현재 판단: 눌림목 관찰 단계 → " + anR.judgment);
  check(anR.nextChecks.some((x) => /주황땡땡이/.test(x)) && anR.nextChecks.some((x) => /노란신호/.test(x)), "라온시큐어 다음 확인 조건에 주땡이·노란신호");
  check(/20일선\(25,476원\) 아래로 이탈/.test(anR.stopCondition), "라온시큐어 관찰 종료 조건: 20일선 이탈 → " + anR.stopCondition);
  check(C.tradeLabel("near") === "미충족 · 근접 단계" && C.tradeLabel("trigger") === "타점 발사 (충족)", "실제 매매 타점 문구 분리");
  const anH = C.analyze(hancom, eh, { stat: "near" });
  check(/3선 안/.test(anH.judgment), "한컴위드 현재 판단: 3선 안 발생 → " + anH.judgment);

  // --- 잠정(미완성 봉) · 동시/순차 · 미확인 · 위험(20일선 이탈)
  const mk = (extra) => ({
    code: "999999", name: "테스트", price: 10000, rise: 0,
    gold_bar: { date: "2026-12-29", time: "10:00", vx: 4.2, rise: 3.1, high: 10300, low: 9800, close: 10200, above_all: true, in_band: false, pos: "above_all" },
    daily_ma: { ma5: 10100, ma10: 9900, ma20: 9000, below_ma20: false },
    rsi: { value: 20.0, rsi_min: 12.0, min_ago: 2 }, stoch: { cross_ago: 0 }, macd: { cross_ago: 0 },
    last_bar: "202612301000", a_broken: false, ...extra,
  });
  const st4 = { active: { gold3: true, pull510: true, orange: true, yellow: true }, params: { ...C.SCHEMA.params } };
  const prov = C.evaluateItem(mk({}), st4, { asOf: "2026-12-30T10:35:00+09:00" });
  check(prov.checks.yellow.state === "provisional" && prov.checks.yellow.mode === "sync", "노란신호: 미완성 봉 동시 교차 → 잠정(sync)");
  check(prov.matched === false && prov.provisionalOnly === true, "잠정 신호는 충족으로 세지 않고 잠정으로 분리");
  const conf = C.evaluateItem(mk({}), st4, { asOf: "2026-12-30T11:00:00+09:00" });
  check(conf.checks.yellow.state === "pass" && conf.matched === true, "확정 봉이 되면 노란신호 충족 (11:00 이후)");
  const seq = C.evaluateItem(mk({ stoch: { cross_ago: 1 }, macd: { cross_ago: 0 } }), st4, { asOf: "2026-12-30T11:05:00+09:00" });
  check(seq.checks.yellow.mode === "seq" && seq.checks.yellow.state === "fail", "노란신호 v60: 1봉 차이 순차 교차는 제외(확정 충족 아님)");
  const oProvOld = C.evaluateItem(mk({ rsi: { value: 11.0, rsi_min: 11.0 } }), st4, { asOf: "2026-12-30T10:35:00+09:00" });
  check(oProvOld.checks.orange.hit === true && oProvOld.checks.orange.state === "unknown", "주땡이 v60: 최저 RSI ≤14 이지만 min_ago 없는 데이터 · 미완성 봉이면 마감 미확인");
  const oProvOld2 = C.evaluateItem(mk({ rsi: { value: 11.0, rsi_min: 11.0 } }), st4, { asOf: "2026-12-30T11:10:00+09:00" });
  check(oProvOld2.checks.orange.hit === true && oProvOld2.checks.orange.state === "pass", "주땡이: min_ago 없는 데이터도 마감된 봉이면 충족");
  const oProv = C.evalOrange(mk({ rsi: { value: 11.0, rsi_min: 11.0, min_ago: 0 } }), { ...C.SCHEMA.params }, false);
  check(oProv.state === "provisional" && oProv.provisional === true, "주땡이: 최저 RSI(min_ago 0)가 미완성 마지막 봉이면 잠정");
  const oConf = C.evalOrange({ rsi: { value: 11.0, rsi_min: 11.0, min_ago: 0 } }, { ...C.SCHEMA.params }, true);
  check(oConf.state === "pass", "주땡이: 봉이 확정되면 충족");
  const unknown = C.evaluateItem({ code: "888888", name: "자료없음", price: 100 }, st4, { asOf: "2026-12-30T10:35:00+09:00" });
  check(["gold3", "pull510", "orange", "yellow"].every((k) => unknown.checks[k].state === "unknown" && unknown.checks[k].mark === "미확인"), "데이터 없음 → 미확인");
  const danger = C.evaluateItem(mk({ price: 9200, daily_ma: { ma5: 9500, ma10: 9100, ma20: 9400, below_ma20: true } }), st4, { asOf: "2026-12-30T11:05:00+09:00" });
  check(danger.checks.pull510.between === true && danger.checks.pull510.danger === true && /20일선 이탈/.test(danger.checks.pull510.dangerText), "눌림 충족이어도 20일선 이탈은 위험으로 별도 표시");
  const anD = C.analyze(mk({}), danger, { stat: "broken" });
  check(/추세 이탈/.test(anD.judgment), "20일선 이탈 종목 현재 판단 = 추세 이탈");
  check(C.barComplete("202612301000", "2026-12-30T10:35:00+09:00") === false && C.barComplete("202612301000", "2026-12-30T11:00:00+09:00") === true, "barComplete: 10시 봉은 11:00에 완성");
  check(C.barComplete("202612301500", "2026-12-30T15:29:00+09:00") === false && C.barComplete("202612301500", "2026-12-30T15:30:00+09:00") === true, "barComplete: 15시 봉은 15:30에 완성");

  // --- localStorage 저장·복원
  C.setActive("orange", true);
  const sv = JSON.parse(store[C.STORAGE_KEY]);
  check(sv.v === 1 && sv.active.orange === true && sv.params.orange_rsi_max === 14, "localStorage km-mycond-v1 저장 (orange ON · params 스키마)");
  const loaded = C.load();
  check(loaded.active.orange === true && loaded.active.gold3 === true, "저장값 다시 읽기");
  C.resetActive();
  check(C.load().active.orange === false && C.load().active.gold3 === true, "기본값 되돌리기");
  const f = C.saveFormula("테스트식", { active: { gold3: true, pull510: false, orange: true, yellow: false }, params: { ...C.SCHEMA.params, orange_rsi_max: 10 }, saved: [] });
  check(f.name === "테스트식" && C.load().saved.length === 1, "나만의 검색식 저장 API");
  C.setParam("orange_rsi_max", 10);
  check(C.load().params.orange_rsi_max === 10, "기준값(params) 변경 저장");
  C.resetActive();
  store[C.STORAGE_KEY] = JSON.stringify({ ...C.defaults(), saved: [] });

  console.log("[모듈] 판정·조합·잠정·저장소 단위 테스트 통과 (" + passed + " checks)");
}

// ------------------------------------------------------------ 2) jsdom UI
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const cfg = fs.readFileSync(path.join(root, "assets/config.js"), "utf8");
const condJs = fs.readFileSync(path.join(root, "assets/conditions.js"), "utf8");
const frJs = fs.readFileSync(path.join(root, "assets/formula-review.js"), "utf8");
const app = fs.readFileSync(path.join(root, "assets/app.js"), "utf8");
const css = fs.readFileSync(path.join(root, "assets/style.css"), "utf8");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");

function boot(hash, overrides = {}, preset = null) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const m = String((e && e.stack) || e);
    if (/Could not load script|Not implemented/i.test(m)) return;
    errors.push("jsdomError: " + m.split("\n").slice(0, 3).join(" | "));
  });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  process.on("unhandledRejection", (e) => errors.push("unhandledRejection: " + String((e && e.stack) || e)));
  const dom = new JSDOM(html, { url: "https://kingtaewook.github.io/k-market/" + hash, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.alert = () => {};
  w.fetch = async (url) => {
    const m = String(url).match(/(?:^|\/)data\/([^?]+)/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      if (Object.prototype.hasOwnProperty.call(overrides, name)) {
        const body = JSON.stringify(overrides[name]);
        return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body };
      }
      const f = path.join(dataDir, name);
      if (fs.existsSync(f)) { const txt = fs.readFileSync(f, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(txt), text: async () => txt }; }
    }
    return { ok: false, status: 404, json: async () => null, text: async () => "" };
  };
  w.addEventListener("error", (e) => errors.push("window error: " + (e.message || e.error)));
  w.eval(cfg);
  w.eval(condJs);
  w.eval(frJs);
  if (preset) for (const [k, v] of Object.entries(preset)) w.localStorage.setItem(k, v);
  w.eval(app);
  return { dom, w, errors };
}
async function waitFor(w, pred, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const t = w.document.getElementById("app").textContent.replace(/\s+/g, " ");
    if (t && !t.includes("불러오는 중") && (!pred || pred(w))) return true;
    await sleep(40);
  }
  return false;
}
const T = (w, sel) => w.document.querySelector(sel)?.textContent.replace(/\s+/g, " ").trim() || "";
const $$ = (w, sel) => Array.from(w.document.querySelectorAll(sel));
const clickChk = async (w, id, on) => {
  const el = w.document.querySelector(`[data-mc-cond="${id}"]`);
  assert.ok(el, "checkbox " + id);
  if (el.checked !== on) {
    el.checked = on;
    el.dispatchEvent(new w.Event("change", { bubbles: true }));
    await sleep(220);
  }
  await sleep(80);
};

async function ui() {
  // ---------- 정적 ----------
  check(/\?v=60/.test(html) && /assets\/conditions\.js\?v=60/.test(html), "index.html v60 · conditions.js 로드");
  check(/CACHE = "kmarket-v60"/.test(sw) && /assets\/conditions\.js\?v=60/.test(sw), "sw.js 캐시 kmarket-v60 · conditions.js 포함");
  check(/assets\/conditions\.js\?v=60[\s\S]{0,120}assets\/formula-review\.js\?v=60[\s\S]{0,120}assets\/app\.js\?v=60/.test(html), "conditions.js → formula-review.js → app.js 순서 로드");
  check(css.includes(".mc-stats") && css.includes(".mc-tbl") && css.includes(".mc-why"), "style.css v59 스타일");

  // ---------- 10:35 스냅샷 (3종목 고정) ----------
  const { w, errors, dom } = boot("#/", { "entry.json": fixture });
  await waitFor(w, (win) => !!win.document.querySelector("#home-cands .mc-conds"));
  await sleep(120);
  check(errors.length === 0, "홈 부팅 오류 0: " + errors.join(" / "));

  // 요약 5칸
  const tiles = $$(w, "#mc-stats .mc-stat").map((e) => e.textContent.replace(/\s+/g, " ").trim());
  check(tiles.length === 5, "상단 요약 5칸: " + tiles.join(" | "));
  check(/전체 검색\s*84\s*종목/.test(tiles[0]), "전체 검색 종목 수 84: " + tiles[0]);
  check(/타점 충족\s*0\s*종목/.test(tiles[1]), "타점 충족 0종목: " + tiles[1]);
  check(/타점 근접\s*21\s*종목/.test(tiles[2]), "타점 근접 21종목: " + tiles[2]);
  check(/눌림 대기\s*53\s*종목/.test(tiles[3]), "눌림 대기 53종목: " + tiles[3]);
  check(/추세 이탈\s*10\s*종목/.test(tiles[4]), "추세 이탈 10종목: " + tiles[4]);

  // 체크박스 4개 기본값
  const chks = $$(w, "[data-mc-cond]");
  check(chks.length === 4, "조건 체크박스 4개");
  const stateOf = () => Object.fromEntries(chks.map((c) => [c.dataset.mcCond, c.checked]));
  const s0 = stateOf();
  check(s0.gold3 === true && s0.pull510 === true && s0.orange === false && s0.yellow === false, "기본 체크: gold3·pull510 ON / orange·yellow OFF → " + JSON.stringify(s0));
  const lab = $$(w, ".mc-chk").map((l) => l.textContent.trim());
  check(lab.join("|") === "황금봉 3선 위 발생|5일선과 10일선 사이 눌림|주황땡땡이 발생|노란신호 발생", "체크박스 라벨: " + lab.join(" / "));

  // 기본 상태 (황금봉 3선 위 + 눌림) → 1종목 라온시큐어
  check(T(w, "#cand-count") === "1" && T(w, "#mc-match-count") === "1종목", "기본 조건 충족 1종목: count=" + T(w, "#cand-count") + " / " + T(w, "#mc-match-count"));
  let rows = $$(w, "#home-cands .hc-row").map((r) => r.dataset.code);
  check(rows.length === 1 && rows[0] === "042510", "기본 필터 결과 = 라온시큐어 1종목: " + rows.join(","));

  // 종목 비교표 (3종목 고정 · 실데이터)
  const trs = $$(w, "#mc-compare tbody tr");
  check(trs.length === 3, "비교표 3줄: " + trs.length);
  const heads = $$(w, "#mc-compare thead th").map((t) => t.textContent.replace(/\s+/g, ""));
  check(heads.join("|") === "종목|황금봉(배수)|3선위|5·10눌림|최저RSI|주땡이(≤14)|스토캐스틱|MACD|노란신호(근사)|선택조건", "비교표 항목 순서: " + heads.join("|"));
  const rowOf = (code) => trs.find((tr) => tr.dataset.code === code);
  const cellTxt = (code, i) => Array.from(rowOf(code).querySelectorAll("td")).map((td) => td.textContent.replace(/\s+/g, " ").trim())[i];
  // 라온시큐어: 3.27배 | O | O | 31.7 | X | O 1봉 전 | X | X | 충족
  check(/^3\.27배\s*12\/24 09:00$/.test(cellTxt("042510", 0)), "라온시큐어 황금봉 셀: " + cellTxt("042510", 0));
  check(cellTxt("042510", 1) === "O" && cellTxt("042510", 2) === "O", "라온시큐어 3선 위 O · 눌림 O: " + cellTxt("042510", 1) + "/" + cellTxt("042510", 2));
  check(/^31\.7/.test(cellTxt("042510", 3)) && cellTxt("042510", 4) === "X", "라온시큐어 최저 RSI 31.7 · 주땡이 X: " + cellTxt("042510", 3) + "/" + cellTxt("042510", 4));
  check(/^O/.test(cellTxt("042510", 5)) && cellTxt("042510", 6) === "X" && cellTxt("042510", 7) === "X", "라온시큐어 스토 O · MACD X · 노란신호 X: " + [cellTxt("042510", 5), cellTxt("042510", 6), cellTxt("042510", 7)].join(" / "));
  check(rowOf("042510").querySelector(".mc-verdict")?.textContent.trim() === "충족", "라온시큐어 선택 조건 충족");
  // 한컴위드: 13.72배 | X(3선 안) | X | 37.6 | X | O(잠정) | X | X | 탈락
  check(/^13\.72배/.test(cellTxt("054920", 0)) && cellTxt("054920", 1) === "X3선 안" && cellTxt("054920", 2) === "X", "한컴위드 13.72배 · 3선 위 X · 눌림 X: " + [cellTxt("054920", 0), cellTxt("054920", 1), cellTxt("054920", 2)].join(" / "));
  check(/^37\.6/.test(cellTxt("054920", 3)) && cellTxt("054920", 4) === "X", "한컴위드 최저 RSI 37.6 · 주땡이 X: " + cellTxt("054920", 3));
  check(/^O/.test(cellTxt("054920", 5)) && cellTxt("054920", 6) === "X" && cellTxt("054920", 7) === "X", "한컴위드 스토 O · MACD X · 노란신호 X: " + cellTxt("054920", 5));
  check(rowOf("054920").querySelector(".mc-verdict")?.textContent.trim() === "탈락", "한컴위드 탈락");
  // 현대해상: 6.12배 | X | X | 38.5 | X | O | X | X | 탈락
  check(/^6\.12배/.test(cellTxt("001450", 0)) && cellTxt("001450", 1) === "X3선 안" && cellTxt("001450", 2) === "X", "현대해상 6.12배 · 3선 위 X · 눌림 X: " + [cellTxt("001450", 1), cellTxt("001450", 2)].join(" / "));
  check(/^38\.5/.test(cellTxt("001450", 3)) && cellTxt("001450", 4) === "X" && cellTxt("001450", 7) === "X", "현대해상 최저 RSI 38.5 · 주땡이 X · 노란신호 X");
  check(rowOf("001450").querySelector(".mc-verdict")?.textContent.trim() === "탈락", "현대해상 탈락");
  // 상태 색 클래스 (충족 초록 · 미충족 회색 · 미확인)
  check(rowOf("042510").children[1].classList.contains("ok") && rowOf("042510").children[2].classList.contains("ok") && rowOf("042510").children[3].classList.contains("ok"), "충족 셀 ok 클래스(초록)");
  check(rowOf("054920").children[2].classList.contains("no") && rowOf("054920").children[3].classList.contains("no"), "미충족 셀 no 클래스(회색)");
  check(/\.mc-td\.ok b \{ color: var\(--good-ink\); \}/.test(css) && /\.mc-td\.no b \{ color: var\(--ink-3\); \}/.test(css) && /\.mc-td\.danger/.test(css), "CSS: 충족 초록 · 미충족 회색 · 위험 빨강 규칙");

  // 탈락 이유 분석
  const whys = $$(w, "#mc-why .mc-why");
  check(whys.length === 3, "탈락 이유 분석 카드 3개");
  const whyR = whys.find((x) => x.dataset.code === "042510").textContent.replace(/\s+/g, " ");
  check(/선택 검색 조건: 충족/.test(whyR) && /실제 매매 타점: 미충족 · 근접 단계/.test(whyR), "라온시큐어: 선택 조건 충족 · 실제 매매 타점 미충족 분리 표시");
  check(/✓/.test(whyR) && /✗/.test(whyR) && !/✓ 잠정/.test(whyR), "라온시큐어: ✓(충족)/✗(미충족) 표시 · 확정 봉이라 잠정 없음");
  check(/황금봉 12\/24 09:00 · 거래량 3\.27배 · 고가 29,700 \/ 저가 27,100/.test(whyR), "라온시큐어: 황금봉 발생 시각·거래량 배수·고가·저가 표시");
  check(/당시 일봉 5·10·20선 위/.test(whyR), "라온시큐어: 3선 위 발생 표시");
  check(/현재 판단/.test(whyR) && /눌림목 관찰 단계/.test(whyR), "라온시큐어 현재 판단");
  check(/다음 확인 조건/.test(whyR) && /주황땡땡이/.test(whyR) && /노란신호/.test(whyR), "라온시큐어 다음 확인 조건");
  check(/관찰 종료 조건/.test(whyR) && /60분봉 확정 종가가 일봉 20일선\(25,476원\) 아래로 이탈/.test(whyR), "라온시큐어 관찰 종료 조건");
  const whyH = whys.find((x) => x.dataset.code === "054920").textContent.replace(/\s+/g, " ");
  check(/선택 검색 조건: 탈락/.test(whyH) && /3선 안 — 3선 위 아님/.test(whyH), "한컴위드 탈락 이유: 3선 안 발생");
  check(/✓ 잠정/.test(whyH) && /이번 봉 \(미완성·잠정\)/.test(whyH), "한컴위드: 미완성 10시 봉 스토캐스틱 교차는 잠정으로 분리 표시");
  const cardTxt = T(w, "#mc-card");
  check(/노란신호는 음봉의달인 원본 수식이 확인되지 않았으므로 K-Market 자체 근사 기준/.test(cardTxt), "노란신호 근사 기준 화면 명시");
  check($$(w, "#mc-todo .mc-todo-i").length === 11 && /피보나치 128/.test(T(w, "#mc-todo")) && /미구현/.test(T(w, "#mc-todo")), "확장 예정 조건 11개 미구현 스텁 표시");
  check($$(w, "#mc-todo .mc-todo-i input").length === 0, "미구현 조건은 선택 불가(스텁)");

  // ---------- 조건 ON/OFF 즉시 반영 + localStorage ----------
  await clickChk(w, "gold3", false);
  await clickChk(w, "pull510", false);
  check(T(w, "#mc-match-count") === "3종목" && $$(w, "#home-cands .hc-row").length === 3, "전체 조건 해제 → 3종목: " + T(w, "#mc-match-count"));
  check(JSON.parse(w.localStorage.getItem("km-mycond-v1")).active.gold3 === false, "localStorage 즉시 저장 (gold3 off)");
  await clickChk(w, "gold3", true);
  check(T(w, "#mc-match-count") === "1종목" && $$(w, "#home-cands .hc-row").map((r) => r.dataset.code).join(",") === "042510", "황금봉 3선 위만 → 1종목(라온시큐어)");
  await clickChk(w, "pull510", true);
  check(T(w, "#mc-match-count") === "1종목", "황금봉 3선 위 + 눌림 → 1종목");
  await clickChk(w, "orange", true);
  check(T(w, "#mc-match-count") === "0종목" && T(w, "#cand-count") === "0", "주땡이 추가 → 0종목: " + T(w, "#mc-match-count") + " / count=" + T(w, "#cand-count"));
  check(/$/.test("") && $$(w, "#home-cands .hc-row").length === 0 && /조건 충족 0종목/.test(T(w, "#mc-zero")), "0종목 명확 표시 · 후보 줄 0개");
  check(T(w, "#mc-compare tbody tr[data-code='042510'] .mc-verdict") === "탈락", "비교표 선택 조건 열도 즉시 탈락으로 변경");
  await clickChk(w, "orange", false);
  await clickChk(w, "yellow", true);
  check(T(w, "#mc-match-count") === "0종목", "노란신호 추가 → 0종목");
  const savedAfterYellow = w.localStorage.getItem("km-mycond-v1");
  check(JSON.parse(savedAfterYellow).active.yellow === true && JSON.parse(savedAfterYellow).active.orange === false, "localStorage 저장 상태(yellow ON · orange OFF)");

  // ---------- 새로고침(새 창) 후 localStorage 유지 ----------
  const { w: w2, errors: e2 } = boot("#/", { "entry.json": fixture }, { "km-mycond-v1": savedAfterYellow });
  await waitFor(w2, (win) => !!win.document.querySelector("#home-cands .mc-conds"));
  await sleep(150);
  check(e2.length === 0, "새로고침 부팅 오류 0");
  const st2 = Object.fromEntries($$(w2, "[data-mc-cond]").map((c) => [c.dataset.mcCond, c.checked]));
  check(st2.gold3 === true && st2.pull510 === true && st2.orange === false && st2.yellow === true, "새로고침 후 체크 상태 유지: " + JSON.stringify(st2));
  check(T(w2, "#mc-match-count") === "0종목" && /조건 충족 0종목/.test(T(w2, "#mc-zero")), "새로고침 후 필터 결과 유지(0종목)");
  // 기본값 버튼
  w2.document.getElementById("mc-reset").dispatchEvent(new w2.MouseEvent("click", { bubbles: true }));
  await sleep(350);
  check(T(w2, "#mc-match-count") === "1종목" && JSON.parse(w2.localStorage.getItem("km-mycond-v1")).active.yellow === false, "기본값 버튼 → 황금봉 3선 위 + 눌림(1종목) 복귀");

  // ---------- 실제 최신 데이터(현재 data/entry.json)로도 동작 ----------
  const liveEntry = JSON.parse(fs.readFileSync(path.join(dataDir, "entry.json"), "utf8"));
  const { w: w3, errors: e3 } = boot("#/", {});
  await waitFor(w3, (win) => !!win.document.querySelector("#home-cands .mc-conds"));
  await sleep(150);
  check(e3.length === 0, "최신 데이터 홈 부팅 오류 0");
  const liveTiles = $$(w3, "#mc-stats .mc-stat").map((e) => e.textContent.replace(/\s+/g, " ").trim());
  const lc = liveEntry.counts || {};
  check(new RegExp("타점 근접\\s*" + lc.near + "\\s*종목").test(liveTiles[2]) && new RegExp("눌림 대기\\s*" + lc.watching + "\\s*종목").test(liveTiles[3]) && new RegExp("추세 이탈\\s*" + lc.broken + "\\s*종목").test(liveTiles[4]), "최신 데이터 요약 값이 entry.json counts 와 일치: " + liveTiles.join(" | "));
  const liveRowCount = $$(w3, "#home-cands .hc-row").length;
  const liveMatched = Number(T(w3, "#cand-count"));
  check(liveMatched === liveRowCount && liveMatched <= 3, "최신 데이터: 조건 충족 수 = 표시 후보 줄 수 (" + liveMatched + ")");
  check($$(w3, "#mc-compare tbody tr").length === 3, "최신 데이터 비교표 3줄");
  dom.window.close(); w2.close(); w3.close();
  console.log("[UI] 홈 조건 필터·비교표·탈락 이유·localStorage 유지 통과 (" + passed + " checks)");
}

try {
  run();
  ui().then(() => { console.log("v59 my-condition tests PASSED (" + passed + " checks)"); process.exit(0); })
    .catch((e) => { console.error("SMOKE_FAIL", e && e.stack || e); process.exit(1); });
} catch (e) { console.error("UNIT_FAIL", e && e.stack || e); process.exit(1); }
