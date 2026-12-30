/* K-Market v58 UI 스모크 테스트 — jsdom 으로 실제 assets/app.js 를 돌려 확인한다.
 *
 * 실행(저장소 루트에서):
 *   NODE_PATH=/workspace/work/.tools/jsdom/node_modules /workspace/work/.tools/node22/bin/node scripts/test_v58_ui.js
 *
 * 1) 정적 — index.html ?v=60 · sw.js kmarket-v60 · style.css .jb-row · app.js jawsbar 라우트
 * 2) #/jawsbar — 감시 서브탭 · 요약 카드 · 종목줄(종목명·상한가 날짜·D+·죠/스/바/매도+10%·현재가·위치 배지)
 *               · D/위치 필터 · 경고·스팩 제외 접기 · 새로고침 · 오류 0
 * 3) #/history (합성 golden.json) — 5분봉 확정 수식 goldStrict: hit5 우선 · 없으면 vx>2·2~10%·90억 초과
 * 4) #/entry 상단 죠스바 버튼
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

let passed = 0;
const check = (cond, msg) => { assert.ok(cond, msg); passed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function boot(hash, overrides = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const m = String((e && e.stack) || e);
    if (/Could not load script|Not implemented/i.test(m)) return; // jsdom 미지원 브라우저 API(링크 클릭 등)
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
      if (fs.existsSync(f)) {
        const txt = fs.readFileSync(f, "utf8");
        return { ok: true, status: 200, json: async () => JSON.parse(txt), text: async () => txt };
      }
    }
    return { ok: false, status: 404, json: async () => null, text: async () => "" };
  };
  w.addEventListener("error", (e) => errors.push("window error: " + (e.message || e.error)));
  w.eval(cfg);
  w.eval(app);
  return { dom, w, errors };
}

async function waitText(w, pred, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const t = w.document.getElementById("app").textContent.replace(/\s+/g, " ");
    if (t && !t.includes("불러오는 중") && (!pred || pred(w))) return true;
    await sleep(50);
  }
  return false;
}

(async () => {
  // ---------- 1) 정적 ----------
  check(/\?v=60/.test(html) && !/\?v=57/.test(html), "index.html ?v=60 적용");
  check(/CACHE = "kmarket-v60"/.test(sw) && /\?v=60/.test(sw) && !/\?v=57/.test(sw), "sw.js 캐시 이름 kmarket-v60");
  check(css.includes(".jb-row") && css.includes(".jb-badge.st-near") && css.includes(".jb-lv"), "style.css 죠스바 스타일");
  check(/"jawsbar", "죠스바", "#\/jawsbar"/.test(app), "app.js 감시 서브탭에 죠스바");
  check(/GOLD5 = \{ vx: 2\.0, rise: 2\.0, cap: 10\.0, amt: 9e9/.test(app), "app.js GOLD5 확정 수식 상수");
  console.log("[정적] index.html·sw.js·style.css·app.js v58 통과");

  const jaws = JSON.parse(fs.readFileSync(path.join(dataDir, "jawsbar.json"), "utf8"));
  const kept = jaws.rows.filter((r) => !(r.excl || []).length);
  const excluded = jaws.rows.filter((r) => (r.excl || []).length);

  // ---------- 2) #/jawsbar ----------
  {
    const { w, errors } = boot("#/jawsbar");
    await waitText(w, (win) => !!win.document.querySelector(".jb-row"));
    await sleep(80);
    check(errors.length === 0, "죠스바 부팅 오류 0: " + errors.join(" / "));
    const sub = Array.from(w.document.querySelectorAll(".subnav a")).map((a) => `${a.textContent.trim()}=${a.getAttribute("href")}`);
    check(sub.includes("죠스바=#/jawsbar"), "감시 서브탭에 죠스바: " + sub.join(","));
    check(w.document.querySelector(".subnav a.on")?.textContent.trim() === "죠스바", "죠스바 서브탭 활성");

    const cells = Array.from(w.document.querySelectorAll(".sig-sum .sig-cell")).map((c) => c.textContent.replace(/\s+/g, " ").trim());
    check(cells.length === 4, "요약 카드 4칸");
    check(new RegExp("죠스바 종목\\s*" + kept.length).test(cells[0]), "요약: 죠스바 종목 " + kept.length + " → " + cells[0]);
    check(new RegExp("D\\+10 이내\\s*" + kept.filter((r) => r.D <= 10).length).test(cells[1]), "요약: D+10 이내 → " + cells[1]);
    check(new RegExp("경고·스팩 제외\\s*" + excluded.length).test(cells[3]), "요약: 경고·스팩 제외 " + excluded.length + " → " + cells[3]);

    const rows = Array.from(w.document.querySelectorAll(".jb-list")[0].querySelectorAll(".jb-row"));
    check(rows.length === Math.min(120, kept.length), "종목줄 수 = " + rows.length);
    const first = kept[0];
    const r0 = rows[0];
    check(r0.textContent.includes(first.name) && r0.textContent.includes(first.code), "첫 줄 종목명·코드: " + first.name);
    const lv = Array.from(r0.querySelectorAll(".jb-lv .lv")).map((el) => el.textContent.replace(/\s+/g, ""));
    check(lv.length === 4, "레벨 4칸 (죠·스·바·매도+10%)");
    const won = (v) => Math.round(v).toLocaleString("ko-KR");
    check(lv[0] === "죠" + won(first.jaws) && lv[1] === "스" + won(first.s) && lv[2] === "바" + won(first.bar) && lv[3] === "매도+10%" + won(first.target10),
      "레벨 값: " + lv.join(" / "));
    check(new RegExp("D\\+" + first.D).test(r0.textContent), "D+ 표시");
    check(r0.textContent.includes(first.status), "위치 배지: " + first.status);
    check(r0.querySelector(".jb-badge")?.className.includes("st-"), "배지 클래스 st-*");
    check(new RegExp("상한가").test(r0.textContent) && /\d{2}\/\d{2}/.test(r0.textContent), "상한가 날짜 표시");
    check(!!r0.getAttribute("href") && r0.getAttribute("href").startsWith("#/company/"), "종목 줄 링크 #/company/<코드>");

    // D+10 필터
    w.document.querySelector('[data-jbd="10"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(80);
    const n10 = Array.from(w.document.querySelectorAll(".jb-list")[0].querySelectorAll(".jb-row")).length;
    check(n10 === Math.min(120, kept.filter((r) => r.D <= 10).length), "D+10 필터: " + n10 + "줄");
    // 위치 필터 (D+10 안에서 죠 근처)
    w.document.querySelector('[data-jbst="죠 근처"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(80);
    const near = Array.from(w.document.querySelectorAll(".jb-list")[0].querySelectorAll(".jb-row"));
    const expectNear = kept.filter((r) => r.D <= 10 && r.status === "죠 근처").length;
    check(near.length === Math.min(120, expectNear), "위치 필터(죠 근처 · D+10): " + near.length + "줄 (기대 " + expectNear + ")");
    check(near.every((r) => r.querySelector(".jb-badge")?.textContent.trim() === "죠 근처"), "위치 필터 결과 배지 모두 죠 근처");
    // 새로고침
    w.document.getElementById("jb-refresh").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await waitText(w, (win) => !!win.document.querySelector(".jb-row"));
    check(errors.length === 0, "죠스바 필터·새로고침 오류 0: " + errors.join(" / "));
    // 경고·스팩 제외 접기
    const det = w.document.querySelector("details.jb-excl");
    check(!!det && det.querySelector("summary").textContent.includes("경고·스팩 제외 종목 " + excluded.length), "제외 접기: " + (det && det.querySelector("summary").textContent.trim()));
    console.log("[죠스바] 라우트·요약·종목줄·레벨·필터·제외 접기 통과 (" + kept.length + "종목 · 제외 " + excluded.length + ")");
  }

  // ---------- 3) #/history — 5분봉 확정 수식 goldStrict (합성 golden.json) ----------
  {
    const mk = (code, name, vx, rise, amt, extra = {}) => ({
      tf: "5", code, name, bar: "202612291415", date: "2026-12-29", c: 1000, h: 1010, l: 990,
      vx, rise, amt, ago: 0, days: 0, n: 1, thin: false, vs: 0, excl: [], warn: [],
      day_amt: amt, amt1000: false, hi52_flag: null, ...extra,
    });
    const g = {
      updated_at: "2026-12-29T15:47:00+09:00", today: "2026-12-29", closed: true,
      def: { d: { vx: 6.0, rise: 5.0 }, 60: { vx: 3.0, rise: 2.0 }, 5: { vx: 2.0, rise: 2.0 } },
      loose: { vx: 2.0, rise: 1.0 }, window: { d: 20, 60: 14, 5: 40 },
      filters: {}, rows: [
        mk("111111", "통과hit5", 3.16, 4.74, 12_000_000_000, { hit5: true, bar: "202612290905" }),
        mk("222222", "반올림hit5", 2.0, 3.47, 14_390_000_000, { hit5: true, bar: "202612291210" }),
        mk("333333", "vx2.0탈락", 2.0, 3.0, 20_000_000_000, { bar: "202612291210" }),
        mk("444444", "캡초과탈락", 2.5, 10.5, 20_000_000_000, { bar: "202612291210" }),
        mk("555555", "90억정확탈락", 2.5, 3.0, 9_000_000_000, { bar: "202612291210" }),
        mk("666666", "hit5거짓탈락", 2.5, 3.0, 10_000_000_000, { hit5: false, bar: "202612291210" }),
        { ...mk("777777", "일봉", 7.0, 6.0, 20_000_000_000), tf: "d", bar: "2026-12-29" },
      ],
    };
    const { w, errors } = boot("#/history", { "golden.json": g });
    await waitText(w, (win) => !!win.document.querySelector(".hist-sum"));
    await sleep(80);
    check(errors.length === 0, "알림 내역 부팅 오류 0: " + errors.join(" / "));
    const sum = Array.from(w.document.querySelectorAll(".hist-sum .sig-cell")).map((c) => c.textContent.replace(/\s+/g, " ").trim());
    check(/5분봉 신호\s*2/.test(sum[0]), "5분봉 확정 수식 충족 2건만(통과hit5·반올림hit5): " + sum[0]);
    const txt = w.document.getElementById("app").textContent;
    check(/통과hit5/.test(txt) && /반올림hit5/.test(txt), "통과 종목 표시");
    check(!/vx2\.0탈락|캡초과탈락|90억정확탈락|hit5거짓탈락|일봉/.test(txt), "탈락 종목(2.0배·캡 초과·90억 정확·hit5 거짓·일봉) 미표시");
    console.log("[5분봉 확정 수식] 알림 내역 필터 통과 (hit5 우선 · 옛 줄은 vx>2·2~10%·90억 초과)");
  }

  // ---------- 4) #/entry 상단 죠스바 버튼 ----------
  {
    const { w, errors } = boot("#/entry");
    await waitText(w, (win) => !!win.document.querySelector(".page-head"));
    await sleep(80);
    const btns = Array.from(w.document.querySelectorAll(".page-head .btn")).map((a) => a.getAttribute("href") + ":" + a.textContent.trim());
    check(btns.includes("#/jawsbar:죠스바 →"), "타점 화면 상단 죠스바 버튼: " + btns.join(","));
    check(errors.length === 0, "타점 부팅 오류 0: " + errors.join(" / "));
    console.log("[타점] 상단 죠스바 버튼 통과");
  }

  console.log("v58 UI smoke PASSED (" + passed + " checks)");
  process.exit(0);
})().catch((e) => { console.error("SMOKE_FAIL", e && e.stack || e); process.exit(1); });
