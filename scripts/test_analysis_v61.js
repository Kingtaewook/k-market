/* K-Market v61 「홈 후보 기업분석 — 수급·뉴스·공시 자동 수집 및 상태 분리」 UI 테스트 (jsdom)
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node scripts/test_analysis_v61.js
 *
 * 1) 정적 — index.html ?v=61 · sw.js kmarket-v61 · style.css v61 상태 스타일
 * 2) 홈 — data/home_analysis.json 의 「기업분석 자동 수집 대상」 카드(10:35 → 20:12 두 시점) · 파일이 없으면 숨김
 * 3) 종목 상세 4가지 상태 (실제 화면 렌더링 · 모의 응답 fixture)
 *    - 정상 자료 : 20거래일 수급·최근 뉴스·최근 공시 + 각 기준일 · 시세 기준일 분리
 *    - 일부 실패 : 수급 수집 실패 → 경고 배지 + 조회 시각 + 이전 저장 시각·기준일 + 직전 자료 유지
 *    - 결과 0건 : 이번 조회 0건 → 순매수량은 미확인 · 뉴스/공시 각각 안내
 *    - 미수집   : 안내 문구 3종 (홈 후보 자동 수집 / 네이버 뉴스 / DART)
 * 4) 악재 뉴스 가림(회원 전용) 처리 유지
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
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();

// ------------------------------------------------------------ 회사 fixture (모의 응답)
const FLOWS = [
  ["2026-12-22", -2427000, 277000, -2000000, 71000, 0.4554],
  ["2026-12-23", 919000, 1333000, -2252000, 72500, 0.4558],
  ["2026-12-24", -520000, 3005000, -2485000, 71800, 0.4554],
  ["2026-12-28", 607000, 3271000, -3878000, 73000, 0.4554],
];
const NEWS = [
  { date: "2026-12-30", title: "\"삼성전자, 내년 주주환원 확대·HBM 1위 탈환 기대…목표가 32만원\"", source: "한국경제신문", summary: "", url: "https://n.news/1", impact: "중립", auto: true },
  { date: "2026-12-30", title: "삼성전자 악재 테스트 기사", source: "테스트", summary: "", url: "https://n.news/2", impact: "주의", auto: true },
];
const DISC = [
  { date: "2026-12-29", title: "임원ㆍ주주특별관계자 소유상황보고서", url: "https://dart.fss.or.kr/1", impact: "중립" },
  { date: "2026-12-28", title: "임원ㆍ주요주주특정증권등소유상황보고서", url: "https://dart.fss.or.kr/2", impact: "중립" },
];
const PRICE = { close: 73000, chg: 0.012, r1m: 0.05, r3m: 0.12, pos52: 0.62, hi52: 81000, lo52: 51000, vol20: 1000000, last_date: "2026-12-30" };
const baseCompany = (code, name, extra = {}) => ({
  code, name, market: "KOSPI", sector: "반도체", tracked: true, as_of: "2026-12-30",
  price: PRICE, fundamentals: { per: 12.5, pbr: 1.4, roe: 0.12, op_margin: 0.1, debt_ratio: 0.3, market_cap_eok: 4300000 },
  quarters: [{ period: "2026.09", revenue: 70000, op_income: 9000, net_income: 8000, op_margin: 0.128 }],
  history: [["2026-12-20", 70000], ["2026-12-28", 72000], ["2026-12-30", 73000]],
  ...extra,
});
const okAnalysis = {
  updated_at: "2026-12-30T20:12+09:00", target: "home_candidate",
  items: {
    flows: { status: "ok", fetched_at: "2026-12-30T20:12+09:00", saved_at: "2026-12-30T20:12+09:00", as_of: "2026-12-28", count: 4 },
    news: { status: "ok", fetched_at: "2026-12-30T20:12+09:00", saved_at: "2026-12-30T20:12+09:00", as_of: "2026-12-30", count: 2 },
    disclosures: { status: "ok", fetched_at: "2026-12-30T20:12+09:00", saved_at: "2026-12-30T20:12+09:00", as_of: "2026-12-29", count: 2 },
  },
};
const companyOk = baseCompany("005930", "삼성전자", { flows: FLOWS, news: NEWS, disclosures: DISC, analysis: okAnalysis });
const companyFail = baseCompany("005930", "삼성전자", {
  flows: FLOWS, news: NEWS, disclosures: DISC,
  analysis: { updated_at: "2026-12-30T20:12+09:00", target: "home_candidate", items: {
    flows: { status: "fail", fetched_at: "2026-12-30T20:12+09:00", error: "ConnectTimeout", saved_at: "2026-12-29T16:12+09:00", as_of: "2026-12-28", count: 4 },
    news: { status: "ok", fetched_at: "2026-12-30T20:12+09:00", saved_at: "2026-12-30T20:12+09:00", as_of: "2026-12-30", count: 2 },
    disclosures: { status: "ok", fetched_at: "2026-12-30T20:12+09:00", saved_at: "2026-12-30T20:12+09:00", as_of: "2026-12-29", count: 2 },
  } },
});
const companyZero = baseCompany("005930", "예시 종목", {
  flows: [], news: [], disclosures: [],
  analysis: { updated_at: "2026-12-30T20:12+09:00", target: "home_candidate", items: {
    flows: { status: "zero", fetched_at: "2026-12-30T20:12+09:00", saved_at: null, as_of: null, count: 0 },
    news: { status: "zero", fetched_at: "2026-12-30T20:12+09:00", saved_at: null, as_of: null, count: 0 },
    disclosures: { status: "zero", fetched_at: "2026-12-30T20:12+09:00", saved_at: null, as_of: null, count: 0 },
  } },
});
const companyUncollected = baseCompany("042510", "라온시큐어", { flows: undefined, news: undefined, disclosures: undefined });
const HOME_ANA = {
  version: 1, updated_at: "2026-12-30T20:12+09:00", entry_as_of: "2026-12-30T20:12:32+09:00",
  targets: [{ code: "036540", name: "SFA반도체" }, { code: "001450", name: "현대해상" }, { code: "000910", name: "유니온" }],
  history: [
    { at: "2026-12-30T10:35+09:00", entry_as_of: "2026-12-30T10:35:30+09:00", targets: [{ code: "042510", name: "라온시큐어" }, { code: "054920", name: "한컴위드" }, { code: "001450", name: "현대해상" }] },
    { at: "2026-12-30T20:12+09:00", entry_as_of: "2026-12-30T20:12:32+09:00", targets: [{ code: "036540", name: "SFA반도체" }, { code: "001450", name: "현대해상" }, { code: "000910", name: "유니온" }] },
  ],
};

async function companyPage(company) {
  // 시세 병합(ALL·MK.stocks)·실시간을 비워 fixture 의 price 만으로 결정적으로 그린다
  const { w, errors, dom } = boot(`#/company/${company.code}`, {
    "entry.json": fixture,
    [`companies/${company.code}.json`]: company,
    "home_analysis.json": HOME_ANA,
    "market_all.json": { fields: [], rows: {} },
    "market.json": { stocks: {}, breadth: null, kospi: null },
    "live.json": null,
  });
  await waitFor(w, (win) => !!win.document.querySelector("#company-analysis-status"));
  await sleep(120);
  return { w, errors, dom };
}

async function main() {
  // ---------- 1) 정적 ----------
  check(/\?v=61/.test(html) && /assets\/app\.js\?v=61/.test(html), "index.html ?v=61");
  check(/CACHE = "kmarket-v61"/.test(sw) && /assets\/app\.js\?v=61/.test(sw), "sw.js 캐시 kmarket-v61");
  check(css.includes(".detail-note.is-warn") && css.includes(".ana-grid") && css.includes(".ha-card"), "style.css v61 상태 스타일");

  // ---------- 2) 홈: 기업분석 자동 수집 대상 ----------
  {
    const { w, errors, dom } = boot("#/", { "entry.json": fixture, "home_analysis.json": HOME_ANA });
    await waitFor(w, (win) => !!win.document.querySelector("#home-analysis"));
    await sleep(150);
    check(errors.length === 0, "홈 부팅 오류 0: " + errors.join(" / "));
    const card = w.document.querySelector("#home-analysis");
    check(!!card, "홈에 기업분석 자동 수집 대상 카드 표시");
    const txt = norm(card.textContent);
    check(/2026\.12\.30 · 한국 시간/.test(txt), "날짜 표시: " + txt.slice(0, 60));
    check(/오전\s*10:35\s*3종목\s*라온시큐어\s*042510\s*한컴위드\s*054920\s*현대해상\s*001450/.test(txt), "10:35 수집 대상: " + txt);
    check(/저녁\s*20:12\s*3종목\s*SFA반도체\s*036540\s*현대해상\s*001450\s*유니온\s*000910/.test(txt), "20:12 수집 대상: " + txt);
    check($$(w, "#home-analysis .ha-pick").length === 6, "두 시점 3종목씩 6개 링크");
    check(w.document.querySelector('#home-analysis a.ha-pick[href="#/company/036540"]') !== null, "종목 링크 → #/company/036540");
    check(/홈 후보가 바뀌면 수급·뉴스·공시 수집 대상도 자동으로 바뀝니다/.test(txt), "안내 문구");
    dom.window.close();
  }
  {
    const { w, errors, dom } = boot("#/", { "entry.json": fixture, "home_analysis.json": null });
    await waitFor(w, (win) => !!win.document.querySelector("#home-cands"));
    await sleep(200);
    check(errors.length === 0, "home_analysis 없음 부팅 오류 0");
    check(!w.document.querySelector("#home-analysis"), "home_analysis.json 이 없으면 카드 숨김");
    dom.window.close();
  }

  // ---------- 3-1) 정상 자료 ----------
  {
    const { w, errors, dom } = await companyPage(companyOk);
    check(errors.length === 0, "정상 자료 오류 0: " + errors.join(" / "));
    const st = w.document.querySelector("#company-analysis-status");
    check(st && st.dataset.state === "good" && /정상 자료/.test(norm(st.textContent)), "전체 상태 = 정상 자료: " + norm(st?.textContent));
    const stTxt = norm(st.textContent);
    check(/시세\s*73,000원\s*2026-12-30 기준/.test(stTxt), "시세 기준일 분리 표시: " + stTxt);
    check(/수급\s*4거래일\s*2026-12-28 기준일/.test(stTxt) && /뉴스\s*2건\s*2026-12-30 기사/.test(stTxt) && /공시\s*2건\s*2026-12-29 공시/.test(stTxt), "항목별 기준일 분리: " + stTxt);
    const flowNote = norm(w.document.querySelector('.detail-note[data-detail="flows"]')?.textContent);
    check(/^4거래일\s*수급 기준일 2026-12-28$/.test(flowNote), "수급 정상 메타: " + flowNote);
    check(w.document.querySelector(".flow-table .fr") !== null && /외국인\s*5일/.test(norm(T(w, ".flow-sum"))) && /20일/.test(norm(T(w, ".flow-sum"))), "수급 표·요약 렌더링");
    const newsNote = norm(w.document.querySelector('.detail-note[data-detail="news"]')?.textContent);
    check(/^2건\s*최근 기사 2026-12-30$/.test(newsNote), "뉴스 정상 메타: " + newsNote);
    const discNote = norm(w.document.querySelector('.detail-note[data-detail="disclosures"]')?.textContent);
    check(/^2건\s*최근 공시 2026-12-29$/.test(discNote), "공시 정상 메타: " + discNote);
    check(w.document.querySelector('.detail-note.is-good[data-detail="flows"]') !== null, "정상 배지 is-good");
    dom.window.close();
  }

  // ---------- 4) 뉴스 자동 분류·악재 가림 처리 유지 ----------
  {
    const { w, dom } = await companyPage(companyOk);
    const newsCard = $$(w, ".card").find((c) => /^최근 뉴스/.test(norm(c.querySelector("h2")?.textContent || "")));
    const items = Array.from(newsCard.querySelectorAll(".news-item")).map((e) => norm(e.textContent));
    check(items.length === 2, "뉴스 2건 렌더링: " + items.length);
    check(/보통/.test(items[0]) && /한국경제신문/.test(items[0]) && /자동 분류/.test(items[0]), "보통 뉴스: 분류 배지·언론사·자동 분류: " + items[0]);
    check(/악재/.test(items[1]) && /2026-12-30/.test(items[1]), "악재(주의) 뉴스 분류 배지: " + items[1]);
    check(w.document.querySelector('.news-item a.t') !== null, "뉴스 제목 링크 표시");
    // 회원 전용(승인 계정 아님)일 때 악재 가림 처리는 기존 newsItems 그대로 쓴다 (jsdom 은 Supabase 미연결이라 가림 전 단계까지 확인)
    check(app.includes("뉴스 가림 · 관리자에게 문의하세요") && app.includes("posLocked(n.impact)") && app.includes("newsItems(c.news)"), "악재 뉴스 가림(회원 전용) 처리 유지");
    dom.window.close();
  }

  // ---------- 3-2) 일부 실패 ----------
  {
    const { w, errors, dom } = await companyPage(companyFail);
    check(errors.length === 0, "일부 실패 오류 0: " + errors.join(" / "));
    const st = w.document.querySelector("#company-analysis-status");
    check(st.dataset.state === "warn" && /일부 실패/.test(norm(st.textContent)), "전체 상태 = 일부 실패");
    check(/수급\s*이전 자료\s*2026-12-28 기준일/.test(norm(st.textContent)), "상태 칸: 이전 자료 · 기준일 유지: " + norm(st.textContent));
    const note = w.document.querySelector('.detail-note[data-detail="flows"]');
    check(note && note.classList.contains("is-warn"), "경고 배지 is-warn");
    const t = norm(note.textContent);
    check(/^수집 실패\s*2026-12-30 20:12 조회\s*이전 자료 표시 · 2026-12-29 16:12 저장\s*수급 기준일 2026-12-28$/.test(t), "실패 메타: " + t);
    check($$(w, ".flow-table .fr").length === 4 && /외국인\s*5일/.test(norm(T(w, ".flow-sum"))) && /1일 연속 순매수/.test(norm(T(w, ".flow-sum"))), "실패해도 직전 수급 자료 표시");
    check(/^2건\s*최근 기사 2026-12-30$/.test(norm(w.document.querySelector('.detail-note[data-detail="news"]').textContent)), "뉴스는 정상 유지");
    dom.window.close();
  }

  // ---------- 3-3) 결과 0건 ----------
  {
    const { w, errors, dom } = await companyPage(companyZero);
    check(errors.length === 0, "결과 0건 오류 0: " + errors.join(" / "));
    const st = w.document.querySelector("#company-analysis-status");
    check(st.dataset.state === "muted" && /결과 0건/.test(norm(st.textContent)), "전체 상태 = 결과 0건");
    const f = norm(w.document.querySelector('.detail-note[data-detail="flows"]').textContent);
    check(/^이번 조회 0건\s*2026-12-30 20:12 조회\s*조회된 수급 자료가 없어 순매수량은 미확인입니다\.$/.test(f), "수급 0건 안내: " + f);
    const n = norm(w.document.querySelector('.detail-note[data-detail="news"]').textContent);
    check(/^이번 조회 0건\s*2026-12-30 20:12 조회\s*종목과 관련된 기사를 찾지 못했습니다\.$/.test(n), "뉴스 0건 안내: " + n);
    const d = norm(w.document.querySelector('.detail-note[data-detail="disclosures"]').textContent);
    check(/^이번 조회 0건\s*2026-12-30 20:12 조회\s*이번에 확인된 공시가 없습니다\.$/.test(d), "공시 0건 안내: " + d);
    check(!w.document.querySelector(".flow-sum") && !w.document.querySelector(".flow-table"), "0건이면 수급 표 없음 (미확인)");
    check($$(w, ".news-item").length === 0, "0건이면 뉴스·공시 목록 비어 있음");
    dom.window.close();
  }

  // ---------- 3-4) 미수집 ----------
  {
    const { w, errors, dom } = await companyPage(companyUncollected);
    check(errors.length === 0, "미수집 오류 0: " + errors.join(" / "));
    const st = w.document.querySelector("#company-analysis-status");
    check(st.dataset.state === "none" && /미수집/.test(norm(st.textContent)), "전체 상태 = 미수집");
    const f = norm(w.document.querySelector('.detail-note[data-detail="flows"]').textContent);
    check(/^미수집\s*홈 후보는 자동 수집됩니다\. 계속 보려면 승인 계정에서 관심 종목에 추가하세요\.$/.test(f), "수급 미수집 안내: " + f);
    const n = norm(w.document.querySelector('.detail-note[data-detail="news"]').textContent);
    check(/^미수집\s*네이버 뉴스에서 관련 기사를 바로 확인할 수 있습니다\.$/.test(n), "뉴스 미수집 안내: " + n);
    const d = norm(w.document.querySelector('.detail-note[data-detail="disclosures"]').textContent);
    check(/^미수집\s*DART에서 공시 원문을 확인할 수 있습니다\.$/.test(d), "공시 미수집 안내: " + d);
    check(!w.document.querySelector(".flow-sum") && !w.document.querySelector(".flow-table"), "미수집이면 수급 표 없음");
    dom.window.close();
  }

  // ---------- 실제 데이터(최신 data/companies) 호환: analysis 가 없는 예전 자료도 깨지지 않는다 ----------
  {
    const real = path.join(dataDir, "companies/005930.json");
    if (fs.existsSync(real)) {
      const c = JSON.parse(fs.readFileSync(real, "utf8"));
      const { w, errors, dom } = boot("#/company/005930", { "entry.json": fixture });
      await waitFor(w, (win) => !!win.document.querySelector("#company-analysis-status"));
      await sleep(120);
      check(errors.length === 0, "실데이터 종목 상세 오류 0");
      const hasAna = !!(c.analysis && c.analysis.items);
      const st = w.document.querySelector("#company-analysis-status");
      check(!!st, "실데이터에도 수집 상태 카드 표시");
      if (hasAna) check(st.dataset.state !== "none", "analysis 가 있는 실데이터는 상태가 계산됨: " + st.dataset.state);
      dom.window.close();
    }
  }

  console.log("[v61 UI] 홈 자동 수집 대상 · 종목 상세 4상태 · 악재 가림 통과 (" + passed + " checks)");
}

main().catch((e) => { console.error("FAILED", e && e.stack || e); process.exit(1); });
process.on("unhandledRejection", (e) => { console.error("unhandledRejection", e); process.exit(1); });
