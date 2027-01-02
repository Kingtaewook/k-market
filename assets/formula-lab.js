/* K-Market v62 (2027-01-02) 1단계 — 「수식 연구실」 모듈 (시안 이식 · 4가지)
 *
 *   ① 안전한 자체 수식 파서(compile · eval 없음) — 사칙연산·비교·&&/||/AND/OR·괄호·! · 3값 논리(true/false/null)
 *        - 값이 없는 항목(null · 미확인)은 통과(true)로 세지 않는다. null && false = false, null && true = null.
 *        - 쓰는 변수는 아래 VARS 11개뿐 — 나머지 이름은 한국어 오류로 막는다(2단계 변수는 따로 안내).
 *        - 변수 값은 기존 판정 모듈 assets/conditions.js(KM_COND)의 evalGold3·evalYellow 와 같은 기준으로 entry.json 항목에서 뽑는다.
 *   ② 홈 「홈형 / 보드형」 전환 스위치 (localStorage km-home-view-v62)
 *        - 보드형: 실제 entry.json 상태별 집계(전체·타점 충족·타점 근접·눌림 대기·추세 이탈) · 내 수식 통과만 보기 · 교차까지 비교 모달
 *   ③ 나의 복기 노트 (localStorage km-review-notes-v62 · 최대 80건) — 그때의 수식·통과 요약과 함께 저장/삭제/불러오기
 *   ④ 갤럭시 워치 알림 미리보기 모달 — 원형 베젤 + 알림 순간 토글 3종 (localStorage km-watch-preview-v62)
 *        - 실제 진동·푸시 발송·워치 연동은 없다. 화면 체험용임을 모달 안에 분명히 적는다.
 *
 *   v60·v61 의 저장 키(km-mycond-v1 · km-tc-v51 …)와 데이터 파일은 건드리지 않는다.
 *   화면(assets/app.js)은 KM_LAB 의 view / viewSwitchHtml / boardHtml / formulaPageHtml / bind / openWatchModal 만 쓴다.
 */
