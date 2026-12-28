/* K-Market v55 스모크 테스트 — 주도주 근사 필터 (유추 기반) · jsdom 으로 실제 assets/app.js 를 돌린다.
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node scripts/test_leaders_v55.js
 *
 * 기대값은 data/leaders.json 을 그대로 읽어 계산한다(오늘 데이터에 맞춰 스스로 검증).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { JSDOM, VirtualConsole } = require("jsdom");

const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, "data");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const cfg = fs.readFileSync(path.join(root, "assets/config.js"), "utf8");
const app = fs.readFileSync(path.join(root, "assets/app.js"), "utf8");
const leaders = JSON.parse(fs.readFileSync(path.join(dataDir, "leaders.json"), "utf8"));

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => {
  const m = String((e && e.stack) || e);
  if (/Could not load script|Not implemented/i.test(m)) return;
  errors.push("jsdomError: " + m.split("\n").slice(0, 3).join(" | "));
});
vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
process.on("unhandledRejection", (e) => errors.push("unhandledRejection: " + String((e && e.stack) || e).split("\n").slice(0, 3).join(" | ")));

const dom = new JSDOM(html, { url: "https://kingtaewook.github.io/k-market/#/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
const w = dom.window;
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
w.scrollTo = () => {};
w.HTMLElement.prototype.scrollIntoView = function () {};
w.alert = () => {};
w.fetch = async (url) => {
  const m = String(url).match(/(?:^|\/)data\/([^?]+)/);
  if (m) {
    const f = path.join(dataDir, decodeURIComponent(m[1]));
    if (fs.existsSync(f)) {
      const txt = fs.readFileSync(f, "utf8");
      return { ok: true, status: 200, json: async () => JSON.parse(txt), text: async () => txt };
    }
  }
  return { ok: false, status: 404, json: async () => null, text: async () => "" };
};
w.addEventListener("error", (e) => errors.push("window error: " + (e.message || e.error)));

let passed = 0;
const check = (cond, msg) => { assert.ok(cond, msg); passed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (sel) => w.document.querySelector(sel);
const $$ = (sel) => Array.from(w.document.querySelectorAll(sel));
const appText = () => w.document.getElementById("app").textContent.replace(/\s+/g, " ");

async function goHome() {
  if (w.location.hash !== "#/" && w.location.hash !== "") w.location.hash = "#/";
  for (let i = 0; i < 100; i++) {
    await sleep(60);
    if (errors.length) break;
    if ($("#leader-card .ld-row") || /자료를 불러오지 못했어요/.test(appText())) break;
  }
  await sleep(120);
}

const rows = leaders.rows || [];
const kept = rows.filter((r) => !(r.excl || []).length);
const rec = kept.filter((r) => (r.c || []).includes("big") && r.score >= 2);
const byFilter = {
  all: kept,
  two: kept.filter((r) => r.score >= 2),
  shoot: kept.filter((r) => (r.c || []).includes("shoot")),
  big: kept.filter((r) => (r.c || []).includes("big")),
  buyvent: kept.filter((r) => (r.c || []).includes("buyvent")),
  early: kept.filter((r) => (r.c || []).includes("early")),
};

(async () => {
  w.eval(cfg);
  try { w.eval(app); } catch (e) { console.error("APP_EVAL_ERROR", (e && e.stack) || e); process.exit(1); }
  w.localStorage.clear();
  if (w.location.hash !== "#/") w.location.hash = "#/";
  w.dispatchEvent(new w.Event("hashchange"));
  await goHome();
  check(errors.length === 0, "홈 부팅 오류 없음: " + errors.join(" / "));

  // ---------- 1) 카드 머리·안내 ----------
  check(!!$("#leader-card"), "주도주 근사 필터 카드 존재");
  const headTxt = $("#leader-card .card-head").textContent.replace(/\s+/g, " ");
  check(/주도주 근사 필터/.test(headTxt) && /유추 기반/.test(headTxt), "제목 '주도주 근사 필터 · 유추 기반': " + headTxt);
  check(/캡처 흐름을 바탕으로 만든 근사 기준이며 실제 외부 수식과는 다를 수 있습니다/.test(headTxt), "근사 안내 문구");
  check(headTxt.includes(leaders.as_of), "기준일 " + leaders.as_of + " 표시");
  check(/참고용 정보이며 매수·매도 권유가 아니에요/.test(appText()), "매수·매도 권유 아님 문구");

  // ---------- 2) 필터 바: 칩 7개 + 기본 선택 = 추천(1,000억↑ 2+) ----------
  const chips = $$("#leader-card [data-ldf]");
  check(chips.length === 7, "보기 칩 7개(실제 " + chips.length + ")");
  const on = $$("#leader-card [data-ldf].on");
  check(on.length === 1 && on[0].dataset.ldf === "rec", "기본 칩 = 추천(1,000억↑ 2+): " + (on[0] && on[0].dataset.ldf));
  check(/추천 \(1,000억↑·2\+\)/.test(on[0].textContent) && new RegExp("\\b" + rec.length + "\\b").test(on[0].textContent), `추천 칩 숫자 ${rec.length}: ` + on[0].textContent.trim());
  for (const [k, label] of [["all", "전체"], ["two", "2개+ 동시"], ["shoot", "슈팅"], ["big", "1,000억↑"], ["buyvent", "보이벤토"], ["early", "초입 눌림"]]) {
    const c = chips.find((a) => a.dataset.ldf === k);
    check(!!c && c.textContent.includes(label), `칩 ${label} 존재`);
    check(c.textContent.replace(/\s+/g, " ").trim().endsWith(String(byFilter[k].length)), `칩 ${label} 숫자 = ${byFilter[k].length}: ` + c.textContent.trim());
  }

  // ---------- 3) 기본 목록: 1,000억↑ & 2개+ 만, 점수·1,000억↑·거래대금 순 ----------
  let domRows = $$("#leader-card .ld-row");
  check(domRows.length === rec.length, `기본 목록 ${rec.length}종목(실제 ${domRows.length})`);
  check(domRows.map((a) => a.dataset.code).join(",") === rec.map((r) => r.code).join(","), "기본 목록 순서 = leaders.json 추천 순서");
  check(domRows.every((a) => { const r = rows.find((x) => x.code === a.dataset.code); return r && r.c.includes("big") && r.score >= 2; }), "기본 목록은 모두 1,000억↑ & 2개+");
  if (rec[0]) {
    const r0 = rec[0], el0 = domRows[0];
    check(el0.querySelector(".ld-score").textContent.trim() === `${r0.score}/4`, `1순위 점수 배지 ${r0.score}/4: ` + el0.querySelector(".ld-score").textContent);
    check(el0.querySelectorAll(".ld-tag.shoot, .ld-tag.big, .ld-tag.buyvent, .ld-tag.early").length === r0.score, "1순위 조건 태그 수 = 점수");
    check(el0.querySelector(".ld-why").textContent.includes("등락률"), "1순위 근거 줄(등락률·거래대금·황금봉·볼린저)");
  }
  // 1순위 제외 기본 ON: 제외 종목은 기본 목록에 없음
  const excludedCodes = rows.filter((r) => (r.excl || []).length).map((r) => r.code);
  check($$("#leader-card .ld-row").every((a) => !excludedCodes.includes(a.dataset.code)), "경고·스팩·점상 제외 종목은 기본 숨김");
  check($("#leader-card [data-ldexcl]").classList.contains("on"), "1순위 제외 토글 기본 ON");
  check($("#leader-card [data-ldexcl]").textContent.replace(/\s+/g, " ").includes(String(rows.length - kept.length)), "제외 종목 수 = " + (rows.length - kept.length));

  // ---------- 4) 칩 전환: 전체(30개 + 더 보기) → 더 보기 → 초입 눌림 → 제외 토글 ----------
  chips.find((a) => a.dataset.ldf === "all").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(250);
  check(errors.length === 0, "전체 전환 오류 없음: " + errors.join(" / "));
  domRows = $$("#leader-card .ld-row");
  check(domRows.length === Math.min(30, kept.length), `전체 칩 → 상위 ${Math.min(30, kept.length)}종목(실제 ${domRows.length})`);
  if (kept.length > 30) {
    check(!!$("#leader-card [data-ldmore]"), "더 보기 버튼 있음");
    $("#leader-card [data-ldmore]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(250);
    domRows = $$("#leader-card .ld-row");
    check(domRows.length === Math.min(60, kept.length), `더 보기 → ${Math.min(60, kept.length)}종목(실제 ${domRows.length})`);
  }
  $$("#leader-card [data-ldf]").find((a) => a.dataset.ldf === "early").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(250);
  domRows = $$("#leader-card .ld-row");
  check(domRows.length === Math.min(30, byFilter.early.length), `초입 눌림 칩 → ${Math.min(30, byFilter.early.length)}종목(실제 ${domRows.length})`);
  check(domRows.every((a) => { const r = rows.find((x) => x.code === a.dataset.code); return r && r.c.includes("early"); }), "초입 눌림 칩 목록은 모두 early");
  // 제외 토글 OFF → 제외 종목이 함께 보인다(태그 '제외 …')
  $("#leader-card [data-ldexcl]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(250);
  check(!$("#leader-card [data-ldexcl]").classList.contains("on"), "1순위 제외 토글 OFF");
  check($$("#leader-card .ld-row").some((a) => excludedCodes.includes(a.dataset.code)) || excludedCodes.length === 0, "제외 OFF → 제외 종목 표시");
  check($$("#leader-card .ld-tag.excl").length > 0 || excludedCodes.length === 0, "제외 태그 표시");
  // localStorage 저장 확인
  const saved = JSON.parse(w.localStorage.getItem("km-leaders-v1"));
  check(saved.f === "early" && saved.excl === false, "km-leaders-v1 저장: " + JSON.stringify(saved));

  // ---------- 5) 새로고침 후에도 선택 유지 ----------
  w.location.hash = "#/market"; await sleep(200);
  w.location.hash = "#/"; await sleep(400);
  check(!!$("#leader-card"), "다른 탭 갔다 와도 카드 유지");
  check($$("#leader-card [data-ldf].on")[0]?.dataset.ldf === "early", "선택 칩 유지(early)");

  console.log(`v55 smoke PASSED (${passed} checks) · leaders ${leaders.as_of}: 전체 ${kept.length} · 추천 ${rec.length} · 슈팅 ${byFilter.shoot.length} · 1,000억↑ ${byFilter.big.length} · 보이벤토 ${byFilter.buyvent.length} · 초입 눌림 ${byFilter.early.length}`);
  if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error("SMOKE_FAIL", e && e.stack || e); process.exit(1); });
