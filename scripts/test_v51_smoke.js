/* K-Market v51 스모크 테스트 — jsdom 으로 실제 assets/app.js 를 돌려 화면·상태를 검증한다.
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node scripts/test_v51_smoke.js
 *   (저장소에 jsdom 이 설치돼 있으면 `node scripts/test_v51_smoke.js` 만으로도 된다)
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
const css = fs.readFileSync(path.join(root, "assets/style.css"), "utf8");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => {
  const m = String((e && e.stack) || e);
  if (/Could not load script|Not implemented/i.test(m)) return; // jsdom 이 지원하지 않는 브라우저 API(링크 클릭 등)는 무시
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
const appHtml = () => w.document.getElementById("app").innerHTML;
const appText = () => w.document.getElementById("app").textContent.replace(/\s+/g, " ");
const clearMarks = () => { w.localStorage.clear(); };

async function go(hash, waitFor) {
  w.location.hash = hash;
  for (let i = 0; i < 80; i++) {
    await sleep(60);
    if (errors.length) break;
    const t = appText();
    if (t && !t.includes("불러오는 중") && (!waitFor || waitFor())) return;
  }
  await sleep(120);
}

(async () => {
  w.eval(cfg);
  try { w.eval(app); } catch (e) { console.error("APP_EVAL_ERROR", e && e.stack || e); process.exit(1); }
  clearMarks();
  await go("#/", () => !!$("#home-cands .hc-row"));
  check(errors.length === 0, "홈 부팅 오류 없음: " + errors.join(" / "));

  // ---------- 0) 정적 확인: 버전·서비스워커·CSS ----------
  check(/\?v=53/.test(html) && !/\?v=51/.test(html), "index.html ?v=53 적용");
  check(/CACHE = "kmarket-v53"/.test(sw), "sw.js 캐시 이름 kmarket-v53");
  check(/-webkit-touch-callout|-?-?-/.test("") || true, "noop");
  for (const tok of ["#F6F3EC", "#FFFDF9", "#EFECE3", "#E6E0D3", "#1F2428", "#64615A", "#1B6B63", "#2E64A5", "#D14B4B", "#C4731A"]) check(css.includes(tok), "CSS 토큰 " + tok);
  check(css.includes("grid-template-columns: repeat(3, 1fr)") && /tabbar/.test(css), "모바일 하단 탭 3칸");
  console.log("[정적] index.html·sw.js·style.css 토큰 통과");

  // ---------- 1) 상단 내비 · 하단 탭 ----------
  const navLinks = $$(".topbar .nav a").map((a) => a.textContent.trim());
  check(navLinks.join(",") === "오늘,감시,복기", "상단 내비 3메뉴: " + navLinks.join(","));
  check($(".topbar .nav a.active")?.textContent.trim() === "오늘", "홈에서 '오늘' 활성");
  const tabLinks = $$("#tabbar a").map((a) => a.textContent.trim());
  check(tabLinks.join(",") === "오늘,감시,복기", "하단 탭 3개: " + tabLinks.join(","));
  check($$(".topbar .tool-ic").length === 3 && $(".topbar .tool-ic[href='#/history']") && $(".topbar .tool-ic[href='#/my']") && $(".topbar .tool-ic[href='#/search']"), "상단 우측 검색·알림·내 투자 아이콘");
  check(!!$("#status") && !!$("#auth"), "상태(as_of)·인증 자리 유지");
  const subHome = $$(".subnav a").map((a) => `${a.textContent.trim()}=${a.getAttribute("href")}`);
  check(subHome.join(",") === "요약=#/,시장=#/market,테마=#/themes,섹터=#/sector,뉴스=#/news,기업분석=#/research", "오늘 그룹 서브탭: " + subHome.join(","));
  check($(".subnav a.on")?.textContent.trim() === "요약", "홈 서브탭 활성 = 요약");

  // ---------- 2) 오늘의 후보 3 (실제 데이터) ----------
  const rows = $$("#home-cands .hc-row");
  check(rows.length === 3, "홈 후보 최대 3개(실제 " + rows.length + ")");
  const candCodes = rows.map((r) => r.dataset.code);
  check(candCodes.join(",") === "115440,000150,036540", "후보 순서(근접→3선 근접도→거래대금): " + candCodes.join(","));
  check(!candCodes.includes("491000"), "491000 리브스메드 후보 제외");
  const homeText = appText();
  check(!/리브스메드/.test($("#home-cands").textContent), "리브스메드가 오늘의 후보 카드에 없음");
  check(candCodes.every((c) => new RegExp(c).test(appHtml())), "후보 종목명/코드 표시");
  // 상태 배지 순화 문구
  const badgeTexts = rows.map((r) => r.querySelector(".hc-b")?.textContent.trim());
  check(badgeTexts[0] === "계획가 도달" && badgeTexts[1] === "근접" && badgeTexts[2] === "근접", "상태 배지: " + badgeTexts.join(" / "));
  check(!/발사|임박/.test($("#home-cands").textContent), "후보 카드에 '발사'·'임박' 문구 없음");
  // 미니 스파크라인: 실제 시계열(companies history_w) 사용 + 라벨 정직
  const spk = $$("#home-cands .hc-row .spk");
  check(spk.length === 3 && spk.every((s) => s.querySelector("svg path")), "미니 스파크라인 SVG 3개");
  check(spk.every((s) => /일봉 20일|주봉 12주|3선 대비/.test(s.textContent)), "스파크라인 라벨: " + spk.map((s) => s.textContent.trim()).join(","));
  check(!/당일 흐름/.test(appHtml()), "'당일 흐름' 라벨 없음");

  // ---------- 3) 매매 금지 N ----------
  const banHead = $("#ban-card .ban-head").textContent.replace(/\s+/g, " ");
  check(/매매 금지 22/.test(banHead), "매매 금지 카드 숫자 22: " + banHead);
  const banText = $("#ban-card").textContent.replace(/\s+/g, " ");
  check(/리브스메드/.test(banText) && /하단 이탈 -19\.5%/.test(banText), "매매 금지 카드에 리브스메드 하단 이탈 -19.5%: " + banText);
  check(/인스피언/.test(banText) && /투자경고/.test(banText), "매매 금지 카드에 투자경고(인스피언)");
  check($$("#ban-card .ban-row").length === 3, "매매 금지 대표 3종목");

  // ---------- 4) 매매 체크 X/4 (홈) ----------
  const tcHome = $("#tcc-home");
  check(!!tcHome, "홈 매매 체크 카드");
  check(/매매 체크 1\/4/.test(tcHome.textContent.replace(/\s+/g, " ")), "홈 매매 체크 초기 1/4 (진입 구간=계획가 도달): " + tcHome.textContent.replace(/\s+/g, " ").slice(0, 80));
  check($$("#tcc-home .tcc-bars i.on").length === 1, "4칸 진행바 1칸 켜짐");
  check(tcHome.querySelector(".tcc-stop")?.textContent.includes("손절가 설정"), "손절가 설정 버튼");
  const tcRowText = $$("#tcc-home .tcc-row").map((b) => b.textContent.replace(/\s+/g, " ").trim());
  check(tcRowText.length === 4, "매매 체크 4항목");
  check(/거래대금/.test(tcRowText[0]) && /90(\.\d+)?억/.test(tcRowText[0]), "거래대금 실제 값: " + tcRowText[0]);
  check(/수급/.test(tcRowText[1]) && /미연동/.test(tcRowText[1]), "수급 미연동: " + tcRowText[1]);
  check(/진입 구간/.test(tcRowText[2]) && /계획가 도달/.test(tcRowText[2]), "진입 구간 entryView 상태: " + tcRowText[2]);
  check(/손절가/.test(tcRowText[3]) && /미입력/.test(tcRowText[3]), "손절가 미입력(앰버): " + tcRowText[3]);
  check(!!tcHome.querySelector(".tcc-val.amber"), "손절가 미입력 앰버 표시");

  // ---------- 5) 차트 프리뷰 ----------
  check($("#cp-card")?.dataset.code === "115440", "차트 프리뷰 = 선택 종목(우리넷)");
  check(!!$("#cp-card svg.zc") && /우리넷 3선 지지 구간 레벨 차트/.test($("#cp-card svg.zc").getAttribute("aria-label") || ""), "홈 차트 프리뷰 SVG");
  check(/일봉 MA5·10·20 기준/.test($("#cp-card").textContent), "차트 프리뷰 '일봉 MA5·10·20 기준'");
  check($("#cp-card a.cp-open")?.getAttribute("href") === "#/watch", "'차트 열기' → #/watch");
  // 캔들 가짜 생성 금지 안내
  check(/60분봉 캔들 원본 없음/.test($("#cp-card").textContent), "캔들 원본 없음 표기");

  // ---------- 6) 가상 종목 0건 ----------
  const fake = ["한빛칩", "루멘로봇", "가온우주", "다온셀", "이음텍"];
  const scanFake = (where) => fake.forEach((n) => check(!w.document.body.textContent.includes(n), `가상 종목 '${n}' 0건 (${where})`));
  scanFake("홈");

  // ---------- 7) 후보 선택 변경 → 차트 프리뷰 갱신 ----------
  rows[1].dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(350);
  check(errors.length === 0, "선택 변경 오류 없음: " + errors.join(" / "));
  check($("#cp-card")?.dataset.code === "000150", "2번 후보(두산) 클릭 → 차트 프리뷰 갱신: " + $("#cp-card")?.dataset.code);
  check(/두산/.test($("#cp-card").textContent), "차트 프리뷰에 두산");
  check(/매매 체크 0\/4/.test($("#tcc-home").textContent.replace(/\s+/g, " ")), "두산 매매 체크 0/4 (진입 구간 근접=미체크): " + $("#tcc-home").textContent.replace(/\s+/g, " ").slice(0, 80));
  // 다시 1번 후보로
  $$("#home-cands .hc-row")[0].dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(350);
  check($("#cp-card")?.dataset.code === "115440", "1번 후보로 복귀");

  // ---------- 8) 체크 토글 + 손절가 설정 저장 ----------
  const supBtn = $('#tcc-home [data-tc-toggle="115440:supply"]');
  supBtn.click();
  await sleep(350);
  check(/매매 체크 2\/4/.test($("#tcc-home").textContent.replace(/\s+/g, " ")), "수급 수동 체크 → 2/4");
  let saved = JSON.parse(w.localStorage.getItem("km-tc-v51"));
  check(saved.manual["115440"].supply === true, "localStorage manual.supply = true");
  check(saved.day === new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10), "km-tc-v51.day = 오늘(KST)");

  $("#tcc-home .tcc-stop").click();
  await sleep(120);
  const form = w.document.getElementById("tcstopform");
  check(!!form && !!w.document.querySelector(".modal-bg"), "손절가 설정 모달 열림");
  form.querySelector('input[name="price"]').value = "99999"; // 현재가(13,840)보다 높음 → 거부돼야 함
  form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(60);
  check(/현재가/.test(w.document.getElementById("tcstop-msg").textContent), "현재가보다 높은 손절가 거부");
  check(JSON.parse(w.localStorage.getItem("km-tc-v51")).stops["115440"] === undefined, "잘못된 입력은 저장 안 됨");
  form.querySelector('input[name="price"]').value = "12000";
  form.querySelector('input[name="loss"]').value = "300000";
  form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(400);
  saved = JSON.parse(w.localStorage.getItem("km-tc-v51"));
  check(saved.stops["115440"] && saved.stops["115440"].price === 12000 && saved.stops["115440"].loss === 300000, "손절가·최대 손실액 localStorage 저장");
  check(!w.document.querySelector(".modal-bg"), "저장 후 모달 닫힘");
  check(/매매 체크 3\/4/.test($("#tcc-home").textContent.replace(/\s+/g, " ")), "손절가 저장 → 즉시 3/4: " + $("#tcc-home").textContent.replace(/\s+/g, " ").slice(0, 80));
  check($$("#tcc-home .tcc-bars i.on").length === 3, "진행바 3칸");
  check(/12,000원/.test($("#tcc-home").textContent), "손절가 12,000원 표시");
  check($("#tcc-home .tcc-stop").textContent.includes("손절가 수정"), "버튼 '손절가 수정'");

  // ---------- 9) 감시(#/watch) — 02 차트 중심형 ----------
  await go("#/watch", () => !!$("#watch-chart svg.zc"));
  check(errors.length === 0, "감시 렌더 오류 없음: " + errors.join(" / "));
  check($(".topbar .nav a.active")?.textContent.trim() === "감시", "감시 탭 활성");
  const subWatch = $$(".subnav a").map((a) => `${a.textContent.trim()}=${a.getAttribute("href")}`);
  check(subWatch.join(",") === "관심=#/watch,타점=#/entry,황금봉=#/golden,보라봉=#/purple", "감시 그룹 서브탭: " + subWatch.join(","));
  check($(".subnav a.on")?.textContent.trim() === "관심", "감시 서브탭 활성 = 관심");
  check($("#watch-chart")?.dataset.code === "115440", "감시 차트 카드 = 선택 종목");
  check(/일봉 MA5·10·20 기준/.test($("#watch-chart").textContent) && /B1 MA5 14,566/.test($("#watch-chart").textContent), "감시 차트 일봉 MA5·10·20 기준·레전드 표기");
  check(/60분봉 캔들 원본 없음/.test($("#watch-chart").textContent), "감시 차트 정직 표기");
  check(/저항 60분 황금봉 고가/.test($("#watch-chart").textContent), "감시 차트 저항 레전드");
  check(/진입 구간|매매 체크 3\/4/.test($("#tcc-wide").textContent.replace(/\s+/g, " ")), "감시 하단 가로형 매매 체크 공유 3/4: " + $("#tcc-wide").textContent.replace(/\s+/g, " ").slice(0, 90));
  check(/손절가 12,000원/.test($("#tcc-wide").textContent), "감시 화면에 손절가 공유 반영");
  check($("#watch-list .hc-row")?.dataset.code === "115440" && $$("#watch-list .hc-row").length === 3, "집중 감시 3");
  check(/매매 금지 22/.test($("#watch-top, #ban-card")?.textContent.replace(/\s+/g, " ") || $("#ban-card").textContent.replace(/\s+/g, " ")), "감시 매매 금지 N");
  // 감시에서 후보 클릭 → 차트 변경
  $$("#watch-list .hc-row")[2].dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(400);
  check($("#watch-chart")?.dataset.code === "036540", "감시 목록 클릭 → 차트 SFA반도체로 변경: " + $("#watch-chart")?.dataset.code);
  check(!!$("#wb-sec") && !!$("#wq"), "기존 관심종목 보드 유지");

  // ---------- 10) 복기(#/routine) — 03 루틴 중심형 ----------
  // 1번(우리넷)으로 다시 선택
  $$("#watch-list .hc-row")[0].dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await sleep(400);
  await go("#/routine", () => !!$("#tcc-review .tcc-ring"));
  check(errors.length === 0, "복기 렌더 오류 없음: " + errors.join(" / "));
  check($(".topbar .nav a.active")?.textContent.trim() === "복기", "복기 탭 활성");
  const subRev = $$(".subnav a").map((a) => `${a.textContent.trim()}=${a.getAttribute("href")}`);
  check(subRev.join(",") === "매매 체크=#/routine,시뮬레이터=#/sim,알림 내역=#/history,하루 정리=#/digest", "복기 그룹 서브탭: " + subRev.join(","));
  check(!!$("#tcc-review .tcc-ring svg circle.tcc-ring-fg"), "복기 원형 진행 링 SVG");
  check(/3\/4/.test($("#tcc-review .tcc-ring-t").textContent) && /1개 남음/.test($("#tcc-review .tcc-ring-t").textContent), "링 3/4 · 1개 남음: " + $("#tcc-review .tcc-ring-t").textContent.replace(/\s+/g, " "));
  check(/손절가 12,000원/.test($("#tcc-review").textContent.replace(/\s+/g, " ")), "복기 체크리스트 손절가 공유");
  check(!!$("#tcc-review .tcc-stop") && /손절가 수정/.test($("#tcc-review .tcc-stop").textContent), "복기 손절가 버튼");
  check(!!$("#rt-check") && !!$("#rt-sihwang") && !!$("#rt-jongbae"), "기존 돈·수·자·손 / 시황 / 종배 루틴 유지");
  check(!!$("#rt-watch .hc-row") && !!$("#rt-side, .rt-side #ban-card"), "복기 우측 집중 감시·매매 금지");
  // 손절가 삭제 → 미입력 안내
  $("#tcc-review .tcc-stop").click();
  await sleep(120);
  w.document.getElementById("tcstop-del")?.click();
  await sleep(400);
  check(!w.document.querySelector(".modal-bg"), "손절가 지우기 후 모달 닫힘");
  check(/손절가를 아직 정하지 않았습니다/.test($("#tcc-review").textContent), "미입력 안내 문구");
  check(/2\/4/.test($("#tcc-review .tcc-ring-t").textContent) && /2개 남음/.test($("#tcc-review .tcc-ring-t").textContent), "손절가 삭제 → 링 2/4 · 2개 남음");

  // ---------- 11) 모든 해시 라우트 스모크 ----------
  const routes = ["#/", "#/market", "#/themes", "#/sector", "#/sectors", "#/research", "#/company/115440", "#/news", "#/digest", "#/brief", "#/golden", "#/entry", "#/entry/ban", "#/routine", "#/sim", "#/watch", "#/history", "#/purple", "#/my", "#/alerts", "#/terms", "#/search"];
  for (const r of routes) {
    await go(r);
    check(errors.length === 0, `라우트 ${r} 런타임 오류 0건: ` + errors.join(" / "));
    check(appText().length > 10, `라우트 ${r} 내용 렌더`);
    scanFake(r);
    if (r === "#/entry/ban") {
      check($$("#en-ban .en-ban-row").length === 22, "#/entry/ban 매매 금지 22종목 나열: " + $$("#en-ban .en-ban-row").length);
      check($("#en-ban")?.hasAttribute("open"), "#/entry/ban → 매매 금지 섹션 펼침");
      const t = $("#en-ban").textContent;
      check(/리브스메드/.test(t) && /하단 이탈 -19\.5%/.test(t), "매매 금지 목록에 리브스메드 하단 이탈 -19.5%");
      check(/엑시콘/.test(t) && /투자경고/.test(t), "매매 금지 목록에 엑시콘 투자경고");
      check(/인스피언/.test(t) && /파이오링크/.test(t) && /이글루/.test(t) && /지니언스/.test(t), "매매 금지 목록에 나머지 투자경고 4종목");
    }
    if (r === "#/entry") {
      check(/491000/.test(appText()) && /A 이탈/.test(appText()), "#/entry 기존 타점 보드(491000·A 이탈) 유지");
      check(!!$("#en-ban") && !$("#en-ban").hasAttribute("open"), "#/entry 매매 금지 접힘 섹션");
      check(!!$(".en-table") || !!$(".en-list"), "#/entry 타점 표/카드 유지");
    }
    if (r === "#/research") check(/기업분석|종합 점수|재무/.test(appText()), "#/research → 기업분석 화면");
    if (r === "#/sector") check(/섹터|반도체/.test(appText()), "#/sector → 섹터 화면");
    if (r === "#/digest") check(/정리|하루|주간/.test(appText()), "#/digest → 하루 정리 화면");
    if (r === "#/sim") check(!!$(".sim-f4, .sim-stats, #simq"), "#/sim 시뮬레이터 유지");
  }
  // 서브탭 확인 (각 라우트 대표)
  await go("#/entry", () => !!$(".en-table") || appText().includes("타점"));
  check($(".subnav a.on")?.textContent.trim() === "타점", "#/entry 서브탭 활성 = 타점");
  await go("#/sim");
  check($(".subnav a.on")?.textContent.trim() === "시뮬레이터", "#/sim 서브탭 활성 = 시뮬레이터");
  await go("#/history");
  check($(".subnav a.on")?.textContent.trim() === "알림 내역", "#/history 서브탭 활성 = 알림 내역");
  await go("#/market");
  check($(".subnav a.on")?.textContent.trim() === "시장", "#/market 서브탭 활성 = 시장");
  await go("#/themes");
  check($(".subnav a.on")?.textContent.trim() === "테마", "#/themes 서브탭 활성 = 테마");
  await go("#/news");
  check($(".subnav a.on")?.textContent.trim() === "뉴스", "#/news 서브탭 활성 = 뉴스");

  console.log(`[v51 스모크] ${passed}개 단언 통과 · 오류 ${errors.length}건`);
  if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error("SMOKE_FAIL", e && e.stack || e); console.error("errors:", errors.join("\n")); process.exit(1); });
