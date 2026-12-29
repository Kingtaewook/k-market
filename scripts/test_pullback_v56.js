/* K-Market v56 스모크 테스트 — 「5·10일선 눌림 | K-Market 모의」 · jsdom 으로 실제 assets/app.js 를 돌린다.
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node scripts/test_pullback_v56.js
 *
 * data/pullback.json (2026-12-28 기준: 통과 1 · 탈락 1 · near 28) 을 그대로 읽어 화면과 대조한다.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { JSDOM, VirtualConsole } = require("jsdom");

const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, "data");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const css = fs.readFileSync(path.join(root, "assets/style.css"), "utf8");
const cfg = fs.readFileSync(path.join(root, "assets/config.js"), "utf8");
const app = fs.readFileSync(path.join(root, "assets/app.js"), "utf8");
const pb = JSON.parse(fs.readFileSync(path.join(dataDir, "pullback.json"), "utf8"));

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

async function waitFor(fn, tries = 100) {
  for (let i = 0; i < tries; i++) {
    await sleep(60);
    if (errors.length) break;
    if (fn()) return;
  }
  await sleep(120);
}

(async () => {
  w.eval(cfg);
  try { w.eval(app); } catch (e) { console.error("APP_EVAL_ERROR", (e && e.stack) || e); process.exit(1); }
  w.localStorage.clear();
  if (w.location.hash !== "#/") w.location.hash = "#/";
  w.dispatchEvent(new w.Event("hashchange"));
  await waitFor(() => $("#leader-card") && $("#leader-card .ld-row"));
  check(errors.length === 0, "홈 부팅 오류 없음: " + errors.join(" / "));

  // ---------- 0) 정적 확인: 버전 v56 · 모의 표기 ----------
  check(/\?v=58/.test(html) && !/\?v=56/.test(html), "index.html ?v=58 적용");
  check(/CACHE = "kmarket-v58"/.test(sw), "sw.js 캐시 이름 kmarket-v58");
  check(/5·10일선 눌림 \| K-Market 모의/.test(app), "이름 표기 「5·10일선 눌림 | K-Market 모의」");
  check(/보이벤토·주봉 핫핑크·128 원식 미확인/.test(app) && /수익성 미검증/.test(app), "미확인·수익성 미검증 문구");
  check(/추가매수\/신용\/자동주문 미지원/.test(app) && /비용 미반영/.test(app), "실제 주문/추가매수/신용 미지원 · 비용 미반영 문구");
  check(/\.pb-card/.test(css) && /\.pb-banner/.test(css), "v56 CSS(.pb-card·.pb-banner) 존재");

  // ---------- 1) 홈: 주도주 근사 필터 안의 「5·10일선 눌림 모의」 요약 배너 ----------
  const banner = $("#pb-banner");
  check(!!banner, "홈 주도주 근사 필터 안에 모의 요약 배너");
  check(!!$("#leader-card #pb-banner"), "배너가 주도주 근사 필터 카드 안에 있음");
  const bTxt = banner.textContent.replace(/\s+/g, " ");
  check(bTxt.includes("5·10일선 눌림 | K-Market 모의"), "배너 제목: " + bTxt.slice(0, 60));
  check(bTxt.includes("통과 후보 " + pb.counts.candidates + "개"), `배너 통과 후보 ${pb.counts.candidates}개: ` + bTxt);
  check(bTxt.includes("근접 보류 " + pb.counts.near + "개"), `배너 근접 보류 ${pb.counts.near}개`);
  check(pb.counts.candidates === 1 && pb.counts.near === 28 && pb.counts.rejected === 1, "12/28 실측: 통과 1 · 탈락 1 · near 28");
  check(banner.getAttribute("href") === "#/entry", "배너 바로가기 → #/entry");
  check(bTxt.includes("수익성 미검증"), "배너에 수익성 미검증 표시");
  // 기존 주도주 필터는 그대로
  check($$("#leader-card .ld-row").length > 0 && $$("#leader-card [data-ldf]").length === 7, "기존 주도주 근사 필터 칩·목록 유지");

  // ---------- 2) 배너 → 감시 → 타점(#/entry): 「5·10일선 눌림 | K-Market 모의」 섹션 ----------
  banner.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  w.location.hash = "#/entry";
  await waitFor(() => $("#pb-card") && $("#pb-card .pb-item"));
  check(errors.length === 0, "타점 화면 오류 없음: " + errors.join(" / "));
  check(!!$("#pb-card"), "감시→타점에 #pb-card 섹션");
  const cardTxt = $("#pb-card").textContent.replace(/\s+/g, " ");
  check($("#pb-card h2").textContent.includes("5·10일선 눌림 | K-Market 모의"), "섹션 제목 정확: " + $("#pb-card h2").textContent);
  check(cardTxt.includes("보이벤토·주봉 핫핑크·128 원식 미확인") && cardTxt.includes("수익성 미검증") && cardTxt.includes("미지원"), "섹션 주의 문구(미확인·수익성 미검증·미지원)");
  check($$("#pb-card .pb-item").length === pb.counts.candidates, `후보 ${pb.counts.candidates}개 표시`);
  check($$("#pb-card .pb-sum").length === 1 && cardTxt.includes("통과 후보 1개"), "요약 줄: 통과 후보 1개");

  // 첫 화면: 상태 · 이유 · 다음 확인 가격만 크게
  const st = $("#pb-card .pb-status");
  check(st && st.textContent.trim() === "대기", "상태 배지 '대기' (실제: " + (st && st.textContent) + ")");
  const reason = $("#pb-card .pb-reason").textContent.trim();
  check(reason === "5일선과 10일선 사이에서 마감한 음봉을 기다립니다.", "대기 문구 정확: " + reason);
  const tiles = $$("#pb-card .pb-tile").map((e) => e.textContent.replace(/\s+/g, " ").trim());
  check(tiles.length === 3, "손절선 S · 모의 진입가 E · 전날 종가·목표 T 3칸");
  check(tiles[2].includes("24,400"), "목표 T 24,400: " + tiles[2]);
  check(cardTxt.includes("21,755원") && cardTxt.includes("22,370원"), "P 전 다음 확인 구간 21,755(10일선) ~ 22,370(5일선)");
  check(!$("#pb-card .pb-rec"), "아직 모의 기록 배지 없음 (R 전)");

  // ---------- 3) 근거 펼치기 (details) ----------
  let ev = $("#pb-card .pb-ev");
  check(ev && !ev.open, "근거는 기본 접힘");
  ev.open = true;
  const evTxt = ev.textContent.replace(/\s+/g, " ");
  const cand = pb.candidates[0];
  check(cand.code === "100790" && cand.name === "미래에셋벤처투자", "후보 = 미래에셋벤처투자 100790");
  check(evTxt.includes("2026-12-28") && evTxt.includes("2026-12-29"), "D 2026-12-28 → D+1 2026-12-29");
  check(evTxt.includes("22,370") && evTxt.includes("21,755") && evTxt.includes("20,481"), "B1 22,370 · B2 21,755 · B3 20,481");
  check(evTxt.includes("18,418 → 20,474"), "5주선 18,418 → 20,474");
  check(evTxt.includes("2026-12-18") && evTxt.includes("2026-12-24"), "완료 주 12-18 → 12-24");
  check(evTxt.includes("877억"), "거래대금 877억");
  check(evTxt.includes("위험 재확인") && evTxt.includes("통과"), "위험 지정 재확인 상태");
  check(evTxt.includes("일봉 종가 SMA 5·10·20 고정"), "B1·B2·B3 은 일봉 기준 고정 명시");

  // ---------- 4) 탈락 사유 접기: KH바텍 060720 + near 28 요약 ----------
  const rej = $("#pb-rejected");
  check(!!rej && !rej.open, "탈락 사유 아코디언 기본 접힘");
  check(rej.querySelector("summary").textContent.replace(/\s+/g, " ").includes("탈락 사유 보기"), "summary '탈락 사유 보기'");
  rej.open = true;
  const rTxt = rej.textContent.replace(/\s+/g, " ");
  check(rTxt.includes("KH바텍") && rTxt.includes("060720"), "탈락 종목 KH바텍 060720");
  check(rTxt.includes("10일선 16,667 < 20일선 16,676 (9원 차이)"), "탈락 사유: 10일선 16,667 < 20일선 16,676 (9원 차이)");
  check(rTxt.includes("5주선 14,640 → 15,958"), "KH바텍 5주선 14,640 → 15,958");
  check($$("#pb-rejected .pb-nearchip").length === pb.near.count && pb.near.count === 28, "near 28개 요약 칩");
  check(rTxt.includes("상단 근접(near) 보류 28"), "near 28 안내");
  // 메인 목록에는 통과 종목만 (KH바텍이 .pb-item 으로 섞이지 않음)
  check($$("#pb-card .pb-item").every((e) => e.dataset.pbCode !== "060720"), "탈락 종목은 메인 관찰 후보에 섞이지 않음");

  // ---------- 5) 기존 타점(en-sum)·기능 유지 ----------
  check(!!$(".en-sum") && !!$(".en-board"), "기존 60분봉 매수 타점(en-sum·en-board) 영역 유지");
  check($$(".page-head h1").some((e) => e.textContent.includes("존(Zone) 포착")), "기존 타점 페이지 머리 유지");

  // ---------- 6) 후보 0개일 때 '0개' 표시 (데이터 없음 분기) ----------
  const rawPb = fs.readFileSync(path.join(dataDir, "pullback.json"), "utf8");
  const pbJson = JSON.parse(rawPb);
  pbJson.candidates = []; pbJson.counts.candidates = 0;
  fs.writeFileSync(path.join(dataDir, "pullback.json"), JSON.stringify(pbJson));
  try {
    w.location.hash = "#/"; await sleep(300);
    w.location.hash = "#/entry"; await waitFor(() => $("#pb-card"), 40);
    // 캐시된 pullback.json 때문에 즉시 반영되지 않을 수 있어 새 창에서 확인
    const dom2 = new JSDOM(html, { url: "https://kingtaewook.github.io/k-market/#/entry", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
    const w2 = dom2.window;
    w2.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    w2.scrollTo = () => {}; w2.HTMLElement.prototype.scrollIntoView = function () {}; w2.alert = () => {};
    w2.fetch = w.fetch; w2.eval(cfg); w2.eval(app);
    for (let i = 0; i < 80; i++) { await sleep(60); if (w2.document.querySelector("#pb-card .empty")) break; }
    const t2 = w2.document.querySelector("#pb-card").textContent.replace(/\s+/g, " ");
    check(/통과 후보 0개/.test(t2) && /통과 후보 0개 —/.test(t2), "후보 0개일 때 '0개' 표시: " + t2.slice(0, 120));
  } finally {
    fs.writeFileSync(path.join(dataDir, "pullback.json"), rawPb);
  }

  console.log(`v56 smoke PASSED (${passed} checks) · pullback D ${pb.d_date} → ${pb.d_next}: 후보 ${pb.counts.candidates} · 탈락 ${pb.counts.rejected} · near ${pb.counts.near}`);
  if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
  process.exit(0);
})().catch((e) => {
  console.error("SMOKE_FAIL", (e && e.stack) || e);
  process.exit(1);
});
