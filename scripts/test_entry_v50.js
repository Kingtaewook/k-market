/* v50 1단계 테스트 — assets/app.js 의 실제 zoneState · zoneBadge · entryView · entryWhy 코드를 그대로 읽어 실행한다.
 *
 * 실행(저장소 루트에서):  node scripts/test_entry_v50.js [entry.json] [warnings.json]
 *   인자를 주지 않으면 data/entry.json · data/warnings.json 을 쓴다.
 *   검증용 스냅샷(2026-12-24 20:12 KST)으로 돌리려면:
 *   node scripts/test_entry_v50.js ../kmarket-v50-review/entry.json ../kmarket-v50-review/warnings.json
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const root = path.resolve(__dirname, "..");
const entryPath = process.argv[2] || path.join(root, "data/entry.json");
const warnPath = process.argv[3] || path.join(root, "data/warnings.json");

// ---- assets/app.js 에서 v50 존 판정 · A/B 뷰 블록만 그대로 잘라 실행 ----
const src = fs.readFileSync(path.join(root, "assets/app.js"), "utf8");
const start = src.indexOf("const ZONE_NEAR = 0.03;");
const end = src.indexOf("function zoneResistance");
if (start < 0 || end < 0 || end <= start) throw new Error("app.js 에서 v50 존 판정 블록을 찾지 못함");
const block = src.slice(start, end);
const sandbox = {
  isNum: (v) => typeof v === "number" && isFinite(v),
  won: (v) => (typeof v === "number" && isFinite(v) ? Math.round(v).toLocaleString("ko-KR") : "–"),
  esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
  ENTRY: null,
  console,
};
vm.createContext(sandbox);
vm.runInContext(block + "\nthis.__api = { zoneState, zoneLines, zoneBadgeText, zoneBadge, entryView, entryWhy, ZONE_NEAR };", sandbox);
const api = sandbox.__api;

// entryBadge(EN_ST 포함)도 실제 app.js 코드 그대로 잘라 실행한다.
const bStart = src.indexOf("const EN_ST = {");
const bEnd = src.indexOf("function entryCard(it)");
if (bStart < 0 || bEnd < 0 || bEnd <= bStart) throw new Error("app.js 에서 entryBadge 블록을 찾지 못함");
vm.runInContext(src.slice(bStart, bEnd) + "\nthis.__badge = entryBadge;", sandbox);
const entryBadge = sandbox.__badge;

let passed = 0;
function check(cond, msg) { assert.ok(cond, msg); passed++; }

// ---- 1) 경계값 테스트 ----
const MA = { daily_ma: { ma5: 100, ma10: 110, ma20: 120 } };
const at = (p, extra = {}) => api.zoneState({ price: p, ...MA, ...extra });

let z = at(80);
check(z.state === "below" && Math.abs(z.gap - (80 / 100 - 1)) < 1e-12 && Array.isArray(z.levels) && z.levels.length === 0
  && z.top === 120 && z.bottom === 100 && z.lines.length === 3, "p < bottom → below, gap 음수, levels []");
check(api.zoneBadgeText(z) === "이탈 -20.0%", "below 배지 문구");
const belowHtml = api.zoneBadge(z);
check(belowHtml.includes('class="zst below"') && belowHtml.includes("3선 하단(최솟값) 이탈 — 추세 눌림 후보 제외"), "below 배지 클래스·툴팁");

z = at(100);   // p === bottom
check(z.state === "reached" && z.levels.join(",") === "B1,B2,B3" && api.zoneBadgeText(z) === "도달 B1~B3", "p === bottom → reached (하단 포함)");
z = at(105);
check(z.state === "reached" && z.levels.join(",") === "B2,B3" && api.zoneBadgeText(z) === "도달 B2·B3", "구간 안 → reached, 현재가 아래 선만 levels");
z = at(120);   // p === top
check(z.state === "reached" && z.levels.join(",") === "B3" && api.zoneBadgeText(z) === "도달 B3", "p === top → reached");
z = at(120 * 1.005);
check(z.state === "near" && api.zoneBadgeText(z) === "근접 +0.5%", "p === top*1.005 → near (상단 초과 0.5%도 근접)");
z = at(120 * 1.03);
check(z.state === "near" && api.zoneBadgeText(z) === "근접 +3.0%", "p === top*1.03 → near (경계 포함)");
z = at(120 * 1.03 + 0.001);
check(z.state === "wait" && api.zoneBadgeText(z) === "대기 +3.0%", "p > top*1.03 → wait");
check(at(null).state === "none", "price: null → none");
check(api.zoneState({ price: 100, daily_ma: {} }).state === "none", "daily_ma: {} → none");
check(api.zoneState({ price: 100 }).state === "none", "daily_ma 없음 → none");
check(api.zoneState({ price: 100, daily_ma: { ma5: null, ma10: undefined, ma20: NaN } }).state === "none", "선 값 비숫자 → none");
z = api.zoneState({ price: 100, daily_ma: { ma5: 100 } });
check(z.state === "reached" && z.levels.join(",") === "B1" && api.zoneBadgeText(z) === "도달 B1", "선 1개 → reached B1");
z = api.zoneState({ price: 99, daily_ma: { ma5: 100 } });
check(z.state === "below" && api.zoneBadgeText(z) === "이탈 -1.0%", "선 1개 아래 → below");
// 선 배열이 뒤집혀도(ma5 > ma20) 최솟값/최댓값으로 동일 판정
z = api.zoneState({ price: 105, daily_ma: { ma5: 130, ma10: 110, ma20: 100 } });
check(z.state === "reached" && z.levels.join(",") === "B1,B2", "선 순서 무관 — 최솟값·최댓값 기준");
console.log(`[경계값] ${passed}개 통과`);

// ---- 2) 2026-12-24 스냅샷 분류 재현 및 수정 후 검증 ----
const E = JSON.parse(fs.readFileSync(entryPath, "utf8"));
const W = JSON.parse(fs.readFileSync(warnPath, "utf8"));
const EXCL = ["관리종목", "거래정지", "단기과열", "투자경고", "투자위험"];
const SPAC = /스팩|SPAC/i;
const excluded = (it) => (W.w[it.code] || []).some((x) => EXCL.includes(x)) || SPAC.test(it.name || "");

const liveOld = E.items.filter((it) => it.status !== "broken");          // v49 기준 활성
const base80 = liveOld.filter((it) => !excluded(it));                     // 기본 후보 80건
const cnt = { reached: 0, below: 0, near: 0, wait: 0, none: 0 };
const views = { trigger: 0, near: 0, watching: 0, observe: 0, broken: 0, none: 0 };
const belowList = [], aboveList = [];
for (const it of base80) {
  const zs = api.zoneState(it);
  cnt[zs.state]++;
  const v = api.entryView(it);
  views[v.stat]++;
  if (zs.state === "below") belowList.push(it);
  if (zs.state === "below" && it.status !== "broken") aboveList.push(it);
}
console.log(`[스냅샷] as_of ${E.as_of} · 활성 ${liveOld.length} · 기본 후보 ${base80.length}`);
console.log(`[존 상태] reached ${cnt.reached} · below ${cnt.below} · near ${cnt.near} (상단 0.5% 이내 포함) · wait ${cnt.wait} · none ${cnt.none}`);
console.log(`[v50 상태] trigger ${views.trigger} · near ${views.near} · watching ${views.watching} · observe ${views.observe} · broken ${views.broken} · none ${views.none}`);
console.log(`[하단 이탈 ${belowList.length}] ` + belowList.map((it) => `${it.code} ${it.name} ${api.zoneBadgeText(api.zoneState(it))}`).join(" | "));
check(base80.length === 80, "기본 후보 80건");
check(cnt.reached === 17, `reached == 17 (실제 ${cnt.reached})`);
check(cnt.below === 6, `below == 6 (실제 ${cnt.below})`);
check(cnt.near === 16 && cnt.wait === 41 && cnt.reached + cnt.below + cnt.near + cnt.wait === 80, "near 16(상단 초과 3건 포함) + wait 41 = 80");

// ---- 3) 491000 리브스메드 ----
const it491 = E.items.find((it) => it.code === "491000");
check(!!it491, "491000 존재");
const z491 = api.zoneState(it491);
check(z491.state === "below", "491000 zoneState.state === below");
check((it491.price < z491.bottom) && api.zoneBadgeText(z491) === "이탈 -19.5%", `491000 배지 '${api.zoneBadgeText(z491)}'`);
const v491 = api.entryView(it491);
check(v491.a === "broken" && v491.stat === "broken", "491000 A 이탈");
check(v491.observe === true && v491.b === "trigger", "491000 B 과매도 관찰");
check(v491.cross === "seq", "491000 순차 교차");
check(v491.strict === false, "491000 엄격 조건 탈락");
const why491 = api.entryWhy(it491);
check(why491.includes("A 이탈") && why491.includes("B 과매도 반등 관찰") && why491.includes("순차 교차") && why491.includes("엄격 조건 아님"), "491000 v50 이유 문구");
check(!api.zoneBadgeText(z491).includes("도달"), "491000 은 '도달'이 아니다");
sandbox.ENTRY = E;
const badge491 = entryBadge(it491);
check(badge491.includes("A 이탈") && badge491.includes("B 과매도 관찰") && badge491.includes("순차 교차"), "491000 배지에 A 이탈·B 과매도 관찰·순차 교차");
check(!badge491.includes("도달") && !badge491.includes(">타점<") && !badge491.includes("엄격 충족"), "491000 배지에 도달·타점·엄격 충족 없음");
console.log(`[491000 배지] ${badge491.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}`);
console.log(`[491000] zone=${z491.state} (${api.zoneBadgeText(z491)}) · a=${v491.a} · b=${v491.b} · cross=${v491.cross} · strict=${v491.strict} · stat=${v491.stat}`);
console.log(`[491000 이유] ${why491}`);

// below 6건 모두 v50 보기에서 A 이탈 또는 B 관찰로 분류되고 '도달'로 집계되지 않는다
for (const it of belowList) {
  const v = api.entryView(it);
  check(v.stat !== "none" && (v.stat === "broken" || v.stat === "observe"), `${it.code} below → broken/observe`);
  check(!api.zoneBadge(api.zoneState(it)).includes("도달"), `${it.code} below 배지에 도달 없음`);
}
console.log(`[검증] 경계값 + 스냅샷 + 491000 — 총 ${passed}개 단언 통과`);