(function (root, C) {
  "use strict";

  const V_FORMULA = "km-formula-v62";
  const V_VIEW = "km-home-view-v62";
  const V_NOTES = "km-review-notes-v62";
  const V_WATCH = "km-watch-preview-v62";
  const MAX_EXPR = 260;
  const MAX_SAVED = 20;
  const MAX_NOTES = 80;
  const MAX_NOTE_TEXT = 600;

  // ------------------------------------------------------------ 안전한 저장소 (localStorage 막히면 이번 창에서만 유지)
  const mem = {};
  let blocked = false;
  const hasMem = (key) => Object.prototype.hasOwnProperty.call(mem, key);
  // localStorage 가 막혔을 때만 mem 을 쓴다. 정상일 때는 localStorage 값만 본다(지운 값이 메모리에서 되살아나지 않게).
  function readRaw(key) {
    if (blocked && hasMem(key)) return mem[key];
    try {
      const v = root.localStorage.getItem(key);
      if (v != null) return v;
    } catch { blocked = true; if (hasMem(key)) return mem[key]; }
    return null;
  }
  function writeRaw(key, val) {
    mem[key] = val;
    try { root.localStorage.setItem(key, val); blocked = false; return true; } catch { blocked = true; return false; }
  }
  function parseJSON(str) { try { return JSON.parse(str); } catch { return null; } }

  // ------------------------------------------------------------ 포맷 도우미
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isN = (v) => typeof v === "number" && isFinite(v);
  const num = (v, d) => (isN(v) ? v.toLocaleString("ko-KR", { minimumFractionDigits: d == null ? 0 : d, maximumFractionDigits: d == null ? 0 : d }) : "미확인");
  const won = (v) => (isN(v) ? Math.round(v).toLocaleString("ko-KR") + "원" : "미확인");
  function kstNow(ms) {
    const t = new Date((ms == null ? Date.now() : ms) + 9 * 3600000);
    return t.toISOString().slice(0, 16).replace("T", " ");
  }
  const fmtAsOf = (iso) => String(iso || "").replace("T", " ").slice(0, 16) || "기준 시각 미확인";

  // ------------------------------------------------------------ 수식 변수 (실제 entry.json 자료가 있는 것만)
  // 변수 이름 → 사전 설명. BOOL_SET 에 든 변수만 참/거짓 조건으로 쓸 수 있다.
  const VARS = {
    GOLD3: "황금봉이 일봉 5·10·20선 위(3선 위)에서 발생 — 참/거짓",
    GV: "황금봉 직전 봉 대비 거래량 배수 · 황금봉이 없으면 미확인",
    C: "현재가(원)",
    MA5: "일봉 5일선(원)",
    MA10: "일봉 10일선(원)",
    MA20: "일봉 20일선(원)",
    RSI: "현재 60분봉 RSI(14)",
    RMIN: "최근 5봉 최저 RSI(14) · 14 이하가 주땡이",
    YELLOW: "노란신호 확정 — 최근 마감 60분봉에서 스토캐스틱·MACD 동시 상향 교차(자체 근사) — 참/거짓",
    STO_UP: "스토캐스틱(12,5,5) 상향 교차 · 최근 2봉 안 — 참/거짓",
    MACD_UP: "MACD(12,26,9) 상향 교차 · 최근 2봉 안 — 참/거짓",
  };
  const BOOL_SET = { GOLD3: true, YELLOW: true, STO_UP: true, MACD_UP: true };
  const VAR_ORDER = ["GOLD3", "GV", "C", "MA5", "MA10", "MA20", "RSI", "RMIN", "YELLOW", "STO_UP", "MACD_UP"];
  // 시안에는 있지만 K-Market 에 아직 5분봉 원시 자료가 없어 2단계로 남긴 변수
  const LATER = {
    VWAP: "당일 거래량 가중 평균가",
    ORH: "09:00~09:30 오전 고점",
    AMT: "당일 누적 거래대금",
    VX: "직전 5분봉 대비 거래량 배수",
    BREAK: "오전 고점 신규 상향 돌파",
    AVWAP: "황금봉 기준 평균가",
  };
  const OP_TOKENS = ["AND", "OR", "(", ")", "<=", ">=", "==", "!=", ">", "<", "+", "-", "*", "/"];

  const DEFAULT_EXPR = "GOLD3 && C <= MA5 && C >= MA10";
  const PRESETS = [
    ["기본 눌림", DEFAULT_EXPR],
    ["네 조건 모두", "GOLD3 && C <= MA5 && C >= MA10 && RMIN <= 14 && YELLOW"],
    ["황금봉 · 거래량 5배↑", "GOLD3 && C <= MA5 && C >= MA10 && GV >= 5"],
    ["노란신호까지", "GOLD3 && YELLOW"],
    ["주땡이 구간", "RMIN <= 14 && C >= MA10"],
  ];

  // ------------------------------------------------------------ ① 수식 파서 (eval · Function 없음)
  const PREC = { "||": 1, "&&": 2, "==": 3, "!=": 3, ">": 3, "<": 3, ">=": 3, "<=": 3, "+": 4, "-": 4, "*": 5, "/": 5 };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function symbolMessage(t) {
    if (!t) return "수식이 연산자에서 끝났어요. 뒤에 변수나 숫자를 적어 주세요.";
    if (t === "=") return '"=" 기호는 쓸 수 없어요. 같다는 ==, 다르다는 !=로 적어 주세요.';
    if (t === "&") return '"&" 기호는 쓸 수 없어요. 그리고(AND)는 && 또는 AND로 적어 주세요.';
    if (t === "|") return '"|" 기호는 쓸 수 없어요. 또는(OR)는 || 또는 OR로 적어 주세요.';
    if (t === ")") return "여는 괄호 ( 가 빠졌거나 괄호 순서가 맞지 않아요.";
    return '"' + t + '"는 변수 자리에 올 수 없어요. 연산자와 괄호를 확인해 주세요.';
  }
  // compile(식) → function(변수값 객체) → true | false | null(미확인)
  // 문법이 틀리면 Error(한국어 메시지)를 던진다.
  function compile(raw) {
    const src = String(raw == null ? "" : raw).trim();
    if (!src || src.length > MAX_EXPR) throw new Error("수식은 1~260자로 적어 주세요.");
    const s = src.toUpperCase().replace(/\bAND\b/g, "&&").replace(/\bOR\b/g, "||");
    const list = s.match(/[A-Z_][A-Z_0-9]*|\d+(\.\d+)?|&&|\|\||<=|>=|==|!=|[()!<>+*/-]|\S/g) || [];
    let i = 0;
    const atom = (kind, get) => ({ kind, get });
    function parse(start) {
      const t = list[i++];
      let a;
      if (t === "(") {
        a = parse(1);
        if (list[i++] !== ")") throw new Error("닫는 괄호가 필요합니다.");
      } else if (t === "!" || t === "-") {
        const v = parse(6);
        if (v.kind !== (t === "!" ? "b" : "n")) throw new Error(t === "!" ? "! 뒤에는 조건(참/거짓)이 와야 합니다." : "- 뒤에는 숫자가 와야 합니다.");
        a = atom(v.kind, (x) => { const n = v.get(x); return n == null ? null : t === "!" ? !n : -n; });
      } else if (t && /^\d/.test(t)) {
        if (!isFinite(+t)) throw new Error("숫자가 너무 큽니다.");
        a = atom("n", () => +t);
      } else if (t && /^[A-Z_]/.test(t)) {
        if (has(LATER, t)) throw new Error(t + "(" + LATER[t] + ")은 아직 자료를 수집하지 않아 2단계에서 지원합니다.");
        if (!has(VARS, t)) throw new Error('"' + t + '"라는 변수는 없어요. 변수 사전의 변수만 쓸 수 있어요.');
        const isBool = has(BOOL_SET, t);
        a = atom(isBool ? "b" : "n", (x) => {
          const v = x ? x[t] : null;
          if (v == null) return null;
          if (isBool) return v === true ? true : v === false ? false : null;
          return isN(v) ? v : null;
        });
      } else throw new Error(symbolMessage(t));
      while (PREC[list[i]] >= start) {
        const op = list[i++], p = PREC[op], l = a, r = parse(p + 1);
        if (l.kind !== r.kind || (p < 3 && l.kind !== "b") || ((p > 3 || (p === 3 && op !== "==" && op !== "!=")) && l.kind !== "n"))
          throw new Error("조건과 숫자를 구분하세요. 예를 들어 RSI <= 14처럼 적습니다.");
        a = atom(p <= 3 ? "b" : "n", (x) => {
          const u = l.get(x), v = r.get(x);
          if (op === "&&") return u === false || v === false ? false : u == null || v == null ? null : true;
          if (op === "||") return u === true || v === true ? true : u == null || v == null ? null : false;
          if (u == null || v == null) return null;
          if (p > 3) {
            const n = op === "+" ? u + v : op === "-" ? u - v : op === "*" ? u * v : u / v;
            return isFinite(n) ? n : null;
          }
          return op === "==" ? u === v : op === "!=" ? u !== v : op === ">" ? u > v : op === "<" ? u < v : op === ">=" ? u >= v : u <= v;
        });
      }
      return a;
    }
    const res = parse(1);
    if (i !== list.length) {
      const left = list[i];
      if (left === "=" || left === "&" || left === "|" || left === ";") throw new Error(symbolMessage(left));
      throw new Error("연산자 또는 괄호를 확인하세요.");
    }
    if (res.kind !== "b") throw new Error("비교 조건을 완성하세요. 예를 들어 C >= MA10처럼 적습니다.");
    return res.get;
  }

  // ------------------------------------------------------------ 변수 값 뽑기 (entry.json 항목 → 변수 객체)
  function condParams() {
    const base = C && C.SCHEMA && C.SCHEMA.params ? C.SCHEMA.params : null;
    return base ? { ...base } : { cross_within: 2 };
  }
  function pullOf(x) {
    return x && isN(x.C) && isN(x.MA5) && isN(x.MA10) ? x.C <= x.MA5 && x.C >= x.MA10 : null;
  }
  function rowOf(it) {
    const o = it && typeof it === "object" ? it : {};
    const ma = o.daily_ma && typeof o.daily_ma === "object" ? o.daily_ma : {};
    const pb = o.pullback && typeof o.pullback === "object" ? o.pullback : {};
    const rsi = o.rsi && typeof o.rsi === "object" ? o.rsi : {};
    const P = condParams();
    const crossWithin = isN(P.cross_within) ? P.cross_within : 2;
    const lastComplete = typeof o.bar_complete === "boolean" ? o.bar_complete : null;

    // GOLD3 · GV — conditions.js 의 evalGold3 와 같은 기준(pos·above_all)
    let GOLD3 = null, GV = null;
    if (has(o, "gold_bar")) {
      const gb = o.gold_bar && typeof o.gold_bar === "object" ? o.gold_bar : null;
      if (!gb) { GOLD3 = false; GV = null; }
      else if (C && typeof C.evalGold3 === "function") {
        try {
          const g = C.evalGold3(o, P);
          GOLD3 = g.state === "unknown" ? null : g.above === true;
          GV = g.occurred && isN(g.vx) ? g.vx : null;
        } catch { GOLD3 = null; GV = isN(gb.vx) ? gb.vx : null; }
      } else {
        GOLD3 = typeof gb.above_all === "boolean" ? gb.above_all : gb.pos === "above_all" ? true : gb.pos ? false : null;
        GV = isN(gb.vx) ? gb.vx : null;
      }
    }

    // YELLOW — conditions.js 의 evalYellow 상태 그대로 (pass → 참, fail → 거짓, 잠정·미확인 → null)
    let YELLOW = null;
    const y = o.yellow && typeof o.yellow === "object" ? o.yellow : null;
    if (y && typeof y.state === "string") {
      YELLOW = y.state === "pass" ? true : y.state === "fail" ? false : null;
    } else if (C && typeof C.evalYellow === "function" && o.stoch && o.macd) {
      try {
        const r = C.evalYellow(o, P, lastComplete);
        YELLOW = r.state === "pass" ? true : r.state === "fail" ? false : null;
      } catch { YELLOW = null; }
    }

    // STO_UP · MACD_UP — 최근 cross_within(2)봉 안 상향 교차, 이번 봉이 미완성이면 잠정 → null
    const crossVar = (x) => {
      if (!x || typeof x !== "object" || !has(x, "cross_ago")) return null;
      const ago = isN(x.cross_ago) ? x.cross_ago : null;
      if (ago === null) return false;
      if (ago > crossWithin) return false;
      if (ago === 0 && lastComplete === false) return null;
      return true;
    };

    return {
      C: isN(o.price) ? o.price : null,
      MA5: isN(ma.ma5) ? ma.ma5 : isN(pb.ma5) ? pb.ma5 : null,
      MA10: isN(ma.ma10) ? ma.ma10 : isN(pb.ma10) ? pb.ma10 : null,
      MA20: isN(ma.ma20) ? ma.ma20 : isN(pb.ma20) ? pb.ma20 : null,
      GV: GV,
      GOLD3: GOLD3,
      RSI: isN(rsi.value) ? rsi.value : null,
      RMIN: isN(rsi.rsi_min) ? rsi.rsi_min : null,
      YELLOW: YELLOW,
      STO_UP: crossVar(o.stoch),
      MACD_UP: crossVar(o.macd),
    };
  }
  function safeRun(fn, x) {
    try { const v = fn(x); return v === true ? true : v === false ? false : null; } catch { return null; }
  }
  // evalSet(식, 항목[]) → { rows:[{it,x,v}], total, pass(===true 만), fail, unknown }
  function evalSet(expr, items) {
    let fn;
    try { fn = compile(expr); } catch (e) { return { error: e.message, rows: [], total: 0, pass: 0, fail: 0, unknown: 0 }; }
    const rows = (Array.isArray(items) ? items : []).map((it) => {
      const x = rowOf(it);
      return { it, x, v: safeRun(fn, x) };
    });
    return {
      rows, total: rows.length,
      pass: rows.filter((r) => r.v === true).length,
      fail: rows.filter((r) => r.v === false).length,
      unknown: rows.filter((r) => r.v == null).length,
    };
  }

  // ------------------------------------------------------------ 수식 저장소 (km-formula-v62 · 최대 20개)
  function loadFormulas() {
    const d = { v: 1, active: "", saved: [] };
    const raw = parseJSON(readRaw(V_FORMULA));
    if (!raw || typeof raw !== "object") return d;
    if (typeof raw.active === "string") d.active = raw.active;
    if (Array.isArray(raw.saved)) {
      d.saved = raw.saved
        .filter((f) => f && typeof f.id === "string" && typeof f.name === "string" && typeof f.expr === "string")
        .slice(0, MAX_SAVED)
        .map((f) => ({ id: f.id, name: String(f.name).slice(0, 30), expr: String(f.expr).slice(0, MAX_EXPR), at: typeof f.at === "string" ? f.at : "" }));
    }
    return d;
  }
  function persistFormulas(st) { return writeRaw(V_FORMULA, JSON.stringify({ v: 1, active: String(st.active || ""), saved: (st.saved || []).slice(0, MAX_SAVED) })); }
  let flashMsg = "";
  function activeInfo() {
    const st = loadFormulas();
    if (st.active) {
      try {
        compile(st.active);
        const hit = st.saved.find((f) => f.expr === st.active);
        return { expr: st.active, custom: true, name: hit ? hit.name : "", id: hit ? hit.id : "" };
      } catch { /* 저장된 식이 깨졌으면 기본값 */ }
    }
    return { expr: DEFAULT_EXPR, custom: false, name: "기본 눌림", id: "" };
  }
  function activeExpr() { return activeInfo().expr; }
  // 이름 붙여 저장 + 적용. name 이 비면 적용만 한다.
  function applyFormula(expr, name) {
    const value = String(expr == null ? "" : expr).trim();
    try { compile(value); } catch (e) { return { error: e.message }; }
    const st = loadFormulas();
    const label = String(name == null ? "" : name).trim().replace(/\s+/g, " ").slice(0, 30);
    if (label) {
      const rest = st.saved.filter((f) => f.name !== label);
      if (rest.length >= MAX_SAVED) return { error: "저장 공간이 가득 찼어요(최대 " + MAX_SAVED + "개). 기존 수식을 먼저 삭제해 주세요." };
      const item = { id: "f" + Date.now() + Math.floor(Math.random() * 1000), name: label, expr: value, at: new Date().toISOString() };
      while (rest.some((f) => f.id === item.id)) item.id += "0";
      st.saved = [item, ...rest];
      st.active = value;
      persistFormulas(st);
      flashMsg = "「" + label + "」 수식을 저장하고 적용했어요.";
      return { ok: true, id: item.id };
    }
    st.active = value;
    persistFormulas(st);
    flashMsg = "수식을 적용했어요. (이름을 비워 저장은 하지 않았습니다)";
    return { ok: true, id: "" };
  }
  function applySaved(id) {
    const st = loadFormulas(), f = st.saved.find((x) => x.id === id);
    if (!f) return { error: "저장한 수식을 찾지 못했어요." };
    try { compile(f.expr); } catch (e) { return { error: "저장된 수식을 다시 확인해 주세요: " + e.message }; }
    st.active = f.expr;
    persistFormulas(st);
    flashMsg = "「" + f.name + "」 수식을 적용했어요.";
    return { ok: true, id: f.id };
  }
  function removeSaved(id) {
    const st = loadFormulas();
    st.saved = st.saved.filter((x) => x.id !== id);
    persistFormulas(st);
    return { ok: true };
  }
  function resetFormula() {
    const st = loadFormulas();
    st.active = "";
    persistFormulas(st);
    flashMsg = "기본 수식(기본 눌림)을 적용했어요.";
    return { ok: true };
  }

  // ------------------------------------------------------------ ② 홈 보기 전환 (홈형 / 보드형 · km-home-view-v62)
  function view() { return readRaw(V_VIEW) === "board" ? "board" : "home"; }
  function setView(v) { writeRaw(V_VIEW, v === "board" ? "board" : "home"); return view(); }
  function viewSwitchHtml(v) {
    const cur = v === "board" ? "board" : "home";
    const btn = (k, label) => '<button type="button" data-lb-view="' + k + '" class="' + (cur === k ? "on" : "") + '" aria-pressed="' + (cur === k) + '">' + label + "</button>";
    return '<div class="lb-homebar"><div class="lb-viewsw" role="group" aria-label="홈 보기 방식">' + btn("home", "홈형") + btn("board", "보드형") + "</div></div>";
  }
  let onlyPass = false;

  const MARK = {
    yes: '<i class="lb-mk yes" aria-label="충족" title="충족">✓</i>',
    no: '<i class="lb-mk no" aria-label="미충족" title="미충족">×</i>',
    unk: '<i class="lb-mk unk" aria-label="미확인" title="미확인">?</i>',
  };
  const mark = (v) => (v === true ? MARK.yes : v === false ? MARK.no : MARK.unk);
  // 비교표에서는 값이 없는 항목을 글자 그대로 「미확인」으로 적는다
  const cmk = (v) => (v === true ? MARK.yes : v === false ? MARK.no : '<span class="lb-unk">미확인</span>');
  const STATUS_KO = { trigger: "타점 충족", near: "타점 근접", watching: "눌림 대기", broken: "추세 이탈" };
  function statusOf(it) {
    if (!it) return "";
    if (it.status === "broken" || it.broken === true) return "broken";
    return STATUS_KO[it.status] ? it.status : "";
  }

  // 상태별 집계 — 기존 「오늘의 후보」 요약(mcStats)과 같은 자료: entry.scanned · counts.{trigger,near,watching,broken}
  function boardCounts(E) {
    const items = E && Array.isArray(E.items) ? E.items : [];
    const c = (E && E.counts) || {};
    const fb = (k) => items.filter((it) => it && (statusOf(it) === k || (k === "broken" && it.a_broken === true))).length;
    return [
      ["전체", isN(E && E.scanned) ? E.scanned : items.length, "total"],
      ["타점 충족", isN(c.trigger) ? c.trigger : fb("trigger"), "trigger"],
      ["타점 근접", isN(c.near) ? c.near : fb("near"), "near"],
      ["눌림 대기", isN(c.watching) ? c.watching : fb("watching"), "watching"],
      ["추세 이탈", isN(c.broken) ? c.broken : fb("broken"), "broken"],
    ];
  }

  function boardHtml(model) {
    const E = model && model.entry ? model.entry : null;
    const head = '<div class="card-head"><div><h2>후보 보드 <span class="lb-asof">실시간 아님 · 저장 자료</span></h2>' +
      '<p class="lb-lede">실제 저장된 검색 결과(entry.json)로 상태별 건수와 「내 수식」 통과 여부를 한 화면에 봅니다.</p></div></div>';
    if (!E || !Array.isArray(E.items) || !E.items.length) {
      return '<section class="card section lb-card lb-board" data-lb-board>' + head +
        '<div class="empty sm">' + (E ? "저장된 검색 결과(entry.json)가 비어 있어 보드를 그릴 수 없어요." : "검색 결과(entry.json)를 불러오는 중이에요…") + "</div></section>";
    }
    const ai = activeInfo();
    const ev = evalSet(ai.expr, E.items);
    const counts = boardCounts(E);
    const cands = model && Array.isArray(model.candidates) ? model.candidates : [];
    const rank = { trigger: 0, near: 1, watching: 2, broken: 3 };
    const rows = ev.rows.slice().sort((a, b) => {
      const pa = a.v === true ? 0 : 1, pb = b.v === true ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const ra = rank[statusOf(a.it)] == null ? 9 : rank[statusOf(a.it)], rb = rank[statusOf(b.it)] == null ? 9 : rank[statusOf(b.it)];
      if (ra !== rb) return ra - rb;
      return String(a.it.name || "").localeCompare(String(b.it.name || ""), "ko");
    }).filter((r) => !onlyPass || r.v === true);

    const totals = '<div class="lb-totals" role="group" aria-label="상태별 종목 수">' + counts.map(([label, n, k]) =>
      '<div class="lb-total k-' + k + '"><small>' + label + '</small><b class="num">' + n + '<i>종목</i></b></div>').join("") + "</div>";

    const list = rows.map((r) => {
      const it = r.it, x = r.x, st = statusOf(it);
      return '<button type="button" class="lb-brow" role="row" data-lb-row="' + esc(it.code) + '">' +
        '<span class="lb-bname" role="cell"><b>' + esc(it.name || it.code) + '</b><small class="num">' + won(it.price) + (st ? " · " + STATUS_KO[st] : "") + "</small></span>" +
        '<span role="cell">' + mark(x.GOLD3) + "</span>" +
        '<span role="cell">' + mark(pullOf(x)) + "</span>" +
        '<span class="num lb-rmin" role="cell">' + (isN(x.RMIN) ? num(x.RMIN, 1) : "미확인") + "</span>" +
        '<span role="cell">' + mark(r.v) + "</span></button>";
    }).join("");

    return '<section class="card section lb-card lb-board" data-lb-board>' +
      '<div class="card-head"><div><h2>후보 보드 <span class="lb-asof">' + esc(fmtAsOf(E.as_of)) + ' 기준' + (E.closed ? " · 장 마감 확정" : " · 장중") + '</span></h2>' +
      '<p class="lb-lede">실제 저장된 검색 결과(entry.json)로 상태별 건수와 「내 수식」 통과 여부를 한 화면에 봅니다. 실시간이 아닙니다.</p></div></div>' +
      totals +
      '<div class="lb-exprrow"><span class="lb-tag">' + (ai.custom ? "내 수식" : "기본 수식") + '</span><code class="lb-expr">' + esc(ai.expr) + '</code><a class="lb-link" href="#/formula">수식 바꾸기 ›</a></div>' +
      '<div class="lb-listhead"><b>내 수식 통과 <span class="num acc">' + (ev.error ? "–" : ev.pass) + '</span><span class="lb-of">/ ' + (ev.error ? "–" : ev.total) + '종목</span></b>' +
      '<button type="button" class="lb-chip' + (onlyPass ? " on" : "") + '" data-lb-only aria-pressed="' + onlyPass + '">통과만 보기</button></div>' +
      '<div class="lb-table" role="table" aria-label="종목별 내 수식 통과표">' +
      '<div class="lb-brow lb-bhead" role="row"><span role="columnheader">종목 · 가격</span><span role="columnheader">3선 위</span><span role="columnheader">눌림</span><span role="columnheader">최저 RSI</span><span role="columnheader">수식</span></div>' +
      list +
      (rows.length ? "" : '<div class="lb-tint lb-msg">' + (onlyPass ? "「내 수식」을 통과한 종목이 없습니다. 통과만 보기를 끄거나 수식을 넓혀 보세요." : "표시할 종목이 없습니다.") + "</div>") +
      "</div>" +
      (ev.unknown ? '<p class="lb-foot">미확인 ' + ev.unknown + '건 — 값이 없는 항목은 통과로 세지 않습니다.</p>' : "") +
      '<div class="lb-actions"><button type="button" class="lb-chip" data-lb-compare>교차까지 비교</button><span class="lb-muted">홈 후보 ' + cands.length + "종목을 조건별로 나란히 비교합니다.</span></div>" +
      '<p class="lb-foot">행을 누르면 종목별 판정 근거를 봅니다. 위쪽 상태 건수는 기존 검색기(entry.json) 결과이고 「내 수식」 통과는 따로 계산합니다.</p>' +
      "</section>";
  }

  // ------------------------------------------------------------ ③ 복기 노트 (km-review-notes-v62 · 최대 80건)
  function loadNotes() {
    const raw = parseJSON(readRaw(V_NOTES));
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.notes)) return { v: 1, notes: [] };
    const notes = raw.notes.filter((n) => n && typeof n.text === "string" && n.text.trim()).slice(0, MAX_NOTES).map((n) => ({
      id: typeof n.id === "string" ? n.id : "n" + Math.random().toString(36).slice(2),
      text: String(n.text).slice(0, MAX_NOTE_TEXT),
      expr: typeof n.expr === "string" ? n.expr : DEFAULT_EXPR,
      at: typeof n.at === "string" ? n.at : "",
      summary: typeof n.summary === "string" ? n.summary : "",
    }));
    return { v: 1, notes };
  }
  function persistNotes(list) { return writeRaw(V_NOTES, JSON.stringify({ v: 1, notes: list.slice(0, MAX_NOTES) })); }
  function addNote(text, expr, summary, nowMs) {
    const body = String(text == null ? "" : text).trim().slice(0, MAX_NOTE_TEXT);
    if (!body) return { error: "복기할 내용을 적어 주세요." };
    try { compile(expr); } catch (e) { return { error: "수식을 먼저 확인해 주세요: " + e.message }; }
    const st = loadNotes();
    if (st.notes.length >= MAX_NOTES) return { error: "기록 공간이 가득 찼어요(최대 " + MAX_NOTES + "건). 오래된 노트를 먼저 삭제해 주세요." };
    const item = { id: "n" + Date.now() + Math.floor(Math.random() * 1000), text: body, expr: String(expr).trim(), at: kstNow(nowMs), summary: String(summary || "").slice(0, 200) };
    st.notes = [item, ...st.notes].slice(0, MAX_NOTES);
    persistNotes(st.notes);
    return { ok: true, id: item.id };
  }
  function removeNote(id) {
    const st = loadNotes();
    st.notes = st.notes.filter((n) => n.id !== id);
    persistNotes(st.notes);
    return { ok: true };
  }
  function getNote(id) { return loadNotes().notes.find((n) => n.id === id) || null; }

  // ------------------------------------------------------------ ④ 워치 알림 미리보기 (km-watch-preview-v62)
  const WATCH_KINDS = [
    ["firstPass", "내 수식 처음 통과"],
    ["confirm", "추가 신호 확정"],
    ["exit", "관찰 종료선 이탈"],
  ];
  const WATCH_DEFAULT = { firstPass: false, confirm: true, exit: true };
  function loadWatchPrefs() {
    const raw = parseJSON(readRaw(V_WATCH));
    const p = { ...WATCH_DEFAULT };
    if (raw && typeof raw === "object" && raw.prefs && typeof raw.prefs === "object") {
      WATCH_KINDS.forEach(([k]) => { if (typeof raw.prefs[k] === "boolean") p[k] = raw.prefs[k]; });
    }
    return p;
  }
  function setWatchPref(k, on) {
    if (!WATCH_KINDS.some(([key]) => key === k)) return loadWatchPrefs();
    const p = loadWatchPrefs();
    p[k] = !!on;
    writeRaw(V_WATCH, JSON.stringify({ v: 1, prefs: p }));
    return p;
  }
  function isExitItem(it) {
    if (!it) return false;
    if (it.broken === true || it.a_broken === true || it.status === "broken") return true;
    if (it.pullback && it.pullback.below_ma20 === true) return true;
    const ma20 = it.daily_ma && isN(it.daily_ma.ma20) ? it.daily_ma.ma20 : null;
    return ma20 != null && isN(it.price) && it.price < ma20;
  }
  const isConfirmItem = (it) => !!it && (it.status === "trigger" || it.strict_trigger === true);
  // 후보 먼저 → 나머지 검색 결과 순. 알림 종류는 이탈 > 추가 신호 확정 > 내 수식 처음 통과 순으로 하나만 고른다.
  function watchAlerts(model, prefs) {
    const E = model && model.entry ? model.entry : null;
    const entryItems = E && Array.isArray(E.items) ? E.items : [];
    const cands = model && Array.isArray(model.candidates) ? model.candidates : [];
    const seen = new Set(), ordered = [];
    [...cands, ...entryItems].forEach((it) => { if (it && it.code && !seen.has(it.code)) { seen.add(it.code); ordered.push(it); } });
    const fn = (() => { try { return compile(activeExpr()); } catch { return null; } })();
    const out = [];
    for (const it of ordered) {
      const hit = fn ? safeRun(fn, rowOf(it)) : null;
      const kind = prefs.exit && isExitItem(it) ? "exit" : prefs.confirm && isConfirmItem(it) ? "confirm" : prefs.firstPass && hit === true ? "firstPass" : null;
      if (!kind) continue;
      const label = WATCH_KINDS.find(([k]) => k === kind)[1];
      out.push({ kind, label, code: it.code || "", name: it.name || it.code || "", price: it.price });
    }
    return out;
  }

  const ICON_WATCH = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6l1-4h6l1 4M8 18l1 4h6l1-4M19 11v2M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0M12 9v3l2 1"/></svg>';
  const ICON_ALERT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18l-2-4V9a7 7 0 0 0-14 0v5zM10 21h4"/></svg>';

  function watchModalHtml(model) {
    const prefs = loadWatchPrefs();
    const alerts = watchAlerts(model, prefs);
    const a = alerts[0] || null;
    const face = '<div class="lb-bezelwrap"><div class="lb-bezel"><div class="lb-watchface">' + (a ? ICON_ALERT : ICON_WATCH) +
      "<strong>" + (a ? esc(a.label) : "알림 대기") + "</strong>" +
      "<b>" + (a ? esc(a.name) : "K-Market 미리보기") + "</b>" +
      "<span>" + (a ? won(a.price) : "—") + "</span>" +
      "<small>" + (a ? (a.kind === "exit" ? "관찰 종료" : a.kind === "confirm" ? "추가 신호 확정" : "수식 통과") + " · 미리보기" : "미리보기 · 실시간 아님") + "</small></div></div></div>";
    const checks = WATCH_KINDS.map(([k, label]) =>
      '<label class="lb-check"><span>' + label + '</span><input type="checkbox" data-lb-pref="' + k + '"' + (prefs[k] ? " checked" : "") + "></label>").join("");
    const list = alerts.length
      ? '<ul class="lb-alerts">' + alerts.slice(0, 5).map((x) => '<li><b>' + esc(x.label) + '</b><span>' + esc(x.name) + ' <small class="num">' + esc(x.code) + " · " + won(x.price) + "</small></span></li>").join("") + "</ul>" +
        (alerts.length > 5 ? '<p class="lb-muted">외 ' + (alerts.length - 5) + "건</p>" : "")
      : '<p class="lb-muted">선택한 순간에 해당하는 후보가 지금 자료에는 없습니다. 토글을 바꾸면 다른 순간의 미리보기를 볼 수 있어요.</p>';
    return face +
      '<div class="lb-tint lb-preview-note" role="note"><b>화면 미리보기 · 체험용입니다.</b><br>실제 진동·푸시 알림은 발송되지 않고 갤럭시 워치와 연동되지도 않습니다. 어떤 순간에 알림을 받을지 고르고 모양만 미리 보는 화면이에요.</div>' +
      "<h3>알림을 받을 순간</h3>" +
      '<div class="lb-checks">' + checks + "</div>" +
      '<p class="lb-muted">세 순간 중 켠 것만 알림으로 보여 준다고 가정합니다. 같은 순간은 한 번만 표시하고, 관찰 종료(이탈)를 먼저 보여 줍니다.</p>' +
      '<div class="lb-sample"><h3>지금 자료 미리보기 <span class="lb-n">' + alerts.length + "건</span></h3>" + list + "</div>" +
      '<p class="lb-foot">미리보기 종목은 실제 저장 자료(entry.json)에서 고릅니다. 실제 알림 발송·워치 푸시·진동 연동은 다음 단계입니다.</p>' +
      '<button type="button" class="lb-cta" data-lb-close>확인</button>';
  }

  // ------------------------------------------------------------ 모달 (자체 오버레이 · app.js 모달과 충돌 없게 data-lb-modal)
  function closeModal() {
    const d = root.document;
    if (!d) return;
    d.querySelectorAll("[data-lb-modal]").forEach((x) => x.remove());
    d.body.classList.remove("no-scroll");
  }
  function openModal(title, bodyHtml, cls) {
    const d = root.document;
    if (!d) return null;
    closeModal();
    const bg = d.createElement("div");
    bg.className = "lb-modal-bg";
    bg.setAttribute("data-lb-modal", "");
    bg.innerHTML = '<div class="lb-modal ' + (cls || "") + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<div class="lb-modal-h"><h2>' + esc(title) + '</h2><button type="button" class="lb-x" data-lb-close aria-label="닫기">×</button></div>' +
      '<div class="lb-modal-b">' + bodyHtml + "</div></div>";
    bg.addEventListener("click", (ev) => {
      if (ev.target === bg || (ev.target.closest && ev.target.closest("[data-lb-close]"))) closeModal();
    });
    d.body.appendChild(bg);
    d.body.classList.add("no-scroll");
    if (!root.__lbEscBound) {
      root.__lbEscBound = true;
      d.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeModal(); });
    }
    return bg;
  }

  // ------------------------------------------------------------ 보드: 행 근거 · 교차 비교 모달
  function openRowModal(model, code) {
    const E = model && model.entry ? model.entry : null;
    const it = E && Array.isArray(E.items) ? E.items.find((x) => x && x.code === code) : null;
    if (!it) return null;
    const x = rowOf(it), ai = activeInfo(), ev = evalSet(ai.expr, [it]);
    const v = ev.rows[0] ? ev.rows[0].v : null;
    const gb = it.gold_bar && typeof it.gold_bar === "object" ? it.gold_bar : null;
    const gtxt = gb ? [gb.date, gb.time].filter(Boolean).join(" ") + (gb.band ? " · " + gb.band : "") : (x.GOLD3 === false ? "최근 10거래일 안 황금봉 없음" : "미확인");
    const rows = [
      ["황금봉", isN(x.GV) ? num(x.GV, 2) + "배" : x.GOLD3 === false ? "없음" : "미확인", gtxt],
      ["3선 위", mark(x.GOLD3), "일봉 5·10·20선 위에서 발생"],
      ["5·10선 눌림", mark(pullOf(x)), "현재가 " + won(x.C) + " · 5일선 " + won(x.MA5) + " · 10일선 " + won(x.MA10)],
      ["최저 RSI (최근 5봉)", isN(x.RMIN) ? num(x.RMIN, 1) : "미확인", "14 이하 = 주땡이"],
      ["현재 RSI (60분)", isN(x.RSI) ? num(x.RSI, 1) : "미확인", "일반 과매도 기준 30과 구분"],
      ["주땡이", mark(isN(x.RMIN) ? x.RMIN <= 14 : null), "최근 5봉 최저 RSI 14 이하"],
      ["스토캐스틱 상향 교차", mark(x.STO_UP), "최근 2봉 안 · 미완성 봉은 미확인"],
      ["MACD 상향 교차", mark(x.MACD_UP), "최근 2봉 안 · 미완성 봉은 미확인"],
      ["노란신호 (자체 근사)", mark(x.YELLOW), "최근 마감 봉에서 두 지표 동시 상향 교차"],
      ["내 수식", mark(v), ai.expr],
    ];
    const body = '<p class="lb-muted">' + esc(fmtAsOf(E.as_of)) + " 기준 · " + esc(STATUS_KO[statusOf(it)] || "상태 미확인") + (it.rise != null ? " · 전일 대비 " + (it.rise > 0 ? "+" : "") + esc(it.rise) + "%" : "") + "</p>" +
      '<div class="lb-cmpwrap"><table class="lb-cmp lb-rows"><tbody>' +
      rows.map(([k, val, note]) => '<tr><th scope="row">' + k + '</th><td class="lb-v">' + val + '</td><td class="lb-note">' + esc(note) + "</td></tr>").join("") +
      "</tbody></table></div>" +
      '<p class="lb-foot">값이 없는 항목은 미확인(?)이며 통과로 세지 않습니다. 노란신호는 음봉의달인 원본 수식이 확인되지 않아 K-Market 자체 근사 기준입니다.</p>' +
      '<div class="lb-actions"><a class="lb-chip" href="#/entry" data-lb-close>타점 전체 보기 ›</a><button type="button" class="lb-cta" data-lb-close>확인</button></div>';
    return openModal((it.name || it.code) + " · 판정 근거", body);
  }

  function openCompareModal(model) {
    const cands = model && Array.isArray(model.candidates) ? model.candidates : [];
    const E = model && model.entry ? model.entry : null;
    if (!cands.length) {
      return openModal("교차까지 비교", '<p class="lb-tint lb-msg">비교할 홈 후보가 없습니다. 홈 후보는 entry.json 후보 중 위험·이탈 종목을 뺀 최대 3종목입니다.</p><button type="button" class="lb-cta" data-lb-close>확인</button>');
    }
    const rows = cands.map((it) => { const x = rowOf(it); return { it, x, v: safeRun(compile(activeInfo().expr), x) }; });
    const defs = [
      ["황금봉", (r) => (isN(r.x.GV) ? num(r.x.GV, 2) + "배" : r.x.GOLD3 === false ? "없음" : "미확인")],
      ["3선 위", (r) => cmk(r.x.GOLD3)],
      ["5·10 눌림", (r) => cmk(pullOf(r.x))],
      ["최저 RSI", (r) => (isN(r.x.RMIN) ? num(r.x.RMIN, 1) : "미확인")],
      ["주땡이 (≤14)", (r) => cmk(isN(r.x.RMIN) ? r.x.RMIN <= 14 : null)],
      ["스토캐스틱 교차", (r) => cmk(r.x.STO_UP)],
      ["MACD 교차", (r) => cmk(r.x.MACD_UP)],
      ["노란신호", (r) => cmk(r.x.YELLOW)],
      ["내 수식", (r) => cmk(r.v)],
    ];
    const body = '<p class="lb-muted">' + esc(fmtAsOf(E && E.as_of)) + " 기준 · 홈 후보 " + cands.length + "종목</p>" +
      '<div class="lb-cmpwrap"><table class="lb-cmp"><thead><tr><th>조건</th>' + rows.map((r) => "<th>" + esc(r.it.name || r.it.code) + "</th>").join("") + "</tr></thead><tbody>" +
      defs.map(([label, fn]) => '<tr><th scope="row">' + label + "</th>" + rows.map((r) => "<td>" + fn(r) + "</td>").join("") + "</tr>").join("") +
      "</tbody></table></div>" +
      '<p class="lb-foot">교차는 최근 2봉 전까지 포함합니다. 노란신호는 최근 마감 봉에서 스토캐스틱·MACD가 동시에 상향 교차한 경우만 확정이고 K-Market 자체 근사입니다. 값이 없는 항목은 미확인(?)으로 두고 통과로 세지 않습니다.</p>' +
      '<p class="lb-foot">내 수식 <code class="lb-expr">' + esc(activeInfo().expr) + "</code></p>" +
      '<div class="lb-actions"><a class="lb-chip" href="#/formula" data-lb-close>수식 바꾸기</a><button type="button" class="lb-cta" data-lb-close>확인</button></div>';
    return openModal("교차까지 비교", body);
  }

  // 워치 모달 — 토글을 바꾸면 같은 자리에서 다시 그린다
  let watchModelRef = null;
  function openWatchModal(model) {
    watchModelRef = model || {};
    const bg = openModal("워치 알림 미리보기", watchModalHtml(watchModelRef), "lb-watchmodal");
    if (!bg) return null;
    bg.addEventListener("change", (ev) => {
      const t = ev.target;
      if (!t || !t.getAttribute) return;
      const k = t.getAttribute("data-lb-pref");
      if (!k) return;
      setWatchPref(k, t.checked);
      const box = bg.querySelector(".lb-modal-b");
      const top = box ? box.scrollTop : 0;
      if (box) { box.innerHTML = watchModalHtml(watchModelRef); box.scrollTop = top; }
    });
    return bg;
  }

  // ------------------------------------------------------------ ①#/formula · ③ 복기 노트 화면
  function previewOf(model) {
    const cands = model && Array.isArray(model.candidates) ? model.candidates : [];
    if (cands.length) return { items: cands, label: "오늘의 후보 " + cands.length + "종목", kind: "candidates" };
    const E = model && model.entry ? model.entry : null;
    if (E && Array.isArray(E.items) && E.items.length) return { items: E.items, label: "전체 검색 " + E.items.length + "종목", kind: "entry" };
    const F = model && model.formula ? model.formula : null;
    if (F && Array.isArray(F.frames)) {
      const frames = F.frames.filter((f) => f && Array.isArray(f.items) && f.items.length).slice().sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
      const fr = frames[frames.length - 1];
      if (fr) return { items: fr.items, label: "저장 후보 " + fr.items.length + "종목 (" + fmtAsOf(fr.at) + ")", kind: "frame" };
    }
    return { items: [], label: "후보 자료 없음", kind: "none" };
  }
  function feedbackHtml(model, expr) {
    const raw = String(expr == null ? "" : expr).trim();
    if (!raw) return '<div class="lb-fb warn">수식을 입력해 주세요.</div>';
    try { compile(raw); } catch (e) {
      return '<div class="lb-fb err" role="alert"><b>수식을 확인해 주세요.</b> ' + esc(e.message) + '<br><span>지금 적용 중인 수식은 그대로 유지됩니다.</span></div>';
    }
    const pv = previewOf(model);
    if (!pv.items.length) return '<div class="lb-fb"><b>문법 확인 완료</b> · ' + esc(pv.label) + "라 아직 통과 건수를 계산할 수 없어요.</div>";
    const set = evalSet(raw, pv.items);
    const names = set.rows.filter((r) => r.v === true).map((r) => (r.it && (r.it.name || r.it.code)) || "").filter(Boolean);
    const cur = raw === activeInfo().expr;
    return '<div class="lb-fb ok">' +
      '<div class="lb-fb-t"><b>' + esc(pv.label) + '</b><strong>' + set.pass + " / " + set.total + " 통과</strong></div>" +
      (set.unknown ? "<p>미확인 " + set.unknown + "건 — 자료가 없는 항목은 통과로 세지 않습니다.</p>" : "") +
      '<p class="lb-fb-sub">' + (names.length ? "통과: " + esc(names.join(", ")) : "통과한 후보가 없습니다.") + "</p>" +
      '<p class="lb-fb-sub">' + (cur ? "지금 적용 중인 수식입니다." : "미리보기입니다. 저장하고 적용하면 홈 보드의 「내 수식」과 복기 노트에 쓰입니다.") + "</p></div>";
  }
  function summaryOf(model) {
    const pv = previewOf(model);
    const ai = activeInfo();
    if (!pv.items.length) return pv.label + " · 통과 건수 계산 불가";
    const set = evalSet(ai.expr, pv.items);
    const names = set.rows.filter((r) => r.v === true).map((r) => (r.it && (r.it.name || r.it.code)) || "").filter(Boolean).slice(0, 3);
    return pv.label + " 중 " + set.pass + "종목 통과" + (names.length ? " (" + names.join(", ") + ")" : "") + (set.unknown ? " · 미확인 " + set.unknown + "건" : "");
  }

  function savedListHtml() {
    const st = loadFormulas(), cur = activeInfo();
    const items = st.saved.map((f) => '<div class="lb-sitem">' +
      '<div class="lb-sitem-t"><b>' + esc(f.name) + '</b><code class="lb-expr">' + esc(f.expr) + "</code></div>" +
      '<button type="button" class="lb-chip' + (f.expr === cur.expr ? " on" : "") + '" data-lb-apply="' + esc(f.id) + '" aria-pressed="' + (f.expr === cur.expr) + '">' + (f.expr === cur.expr ? "적용 중" : "적용") + "</button>" +
      '<button type="button" class="lb-chip" data-lb-del="' + esc(f.id) + '">삭제</button></div>').join("");
    return '<div class="lb-saved"><div class="lb-listhead"><b>저장한 수식 <span class="lb-n">' + st.saved.length + " / " + MAX_SAVED + '</span></b></div>' +
      (items || '<p class="lb-muted">이름을 붙여 저장하면 여러 식을 번갈아 적용할 수 있어요. 같은 이름으로 다시 저장하면 덮어씁니다.</p>') +
      '<p class="lb-foot">이 브라우저(localStorage)에만 보관합니다. 최대 ' + MAX_SAVED + "개.</p></div>";
  }

  function formulaCardHtml(model) {
    const ai = activeInfo();
    const tokens = VAR_ORDER.map((v) => '<button type="button" class="lb-token var" data-lb-token="' + v + '">' + v + "</button>").join("") +
      OP_TOKENS.map((t) => '<button type="button" class="lb-token" data-lb-token="' + esc(t) + '">' + esc(t) + "</button>").join("");
    const presets = PRESETS.map(([label, expr]) => '<button type="button" class="lb-chip' + (expr === ai.expr ? " on" : "") + '" data-lb-preset="' + esc(expr) + '">' + esc(label) + "</button>").join("");
    const dict = VAR_ORDER.map((v) => '<div class="lb-dictrow"><code>' + v + '</code><span>' + esc(VARS[v]) + "</span></div>").join("") +
      '<div class="lb-dictrow lb-later"><code>VWAP · ORH · AMT · VX · BREAK · AVWAP</code><span>5분봉 원시 자료가 아직 없어 2단계에서 지원합니다(지금 쓰면 오류로 안내).</span></div>';
    const msg = flashMsg;
    flashMsg = "";
    return '<section class="card section lb-card lb-formula" data-lb-formula>' +
      '<div class="card-head"><div><h2>내 수식 검색식 <span class="lb-asof">' + (ai.custom ? (ai.name ? esc(ai.name) : "직접 입력") : "기본값") + '</span></h2>' +
      '<p class="lb-lede">황금봉·눌림·RSI·노란신호를 식으로 조합합니다. AND(모두)·OR(하나 이상)·괄호·사칙연산을 쓸 수 있고, 값이 없는 항목(미확인)은 통과로 세지 않아요.</p></div>' +
      '<button type="button" class="lb-chip" data-lb-reset title="기본값: ' + esc(DEFAULT_EXPR) + '">기본값</button></div>' +
      (msg ? '<p class="lb-ok" role="status">' + esc(msg) + "</p>" : "") +
      '<div class="lb-label">예시 수식 <small>누르면 입력창에 들어갑니다</small></div><div class="lb-chips">' + presets + "</div>" +
      '<textarea class="lb-textarea" data-lb-expr-input rows="2" maxlength="' + MAX_EXPR + '" spellcheck="false" autocapitalize="characters" autocomplete="off" aria-label="내 수식">' + esc(ai.expr) + "</textarea>" +
      '<div class="lb-feedback" data-lb-feedback aria-live="polite">' + feedbackHtml(model, ai.expr) + "</div>" +
      '<details class="lb-dict"><summary>변수·연산자 넣기 (변수 ' + VAR_ORDER.length + "개)</summary>" +
      '<div class="lb-tokenrow">' + tokens + "</div>" +
      '<div class="lb-dictlist">' + dict + "</div>" +
      '<p class="lb-foot">AND는 모두, OR는 하나 이상입니다. 예: (GOLD3 || YELLOW) &amp;&amp; C &gt;= MA10 · 비교는 == != &gt; &lt; &gt;= &lt;= · 소문자로 써도 됩니다.</p></details>' +
      '<div class="lb-save"><input type="text" class="lb-name" data-lb-name maxlength="30" placeholder="검색식 이름 (선택 · 비우면 적용만)" aria-label="검색식 이름" autocomplete="off">' +
      '<button type="button" class="lb-cta" data-lb-save>수식 저장하고 적용</button></div>' +
      '<span class="lb-err" role="alert" data-lb-err></span>' +
      '<p class="lb-foot">' + (blocked ? "기기 저장이 막혀 지금 열어 둔 화면에서만 유지됩니다." : "이 브라우저에만 저장합니다.") + " 적용한 수식은 홈 보드형의 「내 수식」과 복기 노트의 요약에 쓰이고, 홈 후보 목록 자체는 바꾸지 않습니다.</p>" +
      savedListHtml() + "</section>";
  }

  function notesCardHtml(model) {
    const st = loadNotes();
    const ai = activeInfo();
    const sum = summaryOf(model);
    const list = st.notes.map((n) => '<div class="lb-note" data-lb-note="' + esc(n.id) + '">' +
      '<div class="lb-note-h"><b class="num">' + esc(n.at || "기록 시각 미확인") + '</b><button type="button" class="lb-chip" data-lb-note-del="' + esc(n.id) + '">삭제</button></div>' +
      (n.summary ? '<p class="lb-note-sum">' + esc(n.summary) + "</p>" : "") +
      '<p class="lb-note-t">' + esc(n.text) + "</p>" +
      '<code class="lb-expr">' + esc(n.expr) + "</code>" +
      '<button type="button" class="lb-chip lb-restore" data-lb-note-load="' + esc(n.id) + '">기록 당시 수식 불러오기</button></div>').join("");
    return '<section class="card section lb-card lb-notes" data-lb-notes>' +
      '<div class="card-head"><div><h2>나의 복기 노트 <span class="lb-n">' + st.notes.length + " / " + MAX_NOTES + '</span></h2>' +
      '<p class="lb-lede">무엇을 보고 기다렸는지 적어 두면 그때의 수식·통과 요약과 함께 이 브라우저에 남습니다.</p></div></div>' +
      '<div class="lb-note-ctx">지금 수식 <code class="lb-expr">' + esc(ai.expr) + '</code><br><span class="lb-muted">' + esc(sum) + "</span></div>" +
      '<textarea class="lb-textarea" data-lb-note-input rows="3" maxlength="' + MAX_NOTE_TEXT + '" placeholder="무엇을 보고 기다렸나요? 다음에는 어떤 조건을 확인할까요?" aria-label="복기 내용"></textarea>' +
      '<div class="lb-save"><button type="button" class="lb-cta" data-lb-note-add>이 장면·수식으로 기록하기</button></div>' +
      '<span class="lb-err" role="alert" data-lb-note-err></span>' +
      '<p class="lb-foot">' + (blocked ? "창을 닫으면 기록이 사라집니다." : "이 브라우저에서만 보관합니다.") + " 최대 " + MAX_NOTES + "건 · 기록 시각은 한국 시간(KST)입니다. 「기록 당시 수식 불러오기」는 그 수식을 다시 적용하며, 실시간 후보는 항상 최신 자료로 계산합니다.</p>" +
      (list || '<p class="lb-muted">아직 기록한 복기 노트가 없습니다.</p>') + "</section>";
  }
  // #/formula 에 끼워 넣는 묶음 (수식 검색식 카드 + 복기 노트 카드)
  function formulaPageHtml(model) {
    return '<div class="lb-page">' + formulaCardHtml(model) + notesCardHtml(model) + "</div>";
  }

  // ------------------------------------------------------------ 연결 (app.js 가 화면을 그린 뒤 부른다)
  function bind(container, ctx) {
    if (!container || !container.querySelectorAll) return;
    const redraw = () => { if (ctx && typeof ctx.redraw === "function") ctx.redraw(); };
    const modelNow = () => (ctx && typeof ctx.model === "function" ? ctx.model() : (ctx && ctx.model) || {});

    container.querySelectorAll("[data-lb-view]").forEach((b) => { b.onclick = () => { setView(b.getAttribute("data-lb-view")); redraw(); }; });
    const only = container.querySelector("[data-lb-only]");
    if (only) only.onclick = () => { onlyPass = !onlyPass; redraw(); };
    const cmp = container.querySelector("[data-lb-compare]");
    if (cmp) cmp.onclick = () => openCompareModal(modelNow());
    container.querySelectorAll("[data-lb-row]").forEach((b) => { b.onclick = () => openRowModal(modelNow(), b.getAttribute("data-lb-row")); });

    const card = container.querySelector("[data-lb-formula]");
    if (card) wireFormulaCard(card, modelNow, redraw);
    const notes = container.querySelector("[data-lb-notes]");
    if (notes) wireNotes(notes, modelNow, redraw, container);
    container.querySelectorAll("[data-lb-watch-open]").forEach((b) => { b.onclick = () => openWatchModal(modelNow()); });
  }

  function wireFormulaCard(card, modelNow, redraw) {
    const ta = card.querySelector("[data-lb-expr-input]");
    const nameEl = card.querySelector("[data-lb-name]");
    const fb = card.querySelector("[data-lb-feedback]");
    const err = card.querySelector("[data-lb-err]");
    const refresh = () => { if (ta && fb) fb.innerHTML = feedbackHtml(modelNow(), ta.value); if (err) err.textContent = ""; };
    if (ta) ta.addEventListener("input", refresh);
    card.querySelectorAll("[data-lb-token]").forEach((b) => {
      b.onclick = () => {
        if (!ta) return;
        const token = b.getAttribute("data-lb-token") || "";
        const s = typeof ta.selectionStart === "number" ? ta.selectionStart : ta.value.length;
        const e = typeof ta.selectionEnd === "number" ? ta.selectionEnd : s;
        ta.value = ta.value.slice(0, s) + " " + token + " " + ta.value.slice(e);
        const pos = s + token.length + 2;
        try { ta.focus(); ta.setSelectionRange(pos, pos); } catch { /* 포커스만 */ }
        refresh();
      };
    });
    card.querySelectorAll("[data-lb-preset]").forEach((b) => {
      b.onclick = () => { if (!ta) return; ta.value = b.getAttribute("data-lb-preset") || ""; if (err) err.textContent = ""; refresh(); };
    });
    const reset = card.querySelector("[data-lb-reset]");
    if (reset) reset.onclick = () => {
      const r = resetFormula();
      if (r.error) { if (err) err.textContent = r.error; return; }
      redraw();
    };
    const save = card.querySelector("[data-lb-save]");
    if (save) save.onclick = () => {
      const res = applyFormula(ta ? ta.value : "", nameEl ? nameEl.value : "");
      if (res.error) { if (err) err.textContent = res.error; return; }
      if (err) err.textContent = "";
      redraw();
    };
    card.querySelectorAll("[data-lb-apply]").forEach((b) => {
      b.onclick = () => {
        const res = applySaved(b.getAttribute("data-lb-apply"));
        if (res.error) { if (err) err.textContent = res.error; return; }
        redraw();
      };
    });
    card.querySelectorAll("[data-lb-del]").forEach((b) => {
      b.onclick = () => {
        const id = b.getAttribute("data-lb-del");
        const ask = root.confirm ? root.confirm("이 수식을 기기에서 삭제할까요?") : true;
        if (!ask) return;
        removeSaved(id);
        redraw();
      };
    });
  }

  function wireNotes(notesEl, modelNow, redraw, container) {
    const input = notesEl.querySelector("[data-lb-note-input]");
    const err = notesEl.querySelector("[data-lb-note-err]");
    const add = notesEl.querySelector("[data-lb-note-add]");
    if (add) add.onclick = () => {
      const model = modelNow();
      const ta = container.querySelector("[data-lb-expr-input]");
      const draft = ta ? String(ta.value || "").trim() : "";
      const expr = draft || activeExpr();
      try { compile(expr); } catch (e) { if (err) err.textContent = "수식을 먼저 확인해 주세요: " + e.message; return; }
      const res = addNote(input ? input.value : "", expr, summaryOf(model));
      if (res.error) { if (err) err.textContent = res.error; return; }
      if (err) err.textContent = "";
      redraw();
    };
    notesEl.querySelectorAll("[data-lb-note-del]").forEach((b) => {
      b.onclick = () => {
        const ask = root.confirm ? root.confirm("이 복기 노트를 삭제할까요?") : true;
        if (!ask) return;
        removeNote(b.getAttribute("data-lb-note-del"));
        redraw();
      };
    });
    notesEl.querySelectorAll("[data-lb-note-load]").forEach((b) => {
      b.onclick = () => {
        const note = getNote(b.getAttribute("data-lb-note-load"));
        if (!note) return;
        const res = applyFormula(note.expr, "");
        if (res.error) { if (err) err.textContent = res.error; return; }
        flashMsg = (note.at ? note.at + " 노트의 수식을 불러왔어요." : "노트의 수식을 불러왔어요.") + (note.summary ? " (그때 기록: " + note.summary + ")" : "");
        redraw();
      };
    });
  }

  // ------------------------------------------------------------ 공개 API
  const API = {
    V_FORMULA, V_VIEW, V_NOTES, V_WATCH, MAX_EXPR, MAX_SAVED, MAX_NOTES,
    VARS, VAR_ORDER, LATER, OP_TOKENS, DEFAULT_EXPR, PRESETS, WATCH_KINDS,
    compile, rowOf, evalSet, pullOf, activeInfo, activeExpr, applyFormula, applySaved, removeSaved, resetFormula, loadFormulas,
    view, setView, viewSwitchHtml, boardHtml, boardCounts, STATUS_KO,
    loadNotes, addNote, removeNote, getNote,
    loadWatchPrefs, setWatchPref, watchAlerts, watchModalHtml, openWatchModal,
    formulaCardHtml, notesCardHtml, formulaPageHtml, feedbackHtml, previewOf, summaryOf,
    openRowModal, openCompareModal, openModal, closeModal,
    bind, sessionOnly: () => blocked,
    // 테스트 전용 — 저장이 막혔을 때 들고 있던 이번 창 메모리만 비운다(앱에서는 쓰지 않음)
    _resetSession: () => { Object.keys(mem).forEach((k) => delete mem[k]); blocked = false; },
  };
  root.KM_LAB = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis,
  typeof module !== "undefined" && module.exports ? require("./conditions.js") : (typeof window !== "undefined" ? window.KM_COND : undefined));
