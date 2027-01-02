/* K-Market Intelligence — 정적 사이트 (GitHub Pages)
 * data/*.json 을 읽어 화면을 그립니다. 데이터는 GitHub Actions 가 매일 갱신합니다. */
(() => {
  "use strict";

  // ------------------------------------------------------------ 데이터 로딩
  const INLINE = window.__KM_DATA__ || null; // 미리보기 파일용 (데이터 내장)
  const cache = {};
  async function getJSON(path) {
    if (path in cache) return cache[path];
    if (INLINE) return (cache[path] = INLINE[path] ?? null);
    try {
      const r = await fetch(`data/${path}?v=${Date.now() / 600000 | 0}`);
      cache[path] = r.ok ? await r.json() : null;
    } catch { cache[path] = null; }
    return cache[path];
  }

  let CFG, MK, LIST, NEWS, ALL = {}, GROUPS = null, US = null, MNEWS = null;
  const CODE2THEMES = {};
  let SB = null, USER = null, MYCACHE = null;
  const $app = document.getElementById("app");

  // ------------------------------------------------------------ 포맷
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isNum = (v) => typeof v === "number" && isFinite(v);
  // v57: KRX 종목코드 — 숫자 6자리 + 영문 혼합 신형 코드(페스카로 0015S0 · 우선주 00680K 등). 첫 글자는 숫자.
  const STOCK_CODE_RE = /^[0-9][0-9A-Z]{5}$/;
  const isStockCode = (c) => STOCK_CODE_RE.test(String(c ?? "").trim().toUpperCase());
  const normCode = (c) => String(c ?? "").trim().toUpperCase();
  const won = (v) => (isNum(v) ? Math.round(v).toLocaleString("ko-KR") : "–");
  const pct = (v, d = 1, sign = true) => { if (!isNum(v)) return "–"; const t = (v * 100).toFixed(d); const z = Number(t) === 0; return `${sign && v > 0 && !z ? "+" : ""}${z ? (0).toFixed(d) : t}%`; };
  const cls = (v) => (isNum(v) ? (v > 0 ? "up" : v < 0 ? "down" : "") : "");
  const times = (v, d = 2) => (isNum(v) ? `${v.toFixed(d)}배` : "–");
  const cap = (eok) => {
    if (!isNum(eok)) return "–";
    if (eok >= 10000) return `${(eok / 10000).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}조`;
    return `${Math.round(eok).toLocaleString("ko-KR")}억`;
  };
  const eokFmt = (v) => (isNum(v) ? v.toLocaleString("ko-KR", { maximumFractionDigits: Math.abs(v) < 10 ? 2 : 0 }) : "–");
  const impactBadge = (t) => {
    // 뉴스 분류 표시: 긍정 · 보통 · 악재 (저장값은 긍정/중립/주의)
    const [l, k] = { 긍정: ["긍정", "pos"], 주의: ["악재", "neg"], 부정: ["악재", "neg"], 중립: ["보통", ""] }[t || "중립"] ?? [t, ""];
    return `<span class="badge ${k}">${esc(l)}</span>`;
  };
  const verdictBadge = (v) => {
    const k = { "높은 관심": "pos", 관심: "pos", 중립: "", 주의: "warn", 약세: "neg", 강세: "pos", 상승: "pos", 혼조: "", "확인 필요": "",
      "시장 압도": "pos", "시장보다 강함": "pos", "시장 수준": "", "시장보다 약함": "warn", "크게 약함": "neg" }[v] ?? "";
    return `<span class="badge ${k}">${esc(v)}</span>`;
  };
  const daysSince = (iso) => {
    if (!iso) return null;
    const d = new Date(iso.length <= 10 ? iso + "T15:30:00+09:00" : iso);
    return Math.floor((Date.now() - d.getTime()) / 86400000);
  };
  const stockLinks = (code) => `
    <a class="btn" href="https://finance.naver.com/item/main.naver?code=${code}" target="_blank" rel="noopener">네이버 금융 ↗</a>
    <a class="btn" href="https://dart.fss.or.kr/dsab007/main.do?textCrpNm=${code}" target="_blank" rel="noopener">DART 공시 ↗</a>`;

  function themeOfCode(code) {
    return CFG.themes.filter((t) => t.stocks.some((s) => s.code === code)).map((t) => t.name);
  }
  function memoOf(code) {
    for (const t of CFG.themes) for (const s of t.stocks) if (s.code === code && s.memo) return s.memo;
    return "";
  }
  function trackedCodes() {
    const set = new Set();
    CFG.themes.forEach((t) => t.stocks.forEach((s) => set.add(s.code)));
    (CFG.extra_companies || []).forEach((c) => set.add(c));
    return [...set];
  }
  const LMAP = {};
  function nameOf(code) {
    return MK.stocks[code]?.name || LMAP[code]?.[0] || code;
  }
  function priceOf(code) {
    return { ...(ALL[code] || {}), ...Object.fromEntries(Object.entries(MK.stocks[code] || {}).filter(([, v]) => v !== null && v !== undefined)) };
  }
  const bigWon = (v) => {
    if (!isNum(v)) return "–";
    const a = Math.abs(v);
    if (a >= 1e12) return `${(v / 1e12).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}조`;
    if (a >= 1e8) return `${(v / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: a >= 1e10 ? 0 : 1 })}억`;
    if (a >= 1e4) return `${(v / 1e4).toLocaleString("ko-KR", { maximumFractionDigits: 0 })}만`;
    return Math.round(v).toLocaleString("ko-KR");
  };
  const signWon = (v) => (isNum(v) ? `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("ko-KR")}원` : "–");

  // ------------------------------------------------------------ 상태 표시
  function renderStatus() {
    const el = document.getElementById("status");
    const age = daysSince(MK.as_of);
    const stale = age === null || age > 4;
    const upd = MK.updated_at ? MK.updated_at.slice(5, 16).replace("T", " ") : "자동 갱신 전";
    const lv = LIVE ? `${LIVE.session === "nxt" ? "NXT 마감" : "시세"} ${LIVE.updated_at.slice(11, 16)}` : null;
    const rt = RT_ERR ? `<span title="${esc(RT_ERR)}">실시간 오류: ${esc(RT_ERR.slice(0, 40))}</span>` : RT_AT ? `<span>실시간 ${new Date(new Date(RT_AT).getTime() + 9 * 3600000).toISOString().slice(11, 19)}</span>` : "";
    el.innerHTML = `<span class="dot ${stale ? "stale" : ""}"></span><span>기준 ${esc(MK.as_of || "–")}</span><span class="long">· ${lv ? esc(lv) : `갱신 ${esc(upd)}`}</span>${rt}`;
  }
  function staleBanner() {
    const age = daysSince(MK.as_of);
    const fails = (MK.failures || []).length;
    let msg = "";
    if (!MK.updated_at) msg = `지금은 <b>엑셀에서 옮긴 초기 데이터</b>입니다. GitHub Actions 가 처음 실행되면 실시간 시세·재무·뉴스로 바뀝니다.`;
    else if (age !== null && age > 4) msg = `데이터가 <b>${age}일 전</b> 기준입니다. GitHub Actions 실행 기록을 확인해 주세요.`;
    if (fails) msg += `${msg ? " " : ""}마지막 갱신에서 <b>${fails}건</b> 수집에 실패해 직전 값을 유지했습니다.`;
    return msg ? `<div class="banner">${msg}</div>` : "";
  }

  // ------------------------------------------------------------ 공통 조각
  function rankingCard(limit) {
    const rows = MK.themes.slice(0, limit || MK.themes.length);
    const basis = MK.themes[0]?.basis || "";
    return `<div class="card">
      <div class="card-head"><div><h2>내 관심 테마 랭킹</h2><div class="muted" style="font-size:13px">${esc(basis)} 1·3개월 수익률로 계산 · 50 = 기준선</div></div>
      <a class="more" href="#/themes/mine">전체 보기 →</a></div>
      ${rows.map((t) => `
        <div class="rank-row" data-go="#/themes/${encodeURIComponent(t.name)}" title="평균 1개월 ${pct(t.avg1m)} · 3개월 ${pct(t.avg3m)} · 상승 ${t.up}/${t.total}">
          <div class="rk num">${t.rank ?? "–"}</div>
          <div class="nm">${esc(t.name)}</div>
          <div class="track"><div class="fill" style="width:${t.score ?? 0}%"></div><div class="mid"></div></div>
          <div class="sc num">${t.score ?? "–"}</div>
          <div>${verdictBadge(t.verdict)}</div>
        </div>`).join("")}
    </div>`;
  }

  function newsItems(items, opts = {}) {
    if (!items || !items.length) return `<div class="empty">표시할 뉴스가 없습니다.</div>`;
    return `<div class="news-list">${items.map((n) => posLocked(n.impact) ? `
      <div class="news-item locked">${posLockHTML(n.impact)}${impactBadge(n.impact)}<div class="meta">${esc(n.date || "")}${n.theme ? " · " + esc(n.theme) : ""}</div></div>` : `
      <div class="news-item">
        ${n.url ? `<a class="t" href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>` : `<div class="t">${esc(n.title)}</div>`}
        ${impactBadge(n.impact)}
        <div class="meta">${esc(n.date || "")}${n.source ? " · " + esc(n.source) : ""}${n.stock ? " · " + esc(n.stock) : ""}${opts.showTheme && n.theme ? " · " + esc(n.theme) : ""}${n.auto ? " · 자동 분류" : ""}</div>
        ${n.summary ? `<div class="s">${esc(n.summary)}</div>` : ""}
        ${n.checkpoint ? `<div class="cp"><b>체크포인트</b> ${esc(n.checkpoint)}</div>` : ""}
      </div>`).join("")}</div>`;
  }

  function pos52(v) {
    if (!isNum(v)) return `<span class="muted">–</span>`;
    const p = Math.max(0, Math.min(1, v));
    return `<div class="pos52" title="52주 최저 0% ~ 최고 100%"><div class="bar"><i style="left:${p * 100}%"></i></div><span class="num">${Math.round(p * 100)}%</span></div>`;
  }

  // ------------------------------------------------------------ 10초 브리핑 (홈 상단)
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  // 시장 분위기 0~100 = 상승 종목 비율 50% + 코스피 당일 등락 30% + 52주 신고가/신저가 균형 20%
  function moodScore(b = MK.breadth || {}, k = MK.kospi || {}) {
    const parts = [];
    if (isNum(b.up) && isNum(b.down) && b.up + b.down > 0) parts.push([b.up / (b.up + b.down), 0.5]);
    if (isNum(k.chg)) parts.push([clamp01((k.chg + 0.03) / 0.06), 0.3]);
    if (isNum(b.high52) && isNum(b.low52) && b.high52 + b.low52 > 0) parts.push([((b.high52 - b.low52) / (b.high52 + b.low52) + 1) / 2, 0.2]);
    if (!parts.length) return null;
    const w = parts.reduce((a, [, x]) => a + x, 0);
    return Math.round((parts.reduce((a, [v, x]) => a + v * x, 0) / w) * 100);
  }
  const moodLabel = (s) => (s >= 80 ? "매우 뜨거움" : s >= 60 ? "뜨거움" : s >= 40 ? "보통" : s >= 20 ? "차가움" : "얼어붙음");
  const moodTone = (s) => (s >= 60 ? "hot" : s >= 40 ? "mid" : "cold");

  function gaugeSvg(score) {
    const seg = [["#2E64A5", 0, 20], ["#6E9BCB", 20, 40], ["#C9C2B4", 40, 60], ["#E39A9A", 60, 80], ["#D14B4B", 80, 100]];
    const P = (v, r) => { const a = Math.PI * (1 - v / 100); return [100 + r * Math.cos(a), 100 - r * Math.sin(a)]; };
    const arc = (a, b) => { const [x1, y1] = P(a + 0.8, 80), [x2, y2] = P(b - 0.8, 80); return `M${x1.toFixed(1)} ${y1.toFixed(1)}A80 80 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`; };
    const [nx, ny] = P(score ?? 50, 62);
    return `<svg class="gauge" viewBox="0 0 200 112" role="img" aria-label="시장 분위기 ${score ?? "–"}점">
      ${seg.map(([c, a, b]) => `<path d="${arc(a, b)}" stroke="${c}" stroke-width="14" fill="none" stroke-linecap="butt"/>`).join("")}
      ${score === null ? "" : `<line x1="100" y1="100" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="needle" stroke-width="3.5" stroke-linecap="round"/><circle cx="100" cy="100" r="6" class="needle-dot"/>`}
      <text x="22" y="111" class="gl">차가움</text><text x="178" y="111" class="gl" text-anchor="end">뜨거움</text></svg>`;
  }

  // chgOf: 테마별 등락(기본은 지금 값, 브리핑은 그 시각 스냅샷)
  function hotTopics(chgOf) {
    const gs = (GROUPS?.themes || []).map((g) => (chgOf ? { ...g, ...chgOf(g) } : g)).filter((g) => (g.total || 0) >= 5 && isNum(g.chg));
    if (!gs.length) return [];
    const sorted = gs.slice().sort((a, b) => b.chg - a.chg);
    const picks = sorted.slice(0, 3).map((g) => ({ g, tag: g.chg >= 0.03 ? "급등" : "강세", tone: "up" }));
    const worst = sorted[sorted.length - 1];
    if (worst && worst.chg < 0) picks.push({ g: worst, tag: "약세", tone: "down" });
    return picks;
  }

  // 10초 브리핑은 하루 세 번(11:00 · 장 마감 · NXT 마감) 찍어 둔 스냅샷으로 보여줌


  // 미국 분위기 0~100 = 주요 지수(S&P·나스닥·다우·반도체) 평균 등락 60% + VIX 수준 40%
  function usMoodScore() {
    const ix = (US?.indices || []).filter((x) => isNum(x.chg));
    const parts = [];
    if (ix.length) parts.push([clamp01((ix.reduce((a, x) => a + x.chg, 0) / ix.length + 0.03) / 0.06), 0.6]);
    if (isNum(US?.vix?.close)) parts.push([clamp01((35 - US.vix.close) / 23), 0.4]);
    if (!parts.length) return null;
    const w = parts.reduce((a, [, x]) => a + x, 0);
    return Math.round((parts.reduce((a, [v, x]) => a + v * x, 0) / w) * 100);
  }
  function usMoodLine() {
    const ix = US?.indices || [];
    const by = (k) => ix.find((x) => x.key === k);
    const nq = by("nasdaq"), dj = by("dow"), sox = by("sox");
    if (!nq || !dj) return "미국 마감 데이터를 기다리는 중이에요";
    const tech = (nq.chg + (sox?.chg ?? nq.chg)) / 2;
    if (tech < -0.01 && dj.chg > 0) return "기술주는 약세, 경기·가치주로 돈이 이동";
    if (tech > 0.01 && dj.chg < 0) return "기술주 독주, 나머지는 쉬어감";
    if (tech > 0 && dj.chg > 0) return "기술주와 경기주가 함께 오름";
    if (tech < 0 && dj.chg < 0) return "전반적인 위험 회피 분위기";
    return "방향을 탐색하는 혼조세";
  }
  function usMoodCard() {
    if (!US) return "";
    const s = usMoodScore();
    const ix = US.indices || [];
    const v = US.vix, fx = US.usdkrw;
    return `<div class="brief-mood brief-us ${s === null ? "" : moodTone(s)}">
        <div class="eyebrow">미국 장 · ${esc(US.as_of || "")} 마감</div>
        ${gaugeSvg(s)}
        <div class="mood-score num">${s ?? "–"}<span>${s === null ? "" : moodLabel(s)}</span></div>
        <p class="mood-line">${esc(usMoodLine())}</p>
        <div class="us-grid">
          ${ix.map((x) => `<div class="us-cell"><em>${esc(x.name)}</em><b class="num ${cls(x.chg)}">${pct(x.chg, 2)}</b><span class="num muted">${isNum(x.close) ? x.close.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "–"}</span></div>`).join("")}
          ${v ? `<div class="us-cell"><em>VIX 공포지수</em><b class="num">${isNum(v.close) ? v.close.toFixed(1) : "–"}</b><span class="num ${cls(-(v.chg || 0))}">${pct(v.chg, 1)}</span></div>` : ""}
          ${fx ? `<div class="us-cell"><em>원/달러</em><b class="num">${isNum(fx.close) ? won(fx.close) : "–"}</b><span class="num ${cls(fx.chg)}">${pct(fx.chg, 2)}</span></div>` : ""}
        </div>
        ${US.preview ? `<div class="us-note">미리보기 · 일부 값은 예시예요</div>` : ""}
      </div>`;
  }

  function briefCard() {
    const B = LIVE?.brief;
    const k = B?.kospi || MK.kospi || {}, b = B?.breadth || MK.breadth || {};
    const s = moodScore(b, k);
    const topics = hotTopics(B?.themes ? (g) => { const v = B.themes[String(g.no)]; return v ? { chg: v[0], rise: v[1], fall: v[2] } : { chg: null }; } : null);
    const bLabel = B ? `${B.label} · ${B.at.slice(5, 10).replace("-", "/")}` : MK.as_of || "";
    const lead = topics.find((t) => t.tone === "up")?.g, lag = topics.find((t) => t.tone === "down")?.g;
    const line = lead
      ? `${esc(lead.name)}${lag ? ` 강세, ${esc(lag.name)} 약세` : " 테마가 시장을 이끄는 날"}`
      : "오늘의 시장 흐름을 정리하고 있어요";
    const total = (b.up || 0) + (b.down || 0);
    const auto = Object.values(NEWS?.auto || {}).flat().filter((n) => n.impact && n.impact !== "중립")
      .sort((a, c) => `${c.date}${c.time || ""}`.localeCompare(`${a.date}${a.time || ""}`));
    const seen = new Set(), heads = [];
    for (const n of auto) { if (seen.has(n.title)) continue; seen.add(n.title); heads.push(n); if (heads.length >= 3) break; }
    return `<section class="brief ${US ? "has-us" : ""}">
      <div class="brief-mood ${s === null ? "" : moodTone(s)}">
        <div class="eyebrow">10초 브리핑 · 한국 장 · ${esc(bLabel)}<a class="brief-more" href="#/brief">오늘·이번 주 정리 →</a></div>
        ${gaugeSvg(s)}
        <div class="mood-score num">${s ?? "–"}<span>${s === null ? "" : moodLabel(s)}</span></div>
        <p class="mood-line">${line}</p>
        <div class="mood-chips">
          ${isNum(k.chg) ? `<span class="mchip"><em>코스피</em><b class="num ${cls(k.chg)}">${pct(k.chg, 2)}</b></span>` : ""}
          ${total ? `<span class="mchip"><em>상승 종목</em><b class="num">${Math.round((b.up / total) * 100)}%</b></span>` : ""}
          ${isNum(b.high52) ? `<span class="mchip"><em>52주 신고가</em><b class="num">${b.high52}</b></span>` : ""}
        </div>
        ${total ? `<div class="breadth-bar" title="상승 ${b.up} · 하락 ${b.down}"><i class="u" style="flex:${b.up}"></i><i class="d" style="flex:${b.down}"></i></div>
        <div class="breadth-legend num"><span class="up">상승 ${b.up.toLocaleString("ko-KR")}</span><span class="down">하락 ${b.down.toLocaleString("ko-KR")}</span></div>` : ""}
      </div>
      ${usMoodCard()}
      <div class="brief-topics">
        <div class="tcol"><div class="eyebrow">지금 뜨는 토픽</div>
        ${topics.length ? topics.map(({ g, tag, tone }) => `
          <a class="topic" href="#/market/g/theme/${g.no}">
            <span class="ttag ${tone}">${tag}</span>
            <span class="tbody"><b>${esc(g.name)}</b>
              <span class="tlead">${(tone === "down" ? groupLaggards(g, 3) : groupLeaders(g, 3)).map((l) => `${esc(l.name)} <em class="${cls(l.chg)}">${pct(l.chg, 1)}</em>`).join(" · ")}</span></span>
            <span class="tchg num ${cls(g.chg)}">${pct(g.chg, 1)}</span>
          </a>`).join("") : `<div class="empty">다음 자동 갱신 후 표시됩니다.</div>`}</div>
        ${heads.length ? `<div class="hcol"><div class="eyebrow">오늘의 헤드라인</div>
          ${heads.map((n) => posLocked(n.impact) ? `<div class="headline">${impactBadge(n.impact)}${posLockHTML(n.impact)}</div>` : `<a class="headline" href="${esc(n.url || "#/news")}" ${n.url ? 'target="_blank" rel="noopener"' : ""}>
            ${impactBadge(n.impact)}<span>${esc(n.title)}</span><em>${esc(n.source || "")}</em></a>`).join("")}</div>` : ""}
      </div>
    </section>`;
  }

  function heatmapCard() {
    const gs = themeStats().filter((g) => g.n >= 4 && isNum(g.chg));
    if (gs.length < 6) return "";
    const s = gs.slice().sort((a, b) => b.chg - a.chg);
    const pick = [...s.slice(0, 12), ...s.slice(-6)];
    const max = Math.max(0.01, ...pick.map((g) => Math.abs(g.chg)));
    const tile = (g, i) => {
      const t = Math.min(1, Math.abs(g.chg) / max);
      const lvl = g.chg === 0 ? 0 : Math.max(1, Math.ceil(t * 4));
      return `<a class="tile ${g.chg >= 0 ? "u" : "d"}${lvl} ${i < 2 ? "big" : ""}" href="#/market/g/theme/${g.no}" title="${esc(g.name)} · 거래대금 10억 이상 ${g.n}종목 중앙값${g.lead.chg ? ` · ${esc(g.lead.chg.name)} 1종목 주도` : ""}">
        <span class="tn">${esc(g.name)}</span><b class="num">${pct(g.chg, 1)}</b></a>`;
    };
    return `<div class="card section">
      <div class="card-head"><div><h2>테마 지도</h2><div class="muted" style="font-size:12.5px">오늘 가장 강한 테마 12개와 약한 테마 6개 · 거래대금 10억 이상 종목의 중앙값 · 색이 진할수록 많이 움직였어요</div></div><a class="more" href="#/market/groups/theme">전체 →</a></div>
      <div class="heatmap">${pick.map(tile).join("")}</div>
    </div>`;
  }

  // ------------------------------------------------------------ 홈
  // v62: 홈형 / 보드형 전환 — assets/formula-lab.js(KM_LAB)가 있으면 홈 맨 위에 스위치를 놓는다.
  //       모듈을 못 불러오면(lbMod() == null) 기존 홈 그대로.
  function pageHome() {
    const L = lbMod();
    if (!L) return homeBody();
    const v = L.view(), bar = L.viewSwitchHtml(v);
    if (v === "board") return `${staleBanner()}${adminBanner()}${bar}${L.boardHtml(v62Model("home"))}`;
    return `${bar}${homeBody()}`;
  }
  function homeBody() {
    const T = MK.themes;
    const top = T[0], low = [...T].filter((t) => isNum(t.score)).sort((a, b) => a.score - b.score)[0];
    const all = Object.values(MK.stocks);
    const ups = all.filter((s) => (s.r1m || 0) > 0).length;
    const k = MK.kospi;
    const curated = (NEWS?.curated || []).slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const auto = Object.values(NEWS?.auto || {}).flat().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const latest = (auto.length ? auto : curated).slice(0, 5);
    return `${staleBanner()}${adminBanner()}
    ${homeTopHtml()}
    ${myCondCardHtml()}
    ${leaderApproxCard()}
    ${indexCards()}
    ${briefCard()}
    ${heatmapCard()}
    ${leadersCard()}
    ${watchHomeCard()}
    ${signalHomeCard()}
    <div class="grid g-main section">
      ${rankingCard()}
      <div class="card">
        <div class="card-head"><h2>종목 빠른 검색</h2><a class="more" href="#/search">검색 화면 →</a></div>
        ${searchBox("home-q")}
        <div class="card-head" style="margin-top:22px"><h2>최근 테마 뉴스</h2><a class="more" href="#/news">전체 →</a></div>
        ${newsItems(latest)}
      </div>
    </div>
    ${Object.keys(ALL).length ? `<div class="section">${homeMarketCard()}</div>` : ""}
    ${installCard()}`;
  }

  // ------------------------------------------------------------ 테마
  function stockTable(codes) {
    return `<div class="table-wrap"><table>
      <thead><tr><th>종목</th><th class="r">종가</th><th class="r">1개월</th><th class="r">3개월</th><th>52주 위치</th><th>모멘텀</th><th>메모</th></tr></thead>
      <tbody>${codes.map((c) => {
        const s = MK.stocks[c] || {};
        const gt = goldTrace(c), bt = boraTrace(c);
        return `<tr class="link" data-go="#/company/${c}">
          <td><span class="stock-name">${esc(s.name || nameOf(c))}</span><span class="code">${c}</span>${warnBadge(c)}${(gt || bt) ? `<div class="stock-sub">${gt}${bt}</div>` : ""}</td>
          <td class="r num">${won(s.close)}</td>
          <td class="r num ${cls(s.r1m)}">${pct(s.r1m)}</td>
          <td class="r num ${cls(s.r3m)}">${pct(s.r3m)}</td>
          <td>${pos52(s.pos52)}</td>
          <td>${verdictBadge(s.momentum || "확인 필요")}</td>
          <td class="memo">${esc(memoOf(c))}</td></tr>`;
      }).join("")}</tbody></table></div>`;
  }

  function pageMyThemes(focus) {
    const T = MK.themes;
    const sel = focus && T.find((t) => t.name === focus) ? focus : null;
    const list = sel ? T.filter((t) => t.name === sel) : T;
    return `${staleBanner()}
    <div class="page-head"><div><h1>섹터·관심 테마</h1><p class="lede">매일 바뀌는 자동 섹터 순위, 내가 ☆로 등록한 관심 테마, 기본 추천 테마예요. <a href="#/themes" style="color:var(--accent-ink)">← 전체 테마 모니터</a></p></div><a class="btn primary" href="#/sectors">섹터 검색기</a></div>
    ${sel ? "" : autoSectorCard()}
    ${sel ? "" : myThemesCard(false)}
    <h2 style="margin:18px 0 10px;font-size:17px">기본 추천 테마 <span class="muted" style="font-size:12.5px;font-weight:500">핵심 종목을 매일 자세히 분석하는 8개 테마</span></h2>
    <div class="chips"><a class="chip ${sel ? "" : "on"}" href="#/themes/mine">전체</a>${T.map((t) => `<a class="chip ${sel === t.name ? "on" : ""}" href="#/themes/${encodeURIComponent(t.name)}">${esc(t.name)}</a>`).join("")}</div>
    ${sel ? "" : `<div style="margin-bottom:16px">${rankingCard()}</div>`}
    ${list.map((t) => `
      <div class="card theme-block">
        <div class="theme-head"><span class="badge acc num">${t.rank ?? "–"}위</span><h2>${esc(t.name)}</h2>${verdictBadge(t.verdict)}
          <div class="theme-kpis num"><span>관심도<b>${t.score ?? "–"}</b></span><span>평균 1개월<b class="${cls(t.avg1m)}">${pct(t.avg1m)}</b></span><span>평균 3개월<b class="${cls(t.avg3m)}">${pct(t.avg3m)}</b></span>${isNum(t.rel1m) ? `<span>코스피 대비 1개월<b class="${cls(t.rel1m)}">${pct(t.rel1m)}p</b></span>` : ""}<span>상승<b>${t.up}/${t.total}</b></span></div>
        </div>
        ${themeSent(t.name) ? `<div class="theme-sent"><span class="muted">최근 뉴스</span>${sentBar(themeSent(t.name))}<a class="more" href="#/news">뉴스 보기 →</a></div>` : ""}
        ${stockTable(t.stocks)}
      </div>`).join("")}
    ${sel ? "" : themeRankAll()}`;
  }


  // ------------------------------------------------------------ 테마 모니터 (네이버 테마 전체 자동)
  const thState = { period: "chg", view: "all" };
  const PERIODS = [["chg", "오늘"], ["r1w", "1주"], ["r1m", "1개월"], ["r3m", "3개월"]];
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  let THEME_CACHE = null, THEME_ALL_COUNT = 0;
  const MIN_AMOUNT = 1e9;        // A. 거래대금 10억 미만은 테마 계산에서 제외
  const LEAD_SHARE = 0.5;        // B. 한 종목이 상승분의 50% 이상이면 쏠림 표시
  const FAMILY_OVERLAP = 0.75;   // D. 작은 쪽의 75% 이상 + 큰 쪽의 60% 이상이 겹치면 같은 테마 가족
  const NOT_THEME = /밸류업|신규상장|스팩|SPAC|기업인수목적/i; // 지수·상장 묶음은 테마가 아님
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
  function themeStats() {
    if (THEME_CACHE) return THEME_CACHE;
    let out = (GROUPS?.themes || []).filter((g) => (g.total || 0) >= 3 && !NOT_THEME.test(g.name)).map((g) => {
      const all = (g.codes || []).map((c) => ({ code: c, name: nameOf(c), ...(ALL[c] || {}) })).filter((x) => isNum(x.chg));
      const m = all.filter((x) => (x.amount || 0) >= MIN_AMOUNT);
      const pick = (k) => median(m.map((x) => x[k]).filter(isNum));
      const t = { no: g.no, name: g.name, n: m.length, nAll: all.length, chg: pick("chg"), r1w: pick("r1w"), r1m: pick("r1m"), r3m: pick("r3m"),
        amount: m.reduce((a, x) => a + (x.amount || 0), 0), hi: m.filter((x) => isNum(x.pos52) && x.pos52 >= 0.98).length, members: m, codes: new Set(m.map((x) => x.code)) };
      t.lead = {};
      for (const k of ["chg", "r1w", "r1m", "r3m"]) {
        const pos = m.filter((x) => isNum(x[k]) && x[k] > 0);
        const sum = pos.reduce((a, x) => a + x[k], 0);
        const top = pos.sort((a, b) => b[k] - a[k])[0];
        if (top && m.length >= 4 && sum > 0 && top[k] / sum >= LEAD_SHARE) t.lead[k] = { name: top.name, share: top[k] / sum };
      }
      return t;
    }).filter((t) => t.n >= 3);
    // 비슷한 테마 묶기: 큰 테마부터 대표로 두고, 대표와 60% 이상 겹치면 그 가족으로
    const reps = [];
    for (const t of [...out].sort((a, b) => b.n - a.n)) {
      const rep = reps.find((r) => { let c = 0; for (const x of t.codes) if (r.codes.has(x)) c++; return t.codes.size >= 5 && r.codes.size >= 5 && c / Math.min(t.codes.size, r.codes.size) >= FAMILY_OVERLAP && c / Math.max(t.codes.size, r.codes.size) >= 0.6; });
      if (rep) (rep.family ||= []).push(t.name); else reps.push(t);
    }
    THEME_ALL_COUNT = out.length;
    out = reps;
    const rankBy = (k) => { const s = out.filter((t) => isNum(t[k])).sort((a, b) => b[k] - a[k]); s.forEach((t, i) => (t["rk_" + k] = i + 1)); };
    ["chg", "r1w", "r1m", "r3m", "amount"].forEach(rankBy);
    out.forEach((t) => {
      const { chg, r1w, r1m } = t;
      t.jump = isNum(t.rk_r1m) && isNum(t.rk_r1w) ? t.rk_r1m - t.rk_r1w : 0;
      t.signal = !isNum(r1w) || !isNum(r1m) ? ["확인 필요", ""]
        : r1m >= 0.4 || r1w >= 0.25 ? ["과열 주의", "warn"]
        : r1w >= 0.05 && r1m <= 0.05 ? ["새로 부상", "acc"]
        : r1w > 0 && r1m >= 0.1 && chg >= 0 ? ["지속 강세", "pos"]
        : r1m >= 0.1 && r1w < 0 ? ["눌림목", "good"]
        : r1w < 0 && r1m < 0 && chg < 0 ? ["지속 약세", "neg"]
        : chg >= 0.02 && r1w < 0 ? ["단기 반등", "acc"]
        : chg <= -0.02 && r1w > 0 ? ["차익 실현", "warn"]
        : r1m >= 0.05 ? ["완만한 상승", "pos"]
        : r1m <= -0.05 ? ["완만한 하락", "neg"]
        : ["횡보", ""];
    });
    return (THEME_CACHE = out);
  }
  function upRatio(t, k) {
    const v = t.members.map((x) => x[k]).filter(isNum);
    return v.length ? v.filter((x) => x > 0).length / v.length : 0;
  }
  function pageThemes(focus) {
    if (focus === "mine" || (focus && CFG.themes.some((t) => t.name === focus))) return pageMyThemes(focus === "mine" ? null : focus);
    const T = themeStats();
    if (!T.length) return `<div class="page-head"><div><h1>테마 모니터</h1></div></div><div class="empty">테마 데이터는 다음 자동 갱신 후 표시됩니다.</div>`;
    const k = thState.period, pl = PERIODS.find((p) => p[0] === k)[1];
    const byChg = [...T].filter((t) => !t.lead.chg && isNum(t.chg)).sort((a, b) => b.chg - a.chg)[0];
    const rising = [...T].filter((t) => (t.r1w || 0) > 0).sort((a, b) => b.jump - a.jump)[0];
    const money = [...T].sort((a, b) => b.amount - a.amount)[0];
    let rows = T.filter((t) => isNum(t[k]));
    if (thState.view === "up") rows = rows.filter((t) => t[k] > 0);
    if (thState.view === "down") rows = rows.filter((t) => t[k] < 0);
    if (thState.view === "new") rows = rows.filter((t) => t.signal[0] === "새로 부상" || (t.jump >= 60 && (t.r1w || 0) > 0));
    if (thState.view === "hot") rows = rows.filter((t) => t.signal[0] === "과열 주의");
    rows.sort((a, b) => (thState.view === "down" ? a[k] - b[k] : b[k] - a[k]));
    const hl = (t, label, val, foot) => t ? `<a class="card stat th-hl" href="#/market/g/theme/${t.no}"><div class="label">${label}</div><div class="value sm">${esc(t.name)}</div><div class="foot">${val}</div>${foot ? `<div class="foot muted">${foot}</div>` : ""}</a>` : "";
    return `${staleBanner()}
    <div class="page-head"><div><h1>테마 모니터</h1><p class="lede">네이버 테마 ${THEME_ALL_COUNT}개를 비슷한 것끼리 묶어 ${T.length}개로 정리했어요 · 거래대금 10억 이상 종목의 중앙값 기준 · ${esc(GROUPS?.as_of || "")} · <a href="#/themes/mine" style="color:var(--accent-ink)">내 관심 테마 ${CFG.themes.length}개 →</a></p></div></div>
    <div class="grid g3">
      ${hl(byChg, "오늘 가장 강한 테마", `오늘 <b class="${cls(byChg?.chg)}">${pct(byChg?.chg, 1)}</b> · 상승 ${Math.round(upRatio(byChg, "chg") * 100)}%`, byChg?.members.slice().sort((a, b) => b.chg - a.chg).slice(0, 2).map((x) => esc(x.name)).join(" · "))}
      ${hl(rising, "이번 주 새로 뜨는 테마", `1주 <b class="${cls(rising?.r1w)}">${pct(rising?.r1w, 1)}</b> · 순위 ${rising?.rk_r1m}위 → ${rising?.rk_r1w}위`, "1개월 순위보다 1주 순위가 가장 많이 오른 테마")}
      ${hl(money, "돈이 가장 몰린 테마", `거래대금 <b>${bigWon(money?.amount)}</b>`, `오늘 <span class="${cls(money?.chg)}">${pct(money?.chg, 1)}</span>`)}
    </div>
    <div class="card section">
      <div class="th-controls">
        <div class="seg">${PERIODS.map(([v, l]) => `<button class="${v === k ? "on" : ""}" data-period="${v}">${l}</button>`).join("")}</div>
        <div class="chips" style="margin:0">${[["all", "전체"], ["up", "상승"], ["down", "하락"], ["new", "새로 부상"], ["hot", "과열 주의"]].map(([v, l]) => `<button class="chip ${v === thState.view ? "on" : ""}" data-view="${v}">${l}</button>`).join("")}</div>
        <div class="search-box th-search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="th-q" type="search" placeholder="테마 이름 검색 (예: 로봇, 원전)" autocomplete="off"></div>
      </div>
      <div class="muted" style="font-size:12.5px;margin:10px 0 4px">${rows.length}개 테마 · ${pl} 등락률(중앙값) 순 · 막대는 ${pl} 상승 종목 비율</div>
      <div class="table-wrap"><table class="th-table">
        <thead><tr><th class="c-rank">#</th><th>테마</th><th class="r c-val">${pl}</th>${PERIODS.filter(([v]) => v !== k && v !== "r3m").map(([, l]) => `<th class="r hide-s">${l}</th>`).join("")}<th class="hide-s">상승 비율</th><th class="r hide-s">거래대금</th><th class="c-sig">신호</th><th class="hide-m">대장주</th></tr></thead>
        <tbody>${rows.map((t, i) => {
          const ur = upRatio(t, k);
          const lead = t.members.filter((x) => isNum(x[k])).sort((a, b) => b[k] - a[k]).slice(0, 3);
          return `<tr class="link" data-go="#/market/g/theme/${t.no}" data-name="${esc([t.name, ...(t.family || [])].join(" ").toLowerCase())}">
            <td class="muted num">${i + 1}</td>
            <td><b class="th-name">${esc(t.name)}</b>${t.lead[k] ? ` <span class="badge warn lead-badge" title="이 종목이 ${pl} 상승분의 ${Math.round(t.lead[k].share * 100)}%를 차지해요">${esc(t.lead[k].name)} 1종목 주도</span>` : ""}<div class="muted th-sub">${t.n}종목${t.nAll > t.n ? `<span title="거래대금 10억 미만 ${t.nAll - t.n}종목 제외">(전체 ${t.nAll})</span>` : ""}${t.hi ? ` · 신고가 ${t.hi}` : ""}${t.jump >= 30 ? ` · <span class="up">순위 ▲${t.jump}</span>` : ""}${t.family ? ` · <span title="${esc(t.family.join(", "))}">비슷한 테마 ${t.family.length}개 포함</span>` : ""}</div></td>
            <td class="r num big ${cls(t[k])}">${pct(t[k], 1)}</td>
            ${PERIODS.filter(([v]) => v !== k && v !== "r3m").map(([v]) => `<td class="r num hide-s ${cls(t[v])}">${pct(t[v], 1)}</td>`).join("")}
            <td class="hide-s"><div class="ubar" title="상승 ${Math.round(ur * 100)}%"><i style="width:${ur * 100}%"></i></div></td>
            <td class="r num hide-s">${bigWon(t.amount)}</td>
            <td><span class="badge ${t.signal[1]}">${t.signal[0]}</span></td>
            <td class="hide-m th-lead">${lead.map((x) => `${esc(x.name)} <span class="${cls(x[k])}">${pct(x[k], 0)}</span>`).join(" · ")}</td></tr>`;
        }).join("")}</tbody></table></div>
      ${rows.length ? "" : `<div class="empty">지금 이 조건에 해당하는 테마가 없어요.</div>`}
      <div class="empty" id="th-none" hidden>검색 결과가 없어요.</div>
    </div>
    <p class="muted" style="font-size:12.5px;margin-top:10px">계산 기준 — 거래대금 10억 미만 종목 제외 · 테마 값은 평균이 아닌 중앙값(한 종목 급등에 덜 흔들림) · 한 종목이 상승분의 50% 이상이면 "1종목 주도" 표시 · 종목이 대부분(75% 이상) 겹치는 테마는 하나로 묶음.<br>신호 기준 — 과열 주의: 1개월 +40% 이상 또는 1주 +25% 이상 · 새로 부상: 1주 +5% 이상인데 1개월은 +5% 이하 · 지속 강세: 1주·1개월·오늘 모두 상승(1개월 +10% 이상) · 눌림목: 1개월 +10% 이상인데 1주 하락 · 지속 약세: 오늘·1주·1개월 모두 하락 · 단기 반등: 1주 하락 중 오늘 +2% 이상 · 차익 실현: 1주 상승 중 오늘 -2% 이하 · 그 밖은 1개월 ±5%로 완만한 상승/하락/횡보. 규칙 기반 참고 지표예요.</p>`;
  }
  function wireThemes() {
    document.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => { thState.period = b.dataset.period; rerender(); }));
    document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { thState.view = b.dataset.view; rerender(); }));
    const q = document.getElementById("th-q");
    q?.addEventListener("input", () => {
      const v = q.value.trim().toLowerCase();
      let n = 0;
      document.querySelectorAll(".th-table tbody tr").forEach((tr) => { const ok = !v || tr.dataset.name.includes(v); tr.hidden = !ok; if (ok) n++; });
      document.getElementById("th-none").hidden = n > 0;
    });
  }

  // ------------------------------------------------------------ 검색
  function searchBox(id, value = "") {
    return `<div class="search-box">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="${id}" type="search" autocomplete="off" placeholder="종목명 또는 코드 검색" value="${esc(value)}">
      <kbd class="sk">/</kbd>
      <div class="suggest" hidden></div></div>`;
  }
  // 최근 본 종목 (이 브라우저에만 저장)
  const RECENT_KEY = "km_recent";
  const recentCodes = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch { return []; } };
  function pushRecent(code) { try { localStorage.setItem(RECENT_KEY, JSON.stringify([code, ...recentCodes().filter((c) => c !== code)].slice(0, 8))); } catch {} }
  // 초성 검색: "ㅅㅅㅈㅈ" → 삼성전자
  const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
  const choOf = (str) => [...str].map((ch) => { const c = ch.charCodeAt(0) - 0xac00; return c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch; }).join("");
  const isCho = (q) => /^[ㄱ-ㅎ]+$/.test(q);
  function suggestRow(r, i, hi) {
    const q = ALL[r[1]] || {}, th = themeOfCode(r[1]);
    return `<button data-code="${r[1]}" data-name="${esc(r[0])}" class="${i === hi ? "hi" : ""}">${logoMark(r[1], r[0])}
      <span class="sg-main"><b>${esc(r[0])}</b><span class="sg-sub"><span class="num">${r[1]}</span>${r[2] ? ` · ${esc(r[2])}` : ""}${th.length ? ` · ${esc(th[0])}` : ""}</span></span>
      <span class="sg-px"><span class="num">${isNum(q.close) ? won(q.close) + "원" : ""}</span><span class="num ${cls(q.chg)}">${isNum(q.chg) ? pct(q.chg, 2) : ""}</span></span><span class="sg-cons"></span></button>`;
  }
  // 검색 결과(드롭다운)에도 종목별 「목표주가 · 투자의견」 한 줄 — 종목 상세와 같은 companies/<코드>.json 컨센서스
  const CONS_PROMISE = new Map();
  function consensusOf(code) {
    if (!CONS_PROMISE.has(code)) {
      CONS_PROMISE.set(code, getJSON(`companies/${code}.json`).then((c) => {
        if (!c) return null;
        return consensusData(c.fundamentals || {}, ALL[code]?.close ?? c.price?.close);
      }).catch(() => null));
    }
    return CONS_PROMISE.get(code);
  }
  function hydrateCons(box) {
    if (!CAN_SEE()) return; // 목표주가·투자의견은 종목 상세와 마찬가지로 승인 회원만
    box.querySelectorAll("button[data-code]").forEach((btn) => {
      const el = btn.querySelector(".sg-cons");
      if (!el) return;
      consensusOf(btn.dataset.code).then((d) => {
        if (!btn.isConnected) return;
        const html = consMiniHTML(d);
        el.innerHTML = html;
        el.classList.toggle("on", !!html);
      });
    });
  }

  function wireSearch(id) {
    const input = document.getElementById(id);
    if (!input) return;
    const box = input.parentElement.querySelector(".suggest");
    let hits = [], hi = -1;
    const byCode = (c) => LIST.find((r) => r[1] === c);
    const draw = () => {
      if (!hits.length) { box.hidden = true; return; }
      box.hidden = false;
      box.innerHTML = hits.map((r, i) => (r.head ? `<div class="sg-h">${esc(r.head)}</div>` : suggestRow(r, i, hi))).join("");
      hydrateCons(box);
    };
    const home = () => {
      const rec = recentCodes().map(byCode).filter(Boolean).slice(0, 5);
      const pop = Object.entries(ALL).filter(([, v]) => isNum(v.amount)).sort((a, b) => b[1].amount - a[1].amount).slice(0, 5).map(([c]) => byCode(c)).filter(Boolean);
      hits = [...(rec.length ? [{ head: "최근 본 종목" }, ...rec] : []), { head: "지금 거래 많은 종목" }, ...pop];
      hi = -1; draw();
    };
    input.addEventListener("focus", () => { if (!input.value.trim() && !input.dataset.pick) home(); });
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      hi = -1;
      if (!q) { if (input.dataset.pick) { hits = []; return draw(); } return home(); }
      const starts = [], has = [], cho = isCho(q);
      for (const r of LIST) {
        const n = r[0].toLowerCase(), key = cho ? choOf(r[0]) : n;
        if (key.startsWith(q) || r[1].toLowerCase().startsWith(q)) starts.push(r);  // v57: 영문 혼합 코드 소문자 입력도 허용
        else if (key.includes(q)) has.push(r);
        if (starts.length >= 12) break;
      }
      // 시가총액 큰 종목을 위로
      const mc = (r) => ALL[r[1]]?.marcap || 0;
      hits = [...starts.sort((a, b) => mc(b) - mc(a)), ...has.sort((a, b) => mc(b) - mc(a))].slice(0, 10);
      draw();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { do { hi = Math.min(hits.length - 1, hi + 1); } while (hits[hi]?.head && hi < hits.length - 1); draw(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { do { hi = Math.max(0, hi - 1); } while (hits[hi]?.head && hi > 0); draw(); e.preventDefault(); }
      else if (e.key === "Enter") {
        const r = hits[hi >= 0 ? hi : 0]?.head ? hits.find((x) => !x.head) : hits[hi >= 0 ? hi : 0];
        if (r && input.dataset.pick) { e.preventDefault(); input.value = r[0]; input.dataset.code = r[1]; hits = []; draw(); input.dispatchEvent(new CustomEvent("picked", { detail: r[1] })); return; }
        if (r) location.hash = `#/company/${r[1]}`;
      } else if (e.key === "Escape") { hits = []; draw(); }
    });
    box.addEventListener("mousedown", (e) => {
      const b = e.target.closest("button");
      if (b) { e.preventDefault(); if (input.dataset.pick) { input.value = b.dataset.name; input.dataset.code = b.dataset.code; hits = []; draw(); input.dispatchEvent(new CustomEvent("picked", { detail: b.dataset.code })); } else location.hash = `#/company/${b.dataset.code}`; }
    });
    input.addEventListener("blur", () => setTimeout(() => (box.hidden = true), 120));
  }

  function pageSearch(code) {
    const row = code ? LIST.find((r) => r[1] === code) : null;
    let detail = "";
    if (code && !row) detail = `<div class="empty">종목코드 ${esc(code)} 를 목록에서 찾지 못했습니다.</div>`;
    if (row) {
      const themes = themeOfCode(code);
      const tracked = trackedCodes().includes(code);
      const theme = themes[0] ? MK.themes.find((t) => t.name === themes[0]) : null;
      const related = theme ? theme.stocks.filter((c) => c !== code) : [];
      const s = MK.stocks[code];
      detail = `<div class="grid g2 section">
        <div class="card">
          <div class="company-title"><h2 style="font-size:22px">${esc(row[0])}</h2><span class="code num">${code}</span><span class="badge">${esc(row[2] || "")}</span></div>
          <dl class="kv" style="margin-top:16px">
            <dt>추천 테마</dt><dd>${themes.length ? themes.map((t) => `<a class="badge acc" href="#/themes/${encodeURIComponent(t)}">${esc(t)}</a>`).join(" ") : `<span class="muted">미등록</span>`}</dd>
            <dt>테마 점수</dt><dd>${theme ? `<span class="num">${theme.score ?? "–"}</span> ${verdictBadge(theme.verdict)} <span class="muted">(${theme.rank}위)</span>` : `<span class="muted">–</span>`}</dd>
            <dt>최근 종가</dt><dd class="num">${s ? won(s.close) : "–"}</dd>
            <dt>1개월 / 3개월</dt><dd class="num">${s ? `<span class="${cls(s.r1m)}">${pct(s.r1m)}</span> / <span class="${cls(s.r3m)}">${pct(s.r3m)}</span>` : "–"}</dd>
            <dt>같은 테마</dt><dd>${related.length ? related.map((c) => `<a href="#/search/${c}" style="text-decoration:underline;text-underline-offset:3px">${esc(nameOf(c))}</a>`).join(" · ") : `<span class="muted">–</span>`}</dd>
          </dl>
          <div class="btn-row">${tracked ? `<a class="btn primary" href="#/company/${code}">기업분석 보기 →</a>` : ""}${stockLinks(code)}</div>
        </div>
        <div class="card">
          <h2>${tracked ? "자동 분석 대상" : "자동 분석 대상이 아닙니다"}</h2>
          <p class="sub" style="font-size:14px;margin:8px 0 0">${tracked
            ? "이 종목은 매일 시세·재무·뉴스가 자동으로 수집됩니다."
            : `매일 자동 분석을 받으려면 GitHub 저장소의 <b>data/config.json</b> 에서 원하는 테마의 <b>stocks</b> 목록에 추가하거나, <b>extra_companies</b> 에 코드 <b class="num">"${code}"</b> 를 넣으세요. 다음 갱신부터 기업분석에 나타납니다.`}</p>
        </div></div>`;
    }
    const tracked = trackedCodes();
    return `<div class="page-head"><div><h1>종목 검색</h1><p class="lede">국내 상장 ${LIST.length.toLocaleString()}개 종목에서 검색하고, 관심 테마와 관련 종목을 연결해 봅니다.</p></div></div>
      ${searchBox("q", row ? row[0] : "")}
      ${detail}
      ${row ? "" : `<div class="card section"><div class="card-head"><h2>자동 분석 중인 종목</h2><span class="muted" style="font-size:13px">${tracked.length}개</span></div>
        <div class="chips" style="margin:0">${tracked.map((c) => `<a class="chip" href="#/company/${c}">${esc(nameOf(c))}</a>`).join("")}</div></div>`}`;
  }

  // ------------------------------------------------------------ 기업분석
  const tagPER = (v) => (!isNum(v) ? null : v <= 0 ? "부정" : v <= 15 ? "긍정" : v <= 25 ? "중립" : "부정");
  const tagPBR = (v) => (!isNum(v) ? null : v <= 1.5 ? "긍정" : v <= 2.5 ? "중립" : "부정");
  const tagROE = (v) => (!isNum(v) ? null : v >= 0.15 ? "긍정" : v >= 0.08 ? "중립" : "부정");
  const tagDebt = (v) => (!isNum(v) ? null : v <= 0.5 ? "긍정" : v <= 1 ? "중립" : "부정");
  const tagOPM = (v) => (!isNum(v) ? null : v >= 0.15 ? "긍정" : v >= 0.05 ? "중립" : "부정");
  const tagBadge = (t) => (t ? `<span class="badge ${t === "긍정" ? "pos" : t === "부정" ? "neg" : ""}">${t}</span>` : "");

  function companyScore(c, price) {
    const f = c.fundamentals || {};
    const q = c.quarters || [];
    const items = [];
    // 밸류에이션 (PER 10 + PBR 10)
    if (isNum(f.per) && isNum(f.pbr)) {
      const p = f.per <= 0 ? 2 : f.per <= 10 ? 10 : f.per <= 15 ? 8 : f.per <= 25 ? 5 : 2;
      const b = f.pbr <= 0.7 ? 10 : f.pbr <= 1.5 ? 8 : f.pbr <= 2.5 ? 5 : 2;
      items.push(["밸류에이션", p + b, `PER ${f.per.toFixed(1)}배 → ${p}점, PBR ${f.pbr.toFixed(2)}배 → ${b}점`]);
    } else items.push(["밸류에이션", null]);
    const r = f.roe;
    items.push(["수익성", isNum(r) ? (r >= 0.2 ? 20 : r >= 0.15 ? 17 : r >= 0.1 ? 14 : r >= 0.08 ? 11 : r >= 0.05 ? 7 : 3) : null, isNum(r) ? `ROE ${(r * 100).toFixed(1)}% (20% 이상 만점)` : ""]);
    const d = f.debt_ratio;
    items.push(["재무안정성", isNum(d) ? (d <= 0.5 ? 20 : d <= 1 ? 16 : d <= 1.5 ? 12 : d <= 2 ? 8 : d <= 3 ? 4 : 1) : null, isNum(d) ? `부채비율 ${Math.round(d * 100)}% (50% 이하 만점)` : ""]);
    if (q.length >= 2 && isNum(q[0].op_income) && isNum(q[1].op_income)) {
      const yoy = q[4] && isNum(q[4].op_income) ? q[0].op_income > q[4].op_income : null;
      const revYoy = q[4] && isNum(q[4].revenue) && isNum(q[0].revenue) ? q[0].revenue > q[4].revenue : null;
      let s = 10 + (q[0].op_income >= q[1].op_income ? 4 : -4);
      if (yoy !== null) s += yoy ? 4 : -4;
      if (revYoy !== null) s += revYoy ? 2 : -2;
      items.push(["실적 모멘텀", Math.max(0, Math.min(20, s)), `영업이익 전분기 대비 ${q[0].op_income >= q[1].op_income ? "증가" : "감소"}${yoy === null ? "" : `, 전년 대비 ${yoy ? "증가" : "감소"}`}${revYoy === null ? "" : `, 매출 전년 대비 ${revYoy ? "증가" : "감소"}`}`]);
    } else items.push(["실적 모멘텀", null]);
    if (price && isNum(price.r1m) && isNum(price.r3m)) {
      const n = c.news || [];
      const pos = n.filter((x) => x.impact === "긍정").length, neg = n.filter((x) => x.impact === "주의" || x.impact === "부정").length;
      items.push(["시장·뉴스", Math.max(0, Math.min(20, 10 + (price.r1m > 0 ? 3 : -3) + (price.r3m > 0 ? 2 : -2) + Math.min(5, pos) - Math.min(5, neg))), `1개월 ${pct(price.r1m)}, 3개월 ${pct(price.r3m)}, 긍정 뉴스 ${pos}건·악재 ${neg}건`]);
    } else items.push(["시장·뉴스", null]);
    const have = items.filter((i) => i[1] !== null);
    const total = have.length ? Math.round(have.reduce((a, i) => a + i[1], 0) * 100 / (20 * have.length)) : null;
    const grade = total === null ? "자료 부족" : total >= 80 ? "매우 긍정" : total >= 65 ? "긍정" : total >= 50 ? "중립" : total >= 35 ? "주의" : "위험";
    const weakest = have.length ? have.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : "–";
    return { items, total, grade, weakest, partial: have.length < items.length };
  }

  function sliceHist(c, range) {
    if (c?.history?.length > 1) return c.history.slice(-({ "1M": 22, "3M": 66, "6M": 130, "1Y": 999 }[range] || 999));
    if (c?.history_w?.length > 1) return c.history_w.slice(-({ "1M": 5, "3M": 14, "6M": 27, "1Y": 999 }[range] || 999));
    return null;
  }
  function priceChart(data) {
    if (!data || data.length < 2) return `<div class="empty">주가 차트는 이 종목의 자료가 수집되면 표시됩니다.<br>관심 종목(☆)에 추가하면 다음 갱신부터 매일 수집해요.</div>`;
    const W = 720, H = 220, P = { l: 8, r: 56, t: 10, b: 24 };
    const vals = data.map((d) => d[1]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.08 || hi * 0.02; lo -= pad; hi += pad;
    const x = (i) => P.l + (i / (data.length - 1)) * (W - P.l - P.r);
    const y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
    const up = vals[vals.length - 1] >= vals[0];
    const color = up ? "var(--up)" : "var(--down)";
    const path = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[1]).toFixed(1)}`).join("");
    const area = `${path}L${x(data.length - 1).toFixed(1)},${H - P.b}L${x(0).toFixed(1)},${H - P.b}Z`;
    const step0 = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= step0) || step0;
    const ticks = [];
    for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
    const xt = [0, Math.floor((data.length - 1) / 2), data.length - 1];
    return `<div class="chart-box" data-chart='${JSON.stringify({ W, P, lo, hi, H })}'>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="주가 추이">
        <defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".16"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
        ${ticks.map((t) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${W - P.r + 8}" y="${y(t) + 4}" font-size="11" fill="var(--ink-3)">${won(t)}</text>`).join("")}
        ${xt.map((i) => `<text x="${x(i)}" y="${H - 6}" font-size="11" fill="var(--ink-3)" text-anchor="${i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}">${data[i][0].slice(2).replace(/-/g, ".")}</text>`).join("")}
        <path d="${area}" fill="url(#g)"/>
        <path d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
        <line class="xh" x1="0" x2="0" y1="${P.t}" y2="${H - P.b}" stroke="var(--ink-3)" stroke-dasharray="3 3" opacity="0"/>
        <circle class="pt" r="4.5" fill="${color}" stroke="var(--surface)" stroke-width="2" opacity="0"/>
        <rect x="${P.l}" y="0" width="${W - P.l - P.r}" height="${H}" fill="transparent" class="hit"/>
      </svg><div class="chart-tip"></div></div>`;
  }

  function wireChart(data) {
    const box = document.querySelector(".chart-box");
    if (!box || !data) return;
    const { W, P, lo, hi, H } = JSON.parse(box.dataset.chart);
    const svg = box.querySelector("svg"), tip = box.querySelector(".chart-tip");
    const xh = svg.querySelector(".xh"), pt = svg.querySelector(".pt");
    const move = (ev) => {
      const rect = svg.getBoundingClientRect();
      const cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left) * (W / rect.width);
      const i = Math.max(0, Math.min(data.length - 1, Math.round(((cx - P.l) / (W - P.l - P.r)) * (data.length - 1))));
      const px = P.l + (i / (data.length - 1)) * (W - P.l - P.r);
      const py = P.t + (1 - (data[i][1] - lo) / (hi - lo)) * (H - P.t - P.b);
      xh.setAttribute("x1", px); xh.setAttribute("x2", px); xh.setAttribute("opacity", 1);
      pt.setAttribute("cx", px); pt.setAttribute("cy", py); pt.setAttribute("opacity", 1);
      const chg = data[i][1] / data[0][1] - 1;
      tip.innerHTML = `${data[i][0]} · <b>${won(data[i][1])}</b> (${pct(chg)})`;
      tip.style.left = `${(px / W) * rect.width}px`; tip.style.top = `${(py / H) * rect.height}px`; tip.style.opacity = 1;
    };
    const leave = () => { xh.setAttribute("opacity", 0); pt.setAttribute("opacity", 0); tip.style.opacity = 0; };
    svg.addEventListener("mousemove", move); svg.addEventListener("touchmove", move, { passive: true });
    svg.addEventListener("mouseleave", leave); svg.addEventListener("touchend", leave);
  }

  let chartRange = "1Y";
  async function pageCompany(code) {
    const codes = trackedCodes();
    code = normCode(code) || codes[0];
    if (!LMAP[code] && !MK.stocks[code]) return `<div class="empty">종목코드 ${esc(code)} 를 찾지 못했습니다.</div>`;
    if (!codes.includes(code)) codes.unshift(code);
    const c = (await getJSON(`companies/${code}.json`)) || { code, name: nameOf(code), market: LMAP[code]?.[2] };
    const price = { ...(c.price || {}), ...priceOf(code) };
    const starred = watchCodeSet().has(code);   // 회원은 계정 관심종목, 로그인 전에는 이 기기 관심종목
    const f = c.fundamentals || {};
    const sc = companyScore(c, price);
    const notes = CFG.company_notes?.[code];
    const mcap = f.market_cap_eok ?? price.marcap;
    const capTier = !isNum(mcap) ? null : mcap >= 100000 ? "대형주" : mcap >= 10000 ? "중형주" : "소형주";
    const q = c.quarters || [];
    const opYoY = q[4] && isNum(q[0]?.op_income) && isNum(q[4].op_income) ? q[0].op_income - q[4].op_income : null;
    const vt = [tagPER(f.per), tagPBR(f.pbr)].filter(Boolean);
    const heavy = vt.includes("부정");
    const cheap = vt.length === 2 && vt.every((t) => t === "긍정");
    const signals = !CAN_SEE() ? (capTier ? `<span class="badge">${capTier}</span>` : "") + `<span class="badge">투자 신호는 회원 전용</span>` : [
      capTier && `<span class="badge">${capTier}</span>`,
      isNum(f.op_margin) && (f.op_margin >= 0.15 ? `<span class="badge pos">고수익성</span>` : `<span class="badge">수익성 점검</span>`),
      opYoY !== null && (opYoY > 0 ? `<span class="badge pos">이익 모멘텀 ↑</span>` : `<span class="badge neg">이익 모멘텀 ↓</span>`),
      vt.length && (heavy ? `<span class="badge warn" title="PER 또는 PBR이 '부정' 구간">밸류 부담</span>` : cheap ? `<span class="badge good" title="PER·PBR 모두 '긍정' 구간">밸류 매력</span>` : `<span class="badge" title="PER·PBR 보통 구간">밸류 보통</span>`),
    ].filter(Boolean).join("");
    const strategy = (isNum(f.op_margin) && opYoY !== null)
      ? (() => {
          const strong = f.op_margin >= 0.15 && opYoY > 0;
          const weak = f.op_margin < 0.05 || opYoY <= 0;
          const a = strong ? "실적과 수익성 모멘텀이 강합니다. " : weak ? "본업 수익성 또는 이익 모멘텀이 약합니다. " : "수익성은 보통이며 이익 추세 확인이 필요합니다. ";
          const b = heavy ? "PER 또는 PBR이 높은 구간이라 추격매수보다 조정 시 분할 접근이 유리합니다."
            : strong ? "밸류에이션 부담이 크지 않아 실적 추세를 확인하며 비중 확대를 검토할 수 있습니다."
            : cheap ? "지표상 저평가지만 이익 개선이 확인되기 전까지는 비중 확대에 신중한 편이 좋습니다."
            : "밸류에이션은 보통 수준이라 실적 방향이 주가를 좌우할 가능성이 큽니다.";
          return `<b>전략</b> ${a}${b}`;
        })()
      : `<b>전략</b> 재무·분기 실적 자료가 모이면 자동으로 코멘트가 만들어집니다.`;
    const age = daysSince(c.as_of);
    const metric = (label, value, tag, note, tip) => `<div class="metric" title="${esc(tip)}"><div class="label">${label}${tagBadge(tag)}</div><div class="value num">${value}</div>${note ? `<div class="note">${note}</div>` : ""}</div>`;

    return `<div class="page-head">
      <div><div class="company-title"><h1>${esc(c.name || nameOf(code))}</h1><span class="code num">${code}</span>${c.market ? `<span class="badge">${esc(c.market)}</span>` : ""}${warnBadge(code)}${themeOfCode(code).map((t) => `<a class="badge acc" href="#/themes/${encodeURIComponent(t)}">${esc(t)}</a>`).join("")}</div>
      ${(CODE2THEMES[code] || []).length ? `<div class="signal-line"><span class="muted" style="font-size:12.5px;align-self:center">소속 테마</span>${CODE2THEMES[code].slice(0, 5).map((g) => `<a class="badge" href="#/market/g/theme/${g.no}">${esc(g.name)} <span class="${cls(g.chg)}">${pct(g.chg, 1)}</span></a>`).join("")}</div>` : ""}
      <div class="signal-line">${signals || `<span class="muted" style="font-size:13px">재무 자료 수집 전</span>`}${LMAP[code]?.[3] ? `<span class="badge">${esc(LMAP[code][3])}</span>` : ""}</div></div>
      <div style="display:flex;gap:8px;align-items:center">${SB ? `<button class="btn" id="star" data-code="${code}" data-name="${esc(c.name || nameOf(code))}" title="관심 종목">${starred ? "★ 관심" : "☆ 관심 추가"}</button>` : ""}
      <div class="company-search">${searchBox("cq")}</div></div>
    </div>
    ${!c.fundamentals ? `<div class="banner">이 종목의 재무·분기 실적은 아직 수집 전이에요. 전 종목 재무는 평일마다 나눠서 받아 <b>1주일에 한 번</b> 갱신됩니다.</div>` : ""}
    ${c.source === "엑셀 수기 입력" || (age !== null && age > 30) ? `<div class="banner">이 종목의 재무·뉴스는 <b>${esc(c.as_of || "")}</b> 기준${age !== null ? ` (${age}일 전)` : ""}입니다.${c.source === "엑셀 수기 입력" ? " 엑셀에서 옮긴 값이며, 자동 갱신이 시작되면 최신 자료로 바뀝니다." : ""}</div>` : ""}
    <div class="grid g4">
      <div class="card stat"><div class="label">${RT_AT || LIVE ? "현재가" : "최근 종가"}</div><div class="value num"><span class="px" data-px="${code}">${won(price.close)}</span></div><div class="foot">${isNum(price.chg) ? `<span class="${cls(price.chg)}">${pct(price.chg, 2)}</span> · ` : ""}${esc(price.last_date || "")}</div></div>
      <div class="card stat"><div class="label">1개월 / 3개월</div><div class="value sm num"><span class="${cls(price.r1m)}">${pct(price.r1m)}</span> <span class="muted">/</span> <span class="${cls(price.r3m)}">${pct(price.r3m)}</span></div><div class="foot">모멘텀 ${verdictBadge(price.momentum || "확인 필요")}</div></div>
      <div class="card stat"><div class="label">52주 위치</div><div class="value num">${isNum(price.pos52) ? Math.round(price.pos52 * 100) + "%" : "–"}</div><div class="foot num">${isNum(price.lo52) ? `${won(price.lo52)} ~ ${won(price.hi52)}` : "최저 0% ~ 최고 100%"}</div></div>
      <div class="card stat"><div class="label">시가총액</div><div class="value num">${cap(f.market_cap_eok ?? price.marcap)}</div><div class="foot">${isNum(price.amount) ? `거래대금 ${bigWon(price.amount)}` : isNum(price.vol20) ? `20일 평균 거래량 ${won(price.vol20)}` : "&nbsp;"}</div></div>
    </div>
    ${CAN_SEE() ? consensusLine(f, price) : ""}
    <div class="grid g-main section">
      <div class="card">
        <div class="card-head"><h2>주가 추이${!c.history?.length && c.history_w?.length ? ` <span class="muted" style="font-size:12px;font-weight:600">주간</span>` : ""}</h2><div class="range-tabs">${["1M", "3M", "6M", "1Y"].map((r) => `<button data-range="${r}" class="${r === chartRange ? "on" : ""}">${r}</button>`).join("")}</div></div>
        ${priceChart(sliceHist(c, chartRange))}
      </div>
      ${!CAN_SEE() ? secretBox("종합 점수", 260) : `<div class="card">
        <div class="card-head"><h2>종합 점수</h2>${verdictBadge(sc.grade === "매우 긍정" ? "높은 관심" : sc.grade === "긍정" ? "관심" : sc.grade === "위험" ? "약세" : sc.grade === "자료 부족" ? "확인 필요" : sc.grade)}</div>
        <div class="score-ring"><div class="score-big num">${sc.total ?? "–"}</div><div class="sub" style="font-size:13px">100점 만점 · 5개 항목 × 20점${sc.partial ? "<br><span class='muted'>자료 있는 항목만 환산</span>" : ""}<br>가장 약한 항목: <b>${esc(sc.weakest)}</b></div></div>
        <div class="score-items">${sc.items.map(([k, v, why]) => `<div class="score-item" title="${esc(why || "자료 없음")}"><span class="sub">${k}</span><div class="track"><div class="fill" style="width:${isNum(v) ? v * 5 : 0}%"></div></div><b class="num">${v ?? "–"}</b>${why ? `<span class="why">${esc(why)}</span>` : ""}</div>`).join("")}</div>
      </div>`}
    </div>
    ${!CAN_SEE() ? `<div class="section">${secretBox("핵심 재무 지표", 200)}</div>` : `<div class="card section">
      <div class="card-head"><h2>핵심 재무 지표</h2><span class="muted" style="font-size:12.5px">${esc(c.source || "")} ${c.as_of ? "· " + esc(c.as_of) : ""}</span></div>
      <div class="metrics">
        ${metric("PER", times(f.per), tagPER(f.per), tagPER(f.per) === "긍정" ? "이익 대비 주가 부담 낮음" : tagPER(f.per) === "중립" ? "보통 수준" : tagPER(f.per) ? "이익 대비 주가 부담" : "", "주가 ÷ 주당순이익. 15배 이하 긍정, 25배 초과 부담. 업종마다 기준이 다릅니다.")}
        ${metric("PBR", times(f.pbr), tagPBR(f.pbr), tagPBR(f.pbr) === "긍정" ? "자산가치 대비 저평가" : tagPBR(f.pbr) === "중립" ? "적정 구간" : tagPBR(f.pbr) ? "자산가치 대비 고평가" : "", "주가 ÷ 주당순자산. 1.5배 이하 긍정. 수익성이 낮으면 저PBR이 오래 갈 수 있습니다.")}
        ${metric("ROE", pct(f.roe, 1, false), tagROE(f.roe), tagROE(f.roe) === "긍정" ? "자본 효율 우수" : tagROE(f.roe) === "중립" ? "보통 수준" : tagROE(f.roe) ? "수익성 개선 필요" : "", "순이익 ÷ 자기자본. 15% 이상 우수, 8% 미만 낮음.")}
        ${metric("영업이익률", pct(f.op_margin, 1, false), tagOPM(f.op_margin), "", "영업이익 ÷ 매출액 (최근 분기).")}
        ${metric("부채비율", pct(f.debt_ratio, 0, false), tagDebt(f.debt_ratio), tagDebt(f.debt_ratio) === "긍정" ? "재무 안정적" : tagDebt(f.debt_ratio) === "중립" ? "지속 점검" : tagDebt(f.debt_ratio) ? "부채 부담 높음" : "", "부채 ÷ 자본. 50% 이하 안정, 100% 초과 점검. 금융·조선 등은 업종 특성상 높을 수 있습니다.")}
      </div>
      <div class="strategy">${strategy}</div>
    </div>`}
    ${anaStatusCard(c, price)}
    <div class="grid g2 section">
      <div class="card">
        <div class="card-head"><h2>분기 실적</h2><span class="muted" style="font-size:12.5px">단위 ${esc(c.unit || "억원")}</span></div>
        ${q.length ? `<div class="table-wrap"><table><thead><tr><th>분기</th><th class="r">매출액</th><th class="r">영업이익</th><th class="r">순이익</th><th class="r">영업이익률</th></tr></thead><tbody>
          ${q.map((r) => `<tr><td>${esc(r.period)}</td><td class="r num">${eokFmt(r.revenue)}</td><td class="r num ${isNum(r.op_income) && r.op_income < 0 ? "down" : ""}">${eokFmt(r.op_income)}</td><td class="r num ${isNum(r.net_income) && r.net_income < 0 ? "down" : ""}">${eokFmt(r.net_income)}</td><td class="r num">${pct(r.op_margin, 1, false)}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty">분기 실적은 첫 자동 갱신 후 표시됩니다.</div>`}
      </div>
      ${flowCard(c)}
    </div>
    <div class="grid g-main section">
      <div class="card">
        <div class="card-head"><h2>최근 뉴스</h2><a class="more" href="https://search.naver.com/search.naver?where=news&query=${encodeURIComponent(c.name || "")}" target="_blank" rel="noopener">네이버 뉴스 ↗</a></div>
        ${anaNote(c, "news")}
        ${(c.news || []).length ? newsItems(c.news) : `<div class="news-list"></div>`}
      </div>
      ${disclosureCard(c)}
    </div>
    ${notes ? `<div class="card section notes">
      <div class="card-head"><h2>내 분석 메모</h2><span class="muted" style="font-size:12.5px">${esc(notes.as_of || "")} 작성 · config.json</span></div>
      ${(notes.issues || []).map((i) => `<div class="issue"><div style="display:flex;gap:8px;align-items:center"><b>${esc(i.title)}</b>${impactBadge(i.impact)}</div><p>${esc(i.detail)}</p></div>`).join("")}
      ${(notes.conditions || []).map((i) => `<div class="issue"><div style="display:flex;gap:8px;align-items:center"><b>${esc(i.label)}</b><span class="badge">${esc(i.tag)}</span></div><p>${esc(i.detail)}</p></div>`).join("")}
      ${notes.verdict ? `<div class="strategy"><b>종합 판단 · ${esc(notes.verdict)}</b><br>${esc(notes.comment || "")}</div>` : ""}
    </div>` : ""}
    <div class="btn-row">${stockLinks(code)}</div>`;
  }

  // ------------------------------------------------------------ 뉴스
  // newsTab: 종합(기본) · 테마별  /  테마별 탭은 기존 theme_news.json(자동 수집+핵심 뉴스) 그대로
  let newsTab = "main";
  let newsCat = "전체", newsToneMain = "전체", newsLimitMain = 12;
  let newsFilter = "전체", newsTone = "전체", newsSub = "auto", newsLimit = 20;
  const toneOf = (imp) => (imp === "긍정" ? "긍정" : imp === "주의" || imp === "부정" ? "악재" : "보통");
  const toneCount = (items) => { const c = { 긍정: 0, 보통: 0, 악재: 0 }; items.forEach((n) => c[toneOf(n.impact)]++); return c; };
  const moodOf = (cnt) => (cnt.긍정 > cnt.악재 ? ["긍정 우세", "up"] : cnt.악재 > cnt.긍정 ? ["악재 우세", "down"] : ["팽팽", ""]);
  const mnewsWhen = (n) => {
    const iso = n.datetime || n.date || "";
    const day = iso.slice(0, 10), t = n.time || iso.slice(11, 16);
    if (!day) return "";
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const yday = new Date(Date.parse(today + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
    if (day === today) return `오늘 ${t}`.trim();
    if (day === yday) return `어제 ${t}`.trim();
    return `${+day.slice(5, 7)}월 ${+day.slice(8, 10)}일 ${t}`.trim();
  };
  const mnewsStamp = (iso) => { if (!iso) return ""; const d = iso.slice(0, 10), t = iso.slice(11, 16); return `${+d.slice(5, 7)}.${+d.slice(8, 10)} ${t}`; };
  const mnCatTag = (cat) => (cat ? `<span class="mn-cat" data-cat="${esc(cat)}">${esc(cat)}</span>` : "");
  const dayLabel = (d) => { const n = daysSince(d); return n === 0 ? "오늘" : n === 1 ? "어제" : d ? `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일` : "날짜 없음"; };
  function newsCards(items, opts = {}) {
    if (!items.length) return `<div class="empty">조건에 맞는 뉴스가 없어요.</div>`;
    let last = null;
    return `<div class="nlist">${items.map((n) => {
      const head = opts.group && n.date !== last ? `<div class="nday">${dayLabel(n.date)}</div>` : "";
      last = n.date;
      const tag = [n.stock, n.theme].filter(Boolean).map(esc).join(" · ");
      if (posLocked(n.impact)) return `${head}<div class="ncard t-${toneOf(n.impact)} locked"><div class="ntop">${sentBadge(n.impact)}${n.theme ? `<span class="ntag">${esc(n.theme)}</span>` : ""}<span class="ntime num">${opts.group ? esc(n.time || "") : esc(n.date || "")}</span></div>${posLockHTML(n.impact)}</div>`;
      return `${head}<a class="ncard t-${toneOf(n.impact)}" ${n.url ? `href="${esc(n.url)}" target="_blank" rel="noopener"` : ""}>
        <div class="ntop">${sentBadge(n.impact)}${tag ? `<span class="ntag">${tag}</span>` : ""}<span class="ntime num">${opts.group ? esc(n.time || "") : esc(n.date || "")}</span></div>
        <div class="ntitle">${esc(n.title)}</div>
        ${n.summary ? `<div class="nsum">${esc(n.summary)}</div>` : ""}
        ${n.checkpoint ? `<div class="ncp"><b>체크포인트</b> ${esc(n.checkpoint)}</div>` : ""}
        <div class="nsrc">${esc(n.source || "")}</div></a>`;
    }).join("")}</div>`;
  }
  function mnHero(n) {
    const cat = mnCatTag(n.category);
    if (posLocked(n.impact)) return `<div class="mn-hero t-${toneOf(n.impact)} locked">
      <div class="mn-hero-top">${cat}<span class="mn-when num">${esc(mnewsWhen(n))}</span></div>
      <div class="mn-hero-ttl">${posLockHTML(n.impact)}</div>
      <div class="mn-hero-meta">${sentBadge(n.impact)}<span>${esc(n.source || "")}</span></div></div>`;
    return `<a class="mn-hero t-${toneOf(n.impact)}" href="${esc(n.url)}" target="_blank" rel="noopener">
      <div class="mn-hero-top">${cat}<span class="mn-when num">${esc(mnewsWhen(n))}</span></div>
      <div class="mn-hero-ttl">${esc(n.title)}</div>
      ${n.summary ? `<div class="mn-hero-sum">${esc(n.summary)}</div>` : ""}
      <div class="mn-hero-meta">${sentBadge(n.impact)}<span>${esc(n.source || "")}</span><span class="mn-go">원문 보기 ↗</span></div></a>`;
  }
  function mnMini(n) {
    if (posLocked(n.impact)) return `<div class="mn-mini t-${toneOf(n.impact)} locked">
      <div class="mn-mini-top">${mnCatTag(n.category)}<span class="mn-when num">${esc(mnewsWhen(n))}</span></div>
      <div class="mn-mini-ttl">${posLockHTML(n.impact)}</div>
      <div class="mn-mini-meta">${sentBadge(n.impact)}<span>${esc(n.source || "")}</span></div></div>`;
    return `<a class="mn-mini t-${toneOf(n.impact)}" href="${esc(n.url)}" target="_blank" rel="noopener">
      <div class="mn-mini-top">${mnCatTag(n.category)}<span class="mn-when num">${esc(mnewsWhen(n))}</span></div>
      <div class="mn-mini-ttl">${esc(n.title)}</div>
      <div class="mn-mini-meta">${sentBadge(n.impact)}<span>${esc(n.source || "")}</span></div></a>`;
  }
  function mnItem(n) {
    const top = `<div class="mn-item-top">${mnCatTag(n.category)}<span>${esc(n.source || "")}</span><span class="num">${esc(mnewsWhen(n))}</span></div>`;
    if (posLocked(n.impact)) return `<div class="mn-item t-${toneOf(n.impact)} locked"><div class="mn-item-main">${top}${posLockHTML(n.impact)}</div><div class="mn-item-side">${sentBadge(n.impact)}</div></div>`;
    return `<a class="mn-item t-${toneOf(n.impact)}" href="${esc(n.url)}" target="_blank" rel="noopener">
      <div class="mn-item-main">${top}<div class="mn-item-ttl">${esc(n.title)}</div>${n.summary ? `<div class="mn-item-sum">${esc(n.summary)}</div>` : ""}</div>
      <div class="mn-item-side">${sentBadge(n.impact)}</div></a>`;
  }
  function newsMainPane() {
    const MN = MNEWS;
    const items = ((MN && MN.items) || []).filter((n) => n && n.title && n.url);
    if (!items.length) return `<div class="card"><div class="empty">뉴스 종합 데이터를 아직 받지 못했어요.<br>다음 자동 수집(평일 장중 15분마다 · 08:20 · 15:47) 뒤에 표시돼요.</div></div>`;
    const cats = MN.categories && MN.categories.length ? MN.categories : ["국내시황", "글로벌·미국", "경제·금리", "주요속보"];
    if (newsCat !== "전체" && !cats.includes(newsCat)) newsCat = "전체";
    const inCat = items.filter((n) => newsCat === "전체" || n.category === newsCat)
      .sort((a, b) => (b.datetime || "").localeCompare(a.datetime || ""));
    const cnt = toneCount(inCat);
    const tot = cnt.긍정 + cnt.보통 + cnt.악재;
    const [mood, moodCls] = moodOf(cnt);
    const matchTone = (n) => newsToneMain === "전체" || toneOf(n.impact) === newsToneMain;
    let hero = null, side = [], rest = [], shownCount = 0, listLabel = "최신순";
    if (newsCat === "전체") {
      // 종합은 카테고리 골고루: 히어로=국내시황 최신, 사이드=나머지 카테고리 최신 1건씩, 목록=카테고리 번갈아
      const groups = cats.map((c) => inCat.filter((n) => n.category === c && matchTone(n)));
      shownCount = groups.reduce((a, g) => a + g.length, 0);
      const hi = groups.findIndex((g) => g.length);
      if (hi >= 0) {
        hero = groups[hi][0];
        side = groups.map((g, i) => (i === hi ? null : g[0])).filter(Boolean).slice(0, 3);
        const qs = groups.map((g) => g.slice(1));
        while (qs.some((q) => q.length)) for (const q of qs) if (q.length) rest.push(q.shift());
        listLabel = "카테고리 골고루 · 최신순";
      }
    } else {
      const fl = inCat.filter(matchTone);
      shownCount = fl.length;
      hero = fl[0] || null; side = fl.slice(1, 4); rest = fl.slice(4);
    }
    return `<div class="hscroll chips mn-chips">${["전체", ...cats].map((c) => `<button class="chip ${c === newsCat ? "on" : ""}" data-ncat="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <div class="card nmood mn-mood">
        <div class="nmood-top"><div><div class="label">${newsCat === "전체" ? "전체" : esc(newsCat)} 뉴스 분위기</div><b class="${moodCls}">${mood}</b></div><span class="muted num" style="font-size:12.5px">${tot}건 · ${esc(mnewsStamp(MN.updated_at || MN.as_of))} 수집</span></div>
        ${tot ? `<div class="sent-bar" style="height:12px;border-radius:6px"><i class="p" style="flex:${cnt.긍정}"></i><i class="m" style="flex:${cnt.보통}"></i><i class="n" style="flex:${cnt.악재}"></i></div>` : ""}
        <div class="tone-btns">${[["전체", tot, ""], ["긍정", cnt.긍정, "up"], ["보통", cnt.보통, ""], ["악재", cnt.악재, "down"]].map(([k, v, c]) => `<button class="tone ${newsToneMain === k ? "on" : ""}" data-mtone="${k}"><span>${k}</span><b class="num ${c}">${v}</b></button>`).join("")}</div>
      </div>
      ${hero ? `<div class="mn-hero-grid">${mnHero(hero)}${side.length ? `<div class="mn-side">${side.map(mnMini).join("")}</div>` : ""}</div>
        ${rest.length ? `<div class="card mn-listcard"><div class="card-head"><h2>최신 뉴스</h2><span class="muted" style="font-size:12.5px">${listLabel} · ${shownCount}건</span></div>
          <div class="mn-list">${rest.slice(0, newsLimitMain).map(mnItem).join("")}</div>
          ${rest.length > newsLimitMain ? `<button class="btn" style="width:100%;margin-top:12px" id="mnews-more">더 보기 (${newsLimitMain}/${rest.length})</button>` : ""}</div>` : ""}` : `<div class="card"><div class="empty">조건에 맞는 뉴스가 없어요.</div></div>`}
      <p class="muted mn-note">※ 제목 키워드 기반 자동 분류이며 참고용입니다. 기사 전문은 원문 링크에서 확인하세요.</p>`;
  }
  function newsThemePane() {
    const themes = CFG.themes.map((t) => t.name);
    const inTheme = (n) => newsFilter === "전체" || n.theme === newsFilter;
    const curatedAll = (NEWS?.curated || []).filter(inTheme).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const seen = new Set();
    const autoAll = Object.entries(NEWS?.auto || {}).flatMap(([t, l]) => l.map((n) => ({ ...n, theme: t })))
      .filter(inTheme).filter((n) => (seen.has(n.title) ? false : seen.add(n.title)))
      .sort((a, b) => `${b.date}${b.time || ""}`.localeCompare(`${a.date}${a.time || ""}`));
    const both = [...autoAll, ...curatedAll];
    const cnt = toneCount(both);
    const byTone = (l) => (newsTone === "전체" ? l : l.filter((n) => toneOf(n.impact) === newsTone));
    const auto = byTone(autoAll), curated = byTone(curatedAll);
    const tot = cnt.긍정 + cnt.보통 + cnt.악재;
    const [mood, moodCls] = moodOf(cnt);
    return `<div class="hscroll chips">${["전체", ...themes].map((t) => `<button class="chip ${t === newsFilter ? "on" : ""}" data-nf="${esc(t)}">${esc(t)}</button>`).join("")}</div>
      <div class="card nmood">
        <div class="nmood-top"><div><div class="label">${newsFilter === "전체" ? "전체" : esc(newsFilter)} 뉴스 분위기</div><b class="${moodCls}">${mood}</b></div><span class="muted num" style="font-size:12.5px">${tot}건 · ${esc(NEWS?.auto_as_of || "")} 수집</span></div>
        ${tot ? `<div class="sent-bar" style="height:12px;border-radius:6px"><i class="p" style="flex:${cnt.긍정}"></i><i class="m" style="flex:${cnt.보통}"></i><i class="n" style="flex:${cnt.악재}"></i></div>` : ""}
        <div class="tone-btns">${[["전체", tot, ""], ["긍정", cnt.긍정, "up"], ["보통", cnt.보통, ""], ["악재", cnt.악재, "down"]].map(([k, v, c]) => `<button class="tone ${newsTone === k ? "on" : ""}" data-nt="${k}"><span>${k}</span><b class="num ${c}">${v}</b></button>`).join("")}</div>
      </div>
      <div class="seg mn-subseg"><button class="${newsSub === "auto" ? "on" : ""}" data-nsub="auto">자동 수집 <b class="num">${auto.length}</b></button><button class="${newsSub === "cur" ? "on" : ""}" data-nsub="cur">핵심 뉴스 <b class="num">${curated.length}</b></button></div>
      <div class="ncols show-${newsSub}">
        <div class="card ncol-auto"><div class="card-head"><h2>자동 수집 뉴스</h2><span class="muted" style="font-size:12.5px">최신순 · ${auto.length}건</span></div>
          ${autoAll.length ? newsCards(auto.slice(0, newsLimit), { group: true }) : `<div class="empty">다음 자동 수집 후 표시돼요.</div>`}
          ${auto.length > newsLimit ? `<button class="btn" style="width:100%;margin-top:12px" id="news-more">더 보기 (${newsLimit}/${auto.length})</button>` : ""}</div>
        <div class="card ncol-cur"><div class="card-head"><h2>핵심 뉴스</h2><span class="muted" style="font-size:12.5px">직접 정리 · ${esc(NEWS?.as_of || "")}</span></div>
          ${newsCards(curated)}</div>
      </div>`;
  }
  function pageNews() {
    const lede = newsTab === "main"
      ? "국내 시황 · 글로벌·미국 · 경제·금리 · 주요속보 헤드라인을 장중 15분마다·장 전후로 모아 자동 분류해요 (참고용)."
      : "추천 테마 종목 뉴스를 하루 두 번 모아 긍정·보통·악재로 자동 분류해요 (참고용).";
    return `<div class="page-head"><div><h1>뉴스</h1><p class="lede">${lede}</p></div></div>
      <div class="mn-tabs" role="tablist">
        <button class="${newsTab === "main" ? "on" : ""}" data-ntab="main" role="tab" aria-selected="${newsTab === "main"}">종합</button>
        <button class="${newsTab === "theme" ? "on" : ""}" data-ntab="theme" role="tab" aria-selected="${newsTab === "theme"}">테마별</button>
      </div>
      ${newsTab === "main" ? newsMainPane() : newsThemePane()}`;
  }
  // ------------------------------------------------------------ 주도 테마·업종 (네이버 테마 전체)
  function groupLeaders(g, n = 3) {
    return (g.codes || []).map((c) => ({ code: c, name: nameOf(c), chg: ALL[c]?.chg, amount: ALL[c]?.amount }))
      .filter((x) => isNum(x.chg)).sort((a, b) => b.chg - a.chg).slice(0, n);
  }
  function groupLaggards(g, n = 3) {
    return (g.codes || []).map((c) => ({ code: c, name: nameOf(c), chg: ALL[c]?.chg }))
      .filter((x) => isNum(x.chg)).sort((a, b) => a.chg - b.chg).slice(0, n);
  }
  function groupList(kind, limit, compact) {
    const gs = (GROUPS?.[kind === "theme" ? "themes" : "industries"] || []).filter((g) => (g.total || 0) >= 3)
      .slice().sort((a, b) => b.chg - a.chg).slice(0, limit);
    if (!gs.length) return `<div class="empty">다음 자동 갱신(평일 16:20) 후 표시됩니다.</div>`;
    return `<div class="glist">${gs.map((g, i) => {
      const lead = groupLeaders(g, compact ? 2 : 3);
      const breadth = g.rise + g.fall ? g.rise / (g.rise + g.fall) : 0;
      return `<a class="grow" href="#/market/g/${kind}/${g.no}">
        <span class="rk num">${i + 1}</span>
        <span class="gname">${esc(g.name)}<span class="glead">${lead.map((l) => `${esc(l.name)} <b class="${cls(l.chg)}">${pct(l.chg, 1)}</b>`).join(" · ")}</span></span>
        <span class="gbreadth" title="상승 ${g.rise} · 하락 ${g.fall}"><i style="width:${breadth * 100}%"></i></span>
        <b class="num ${cls(g.chg)}">${pct(g.chg, 2)}</b></a>`;
    }).join("")}</div>`;
  }
  function leadersCard() {
    if (!GROUPS) return "";
    return `<div class="grid g2 section">
      <div class="card"><div class="card-head"><div><h2>오늘의 주도 테마</h2><div class="muted" style="font-size:12.5px">네이버 테마 ${GROUPS.themes.length}개 중 · 평균 등락률 순</div></div><a class="more" href="#/market/groups/theme">전체 →</a></div>${groupList("theme", 6, true)}</div>
      <div class="card"><div class="card-head"><div><h2>오늘의 주도 업종</h2><div class="muted" style="font-size:12.5px">업종 ${GROUPS.industries.length}개 중</div></div><a class="more" href="#/market/groups/industry">전체 →</a></div>${groupList("industry", 6, true)}</div>
    </div>`;
  }
  function findGroup(kind, no) {
    return (GROUPS?.[kind === "theme" ? "themes" : "industries"] || []).find((g) => String(g.no) === String(no));
  }

  // ------------------------------------------------------------ 섹터 검색기 · 섹터 뉴스 (긍정·보통·악재)
  let GNEWS = null; // data/group_news.json (섹터 화면에서만 불러옴)
  const SENT = { 긍정: ["긍정", "pos"], 중립: ["보통", ""], 주의: ["악재", "neg"], 부정: ["악재", "neg"] };
  const sentBadge = (t) => { const [l, k] = SENT[t] || SENT.중립; return `<span class="badge ${k}">${l}</span>`; };
  const gkey = (kind, no) => `${kind === "industry" ? "i" : "t"}${no}`;
  const gnewsOf = (kind, no) => { const v = GNEWS?.g?.[gkey(kind, no)]; return v ? { p: v[0], m: v[1], n: v[2], items: v[3] || [] } : null; };
  function sentBar(s, big) {
    if (!s) return `<span class="muted" style="font-size:12px">뉴스 수집 전</span>`;
    const tot = s.p + s.m + s.n;
    if (!tot) return `<span class="muted" style="font-size:12px">최근 7일 뉴스 없음</span>`;
    return `<div class="sent ${big ? "big" : ""}" title="긍정 ${s.p} · 보통 ${s.m} · 악재 ${s.n}">
      <div class="sent-bar"><i class="p" style="flex:${s.p}"></i><i class="m" style="flex:${s.m}"></i><i class="n" style="flex:${s.n}"></i></div>
      <div class="sent-num num"><span class="up">${s.p}</span><span class="muted">${s.m}</span><span class="down">${s.n}</span></div></div>`;
  }
  // 테마·업종 묶음의 1주·1개월 평균과 종합 강도(오늘 40% · 1주 30% · 1개월 30% 백분위)
  let GSTAT = null;
  function allGroups() {
    if (GSTAT) return GSTAT;
    const avg = (codes, k) => { const v = codes.map((c) => ALL[c]?.[k]).filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const gs = [...(GROUPS?.themes || []).map((g) => ({ ...g, kind: "theme" })), ...(GROUPS?.industries || []).map((g) => ({ ...g, kind: "industry" }))]
      .filter((g) => (g.total || 0) >= 3)
      .map((g) => ({ ...g, r1w: avg(g.codes || [], "r1w"), r1m: avg(g.codes || [], "r1m") }));
    const prc = (k) => { const v = gs.map((g) => g[k]).filter(isNum).sort((a, b) => a - b); return (x) => (isNum(x) && v.length > 1 ? v.filter((y) => y < x).length / (v.length - 1) : 0.5); };
    const pc = prc("chg"), pw = prc("r1w"), pm = prc("r1m");
    gs.forEach((g) => (g.score = Math.round(100 * (0.4 * pc(g.chg) + 0.3 * pw(g.r1w) + 0.3 * pm(g.r1m)))));
    return (GSTAT = gs);
  }
  const secState = { q: "", kind: "전체", sort: "score", limit: 40 };
  const SECSORT = { score: "종합 강도", chg: "오늘", r1w: "1주", r1m: "1개월", pos: "긍정 뉴스", neg: "악재 뉴스" };
  const norm = (s) => String(s || "").replace(/\s/g, "").toLowerCase();
  // 줄임말 → 네이버 섹터 이름에 들어가는 말
  const SEC_ALIAS = { 원전: ["원자력"], 배터리: ["2차전지", "전지"], 이차전지: ["2차전지"], 인공지능: ["ai", "인공지능"], 방산: ["방위산업", "국방"],
    우주: ["우주"], 바이오: ["바이오", "제약", "의료"], 헬스케어: ["의료", "제약", "헬스케어"], 전력망: ["전력", "스마트그리드"], 데이터센터: ["데이터센터", "전력설비"],
    조선: ["조선", "해운"], 엔터: ["엔터"], 반도체: ["반도체", "hbm"], 로봇: ["로봇"], 금융: ["은행", "증권", "보험"], 화장품: ["화장품"], 자율주행: ["자율주행"] };
  const secMatch = (name, q) => { const n = norm(name); return n.includes(q) || (SEC_ALIAS[q] || []).some((a) => n.includes(a)); };
  function sectorRows() {
    let gs = allGroups();
    if (secState.kind === "테마") gs = gs.filter((g) => g.kind === "theme");
    if (secState.kind === "업종") gs = gs.filter((g) => g.kind === "industry");
    const q = norm(secState.q);
    let byStock = null;
    if (q) {
      const hit = LIST.find((r) => norm(r[0]) === q || r[1] === q) || (q.length >= 2 ? LIST.find((r) => norm(r[0]).startsWith(q)) : null);
      const named = gs.filter((g) => secMatch(g.name, q));
      if (hit) byStock = { name: hit[0], code: hit[1], groups: gs.filter((g) => (g.codes || []).includes(hit[1]) && !named.includes(g)) };
      gs = named;
    }
    const sv = (g) => { const s = gnewsOf(g.kind, g.no); const k = secState.sort;
      if (k === "pos") return s ? s.p - s.n * 0.5 : -1e9;
      if (k === "neg") return s ? s.n - s.p * 0.5 : -1e9;
      return isNum(g[k]) ? g[k] : -1e9; };
    const sorter = (a, b) => sv(b) - sv(a);
    return { rows: gs.slice().sort(sorter), byStock: byStock && { ...byStock, groups: byStock.groups.sort(sorter) } };
  }
  function sectorTable(rows, start = 0) {
    if (!rows.length) return `<div class="empty">찾는 섹터가 없어요. 다른 이름이나 종목명으로 검색해 보세요.</div>`;
    return `<div class="table-wrap"><table class="sec-table">
      <thead><tr><th>#</th><th>섹터</th><th class="r">강도</th><th class="r">오늘</th><th class="r">1주</th><th class="r">1개월</th><th>상승 비율</th><th>최근 뉴스 <span class="muted" style="font-weight:500">긍정·보통·악재</span></th></tr></thead>
      <tbody>${rows.map((g, i) => {
        const br = g.rise + g.fall ? g.rise / (g.rise + g.fall) : 0;
        return `<tr class="link" data-go="#/sectors/${g.kind}/${g.no}">
          <td class="muted num">${start + i + 1}</td>
          <td><span class="stock-name">${esc(g.name)}</span> <span class="badge">${g.kind === "theme" ? "테마" : "업종"}</span>
            <div class="muted" style="font-size:11.5px">${groupLeaders(g, 2).map((l) => `${esc(l.name)} <span class="${cls(l.chg)}">${pct(l.chg, 1)}</span>`).join(" · ")}</div></td>
          <td class="r num"><b>${g.score}</b></td>
          <td class="r num ${cls(g.chg)}">${pct(g.chg, 2)}</td>
          <td class="r num ${cls(g.r1w)}">${pct(g.r1w)}</td>
          <td class="r num ${cls(g.r1m)}">${pct(g.r1m)}</td>
          <td><span class="gbreadth" style="display:block;width:70px" title="상승 ${g.rise} · 하락 ${g.fall}"><i style="width:${br * 100}%"></i></span></td>
          <td>${sentBar(gnewsOf(g.kind, g.no))}</td></tr>`;
      }).join("")}</tbody></table></div>`;
  }
  function sectorResults() {
    const { rows, byStock } = sectorRows();
    return `${byStock && byStock.groups.length ? `<div class="card section"><div class="card-head"><h2>‘${esc(byStock.name)}’이(가) 속한 섹터</h2><a class="more" href="#/company/${byStock.code}">기업분석 →</a></div>${sectorTable(byStock.groups)}</div>` : ""}
      ${byStock && byStock.groups.length && !rows.length ? "" : `<div class="card section"><div class="card-head"><h2>${secState.q ? `‘${esc(secState.q)}’ 관련 섹터` : "전체 섹터 순위"}</h2><span class="muted" style="font-size:13px">${rows.length}개</span></div>
        ${sectorTable(rows.slice(0, secState.limit))}
        ${rows.length > secState.limit ? `<div style="text-align:center;margin-top:14px"><button class="btn" id="sec-more">40개 더 보기</button></div>` : ""}</div>`}`;
  }
  function pageSectors(parts) {
    if (parts[1] && parts[2]) return pageSectorDetail(parts[1], parts[2]);
    if (!GROUPS) return `<div class="empty">섹터 목록은 다음 자동 갱신(평일 16:20) 후 표시됩니다.</div>`;
    return `<div class="page-head"><div><h1>섹터 검색기</h1><p class="lede">네이버 테마 ${GROUPS.themes.length}개 · 업종 ${GROUPS.industries.length}개를 매일 새로 받아옵니다. 섹터 이름이나 종목명으로 찾고, 최근 7일 뉴스를 긍정·보통·악재로 나눠 보여줘요. · ${esc(GROUPS.as_of || "")} 기준${GNEWS ? ` · 뉴스 ${esc((GNEWS.updated_at || "").replace("T", " ").slice(0, 16))}` : ""}</p></div></div>
      <div class="search-box"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="sec-q" type="search" autocomplete="off" placeholder="예: 반도체, 원전, 2차전지, 또는 종목명 ‘한화오션’" value="${esc(secState.q)}"></div>
      <div class="chips" style="margin-top:12px">${["전체", "테마", "업종"].map((k) => `<button class="chip ${secState.kind === k ? "on" : ""}" data-sk="${k}">${k}</button>`).join("")}
        <span class="muted" style="align-self:center;margin:0 4px 0 10px;font-size:12.5px">정렬</span>${Object.entries(SECSORT).map(([k, l]) => `<button class="chip ${secState.sort === k ? "on" : ""}" data-ss="${k}">${l}</button>`).join("")}</div>
      <div id="sec-results">${sectorResults()}</div>
      <p class="muted" style="font-size:12px;margin-top:10px">강도 = 오늘 등락 40% + 1주 30% + 1개월 30%를 전체 섹터 중 순위(0~100)로 바꾼 값. 뉴스는 섹터 시가총액 상위 3종목의 기사 제목 키워드로 자동 분류한 참고용입니다.</p>`;
  }
  function wireSectors() {
    const inp = document.getElementById("sec-q");
    const box = document.getElementById("sec-results");
    const draw = () => { box.innerHTML = sectorResults(); document.getElementById("sec-more")?.addEventListener("click", () => { secState.limit += 40; draw(); }); };
    inp?.addEventListener("input", () => { secState.q = inp.value.trim(); secState.limit = 40; draw(); });
    document.querySelectorAll("[data-sk]").forEach((b) => b.addEventListener("click", () => { secState.kind = b.dataset.sk; secState.limit = 40; rerender(); }));
    document.querySelectorAll("[data-ss]").forEach((b) => b.addEventListener("click", () => { secState.sort = b.dataset.ss; secState.limit = 40; rerender(); }));
    if (box) draw();
  }
  function sentDonut(s) {
    const tot = s.p + s.m + s.n, r = 42, C = 2 * Math.PI * r;
    let off = 0;
    const seg = (v, col) => { const len = (v / tot) * C; const el = v ? `<circle r="${r}" cx="55" cy="55" fill="none" stroke="${col}" stroke-width="16" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 55 55)"/>` : ""; off += len; return el; };
    const tone = s.p > s.n ? ["긍정 우세", "up"] : s.n > s.p ? ["악재 우세", "down"] : ["팽팽", ""];
    return `<svg viewBox="0 0 110 110" width="128" height="128" role="img" aria-label="긍정 ${s.p} 보통 ${s.m} 악재 ${s.n}">
      <circle r="${r}" cx="55" cy="55" fill="none" stroke="var(--line)" stroke-width="16"/>
      ${seg(s.p, "var(--up)")}${seg(s.m, "var(--ink-3)")}${seg(s.n, "var(--down)")}
      <text x="55" y="52" text-anchor="middle" font-size="18" font-weight="800" fill="var(--ink)">${tot}</text>
      <text x="55" y="69" text-anchor="middle" font-size="10" fill="var(--ink-3)">건</text></svg>
      <div class="sent-tone ${tone[1]}">${tone[0]}</div>`;
  }
  function pageSectorDetail(kind, no) {
    const g = allGroups().find((x) => x.kind === kind && String(x.no) === String(no)) || (findGroup(kind, no) && { ...findGroup(kind, no), kind });
    if (!g) return `<div class="empty">섹터를 찾지 못했어요. <a href="#/sectors" style="color:var(--accent-ink)">섹터 검색기로</a></div>`;
    const s = gnewsOf(kind, no);
    const mem = (g.codes || []).map((c) => ({ code: c, name: nameOf(c), ...(ALL[c] || {}) })).sort((a, b) => (b.marcap || 0) - (a.marcap || 0));
    const tot = s ? s.p + s.m + s.n : 0;
    return `<div class="page-head"><div><a href="#/sectors" class="muted" style="font-size:13px">← 섹터 검색기</a>
      <h1>${esc(g.name)} <span class="badge">${kind === "theme" ? "테마" : "업종"}</span></h1>
      <p class="lede">${g.total}종목 · 오늘 <span class="${cls(g.chg)}">${pct(g.chg, 2)}</span> · 상승 ${g.rise} / 하락 ${g.fall}${isNum(g.score) ? ` · 강도 <b>${g.score}</b>` : ""}</p></div>
      ${SB ? (() => { const t = MYCACHE?.themes?.find((x) => x.kind === kind && String(x.no) === String(no)); const s = t && themeSince(t);
        return `<div style="text-align:right"><button class="btn ${t ? "" : "primary"}" id="tstar" data-kind="${kind}" data-no="${esc(no)}" data-name="${esc(g.name)}">${t ? "★ 관심 테마" : "☆ 관심 테마 추가"}</button>${s ? `<div class="num" style="font-size:12.5px;margin-top:6px">${esc(t.created_at.slice(0, 10))} 등록 후 <b class="${cls(s.ret)}">${pct(s.ret, 2)}</b></div>` : ""}</div>`; })() : ""}</div>
      <div class="grid g4 section">
        <div class="card stat"><div class="label">오늘</div><div class="value num ${cls(g.chg)}">${pct(g.chg, 2)}</div></div>
        <div class="card stat"><div class="label">1주 평균</div><div class="value num ${cls(g.r1w)}">${pct(g.r1w)}</div></div>
        <div class="card stat"><div class="label">1개월 평균</div><div class="value num ${cls(g.r1m)}">${pct(g.r1m)}</div></div>
        <div class="card stat"><div class="label">상승 종목</div><div class="value num">${g.rise}<span class="muted" style="font-size:15px"> / ${g.total}</span></div></div>
      </div>
      <div class="grid g-main section">
        <div class="card"><div class="card-head"><h2>최신 뉴스</h2><span class="muted" style="font-size:12.5px">최근 7일 · 시총 상위 종목 기사</span></div>
          ${s && s.items.length ? `<div class="news-list">${s.items.map(([d, t, title, src, url, imp, st]) => posLocked(imp) ? `<div class="news-item locked"><div style="display:flex;gap:8px;align-items:center">${sentBadge(imp)}${posLockHTML(imp)}</div><div class="meta num">${esc(d || "")} ${esc(t || "")}</div></div>` : `<div class="news-item">
            <div style="display:flex;gap:8px;align-items:flex-start">${sentBadge(imp)}<a class="t" style="font-weight:600" href="${esc(url || "#")}" target="_blank" rel="noopener">${esc(title)}</a></div>
            <div class="meta num">${esc(st)} · ${esc(src)} · ${esc(d || "")} ${esc(t || "")}</div></div>`).join("")}</div>`
            : `<div class="empty">${GNEWS ? "최근 7일 동안 모인 뉴스가 없어요." : "섹터 뉴스는 다음 자동 갱신 후 표시됩니다."}</div>`}
        </div>
        <div class="card"><div class="card-head"><h2>뉴스 분위기</h2></div>
          ${tot ? `<div class="sent-wrap">${sentDonut(s)}<div class="sent-legend">
            <div><i class="p"></i>긍정<b class="num up">${s.p}</b></div><div><i class="m"></i>보통<b class="num">${s.m}</b></div><div><i class="n"></i>악재<b class="num down">${s.n}</b></div></div></div>
            ${sentBar(s, true)}` : `<div class="empty">집계할 뉴스가 없어요.</div>`}
          <p class="muted" style="font-size:12px;margin-top:10px">기사 제목 키워드(수주·최대 실적·목표가 상향 ↔ 적자·유상증자·목표가 하향 등)로 자동 분류한 참고용이에요.</p>
        </div>
      </div>
      <div class="card section"><div class="card-head"><h2>소속 종목</h2><a class="more" href="#/market/g/${kind}/${no}">정렬 가능한 표 →</a></div>
        <div class="table-wrap"><table><thead><tr><th>종목</th><th class="r">현재가</th><th class="r">오늘</th><th class="r">1주</th><th class="r">1개월</th><th>52주 위치</th><th class="r">시총</th></tr></thead>
        <tbody>${mem.slice(0, 30).map((r) => { const gt = goldTrace(r.code), bt = boraTrace(r.code); return `<tr class="link" data-go="#/company/${r.code}"><td><span class="stock-name">${esc(r.name)}</span><span class="code">${r.code}</span>${(gt || bt) ? `<div class="stock-sub">${gt}${bt}</div>` : ""}</td>
          <td class="r num">${won(r.close)}</td><td class="r num ${cls(r.chg)}">${pct(r.chg, 2)}</td><td class="r num ${cls(r.r1w)}">${pct(r.r1w)}</td><td class="r num ${cls(r.r1m)}">${pct(r.r1m)}</td><td>${pos52(r.pos52)}</td><td class="r num">${cap(r.marcap)}</td></tr>`; }).join("")}</tbody></table></div></div>`;
  }
  // 섹터·테마 화면 맨 위: 매일 바뀌는 자동 섹터 순위
  function autoSectorCard() {
    if (!GROUPS) return "";
    const top = allGroups().filter((g) => g.kind === "theme" && g.total >= 5).sort((a, b) => b.score - a.score).slice(0, 8);
    return `<div class="card section"><div class="card-head"><div><h2>오늘의 자동 섹터 TOP 8</h2><div class="muted" style="font-size:12.5px">네이버 테마 ${GROUPS.themes.length}개에서 매일 새로 뽑아요 · ${esc(GROUPS.as_of || "")} 기준</div></div><a class="more" href="#/sectors">섹터 검색기 →</a></div>
      <div class="auto-sec">${top.map((g, i) => `<a class="asec" href="#/sectors/theme/${g.no}">
        <span class="rk num">${i + 1}</span><b>${esc(g.name)}</b>
        <span class="num"><span class="${cls(g.chg)}">${pct(g.chg, 1)}</span> · 1주 <span class="${cls(g.r1w)}">${pct(g.r1w)}</span></span>
        ${sentBar(gnewsOf("theme", g.no))}</a>`).join("")}</div></div>`;
  }
  // 섹터·테마 화면 맨 아래: 테마 순위 종합 (오늘·1주·1개월 순위를 한 표로)
  let rankLimit = 30;
  function themeRankAll() {
    if (!GROUPS) return "";
    const gs = allGroups().filter((g) => g.kind === "theme" && g.total >= 5);
    const rk = (k) => { const o = gs.filter((g) => isNum(g[k])).slice().sort((a, b) => b[k] - a[k]); const m = new Map(o.map((g, i) => [g, i + 1])); return (g) => m.get(g); };
    const rc = rk("chg"), rw = rk("r1w"), rm = rk("r1m");
    const N = gs.length, top = (r) => r && r <= N * 0.2, bot = (r) => r && r > N * 0.6;
    const rows = gs.slice().sort((a, b) => b.score - a.score);
    const mine = new Set((MYCACHE?.themes || []).map((t) => `${t.kind}${t.no}`));
    const steady = rows.filter((g) => top(rc(g)) && top(rw(g)) && top(rm(g))).slice(0, 6);
    const rebound = rows.filter((g) => top(rc(g)) && bot(rm(g))).slice(0, 6);
    const fading = gs.filter((g) => bot(rc(g)) && bot(rw(g)) && top(rm(g))).slice(0, 6);
    const chipL = (l) => l.length ? l.map((g) => `<a class="chip" href="#/sectors/theme/${g.no}">${esc(g.name)} <b class="${cls(g.chg)}">${pct(g.chg, 1)}</b></a>`).join("") : `<span class="muted" style="font-size:12.5px">오늘은 없어요</span>`;
    const rankCell = (r, v, d = 1) => `<td class="r num"><span class="${cls(v)}">${pct(v, d)}</span><div class="muted" style="font-size:11px">${r ? r + "위" : "–"}</div></td>`;
    return `<div class="card section" id="rank-all"><div class="card-head"><div><h2>테마 순위 종합</h2><div class="muted" style="font-size:12.5px">네이버 테마 ${N}개(5종목 이상) · 오늘·1주·1개월 순위를 한 번에 · ${esc(GROUPS.as_of || "")} 기준</div></div><a class="more" href="#/sectors">섹터 검색기 →</a></div>
      <div class="rank-sum">
        <div><div class="mini-title">꾸준히 강한 테마 <span class="muted">오늘·1주·1개월 모두 상위 20%</span></div><div class="chips" style="margin:6px 0 0">${chipL(steady)}</div></div>
        <div><div class="mini-title">반등 시작 <span class="muted">1개월은 약했는데 오늘 상위 20%</span></div><div class="chips" style="margin:6px 0 0">${chipL(rebound)}</div></div>
        <div><div class="mini-title">힘 빠지는 테마 <span class="muted">1개월은 강했는데 오늘·1주 약세</span></div><div class="chips" style="margin:6px 0 0">${chipL(fading)}</div></div>
      </div>
      <div class="table-wrap" style="margin-top:14px"><table><thead><tr><th>종합</th><th>테마</th><th class="r">강도</th><th class="r">오늘</th><th class="r">1주</th><th class="r">1개월</th><th>상승 비율</th><th>최근 뉴스</th></tr></thead><tbody>
        ${rows.slice(0, rankLimit).map((g, i) => { const br = g.rise + g.fall ? g.rise / (g.rise + g.fall) : 0;
          return `<tr class="link" data-go="#/sectors/theme/${g.no}"><td class="num"><b>${i + 1}</b></td>
          <td><span class="stock-name">${mine.has(`theme${g.no}`) ? "★ " : ""}${esc(g.name)}</span><div class="muted" style="font-size:11.5px">${g.total}종목 · ${groupLeaders(g, 1).map((l) => `${esc(l.name)} <span class="${cls(l.chg)}">${pct(l.chg, 1)}</span>`).join("")}</div></td>
          <td class="r num"><b>${g.score}</b></td>${rankCell(rc(g), g.chg, 2)}${rankCell(rw(g), g.r1w)}${rankCell(rm(g), g.r1m)}
          <td><span class="gbreadth" style="display:block;width:64px"><i style="width:${br * 100}%"></i></span></td>
          <td>${sentBar(gnewsOf("theme", g.no))}</td></tr>`; }).join("")}
      </tbody></table></div>
      ${rows.length > rankLimit ? `<div style="text-align:center;margin-top:14px"><button class="btn" id="rank-more">30개 더 보기 (${rankLimit}/${rows.length})</button></div>` : ""}
      <p class="muted" style="font-size:12px;margin-top:10px">강도 = 오늘 40% + 1주 30% + 1개월 30%를 순위(0~100)로 환산. ★는 내 관심 테마.</p></div>`;
  }

  // 내 관심 테마(config) 블록용 뉴스 분위기 — theme_news.json 자동 수집분
  function themeSent(name) {
    const l = NEWS?.auto?.[name] || [];
    return l.length ? { p: l.filter((n) => n.impact === "긍정").length, m: l.filter((n) => n.impact === "중립").length, n: l.filter((n) => n.impact === "주의" || n.impact === "부정").length } : null;
  }

  // ------------------------------------------------------------ 수급·컨센서스·공시
  // v61 (2026-12-31): 기업분석 수집 상태 4가지 — 정상 자료 / 일부 실패 / 결과 0건 / 미수집
  //  - 상태는 companies/{code}.json 의 analysis.items.{flows|news|disclosures} (scripts/home_analysis.py 가 기록)
  //  - 기록이 없는 예전 자료는 자료 유무로만 판정한다 (자료 있으면 정상, 없으면 미수집).
  //  - 시세 시각(price.last_date)과 각 자료의 기준일(as_of)을 항상 따로 표시한다.
  const ANA_KEYS = ["flows", "news", "disclosures"];
  const ANA_LABEL = { flows: "수급", news: "뉴스", disclosures: "공시" };
  const ANA_ASLABEL = { flows: "수급 기준일", news: "최근 기사", disclosures: "최근 공시" };
  function anaTs(iso) { return iso ? String(iso).replace("T", " ").slice(0, 16) : ""; }
  function anaItem(c, key) {
    const st = c && c.analysis && c.analysis.items ? c.analysis.items[key] : null;
    const arr = Array.isArray(c && c[key]) ? c[key] : [];
    const days = arr.map((r) => (key === "flows" ? (Array.isArray(r) ? r[0] : null) : (r && r.date) || null)).filter(Boolean).sort();
    const fromData = days.length ? days[days.length - 1] : null;
    let status;
    if (st && ["ok", "zero", "fail"].includes(st.status)) status = st.status;
    else status = arr.length ? "ok" : "none";
    return {
      status, hasOld: arr.length > 0,
      fetchedAt: (st && st.fetched_at) || null,
      savedAt: (st && st.saved_at) || (status === "ok" && c && c.analysis ? c.analysis.updated_at || null : null),
      asOf: (st && st.as_of) || fromData,
      count: st && isNum(st.count) ? st.count : arr.length,
      error: (st && st.error) || "",
    };
  }
  function anaOverall(c) {
    const s = ANA_KEYS.map((k) => anaItem(c, k).status);
    if (s.every((x) => x === "none")) return { k: "none", t: "미수집" };
    if (s.some((x) => x === "fail")) return { k: "warn", t: "일부 실패" };
    if (s.every((x) => x === "zero")) return { k: "muted", t: "결과 0건" };
    if (s.every((x) => x === "ok")) return { k: "good", t: "정상 자료" };
    return { k: "muted", t: "일부 0건" };
  }
  function anaNote(c, key) {
    const a = anaItem(c, key), label = ANA_LABEL[key];
    const ts = anaTs(a.fetchedAt);
    let cls = "is-muted", strong = "미수집", meta = [], p = "";
    if (a.status === "ok") {
      cls = "is-good";
      strong = key === "flows" ? `${a.count}거래일` : `${a.count}건`;
      if (a.asOf) meta = [`${ANA_ASLABEL[key]} ${a.asOf}`];
    } else if (a.status === "fail") {
      cls = "is-warn"; strong = "수집 실패";
      if (ts) meta.push(`${ts} 조회`);
      if (a.hasOld) meta.push(`이전 자료 표시${a.savedAt ? ` · ${anaTs(a.savedAt)} 저장` : ""}`);
      if (a.asOf) meta.push(`${label} 기준일 ${a.asOf}`);
      if (!a.hasOld) p = "수집에 실패했고 표시할 이전 자료도 없어요. 다음 갱신에서 다시 시도합니다.";
    } else if (a.status === "zero") {
      cls = "is-muted"; strong = "이번 조회 0건";
      if (ts) meta.push(`${ts} 조회`);
      p = key === "flows" ? "조회된 수급 자료가 없어 순매수량은 미확인입니다."
        : key === "news" ? "종목과 관련된 기사를 찾지 못했습니다."
        : "이번에 확인된 공시가 없습니다.";
    } else {
      p = key === "flows" ? "홈 후보는 자동 수집됩니다. 계속 보려면 승인 계정에서 관심 종목에 추가하세요."
        : key === "news" ? "네이버 뉴스에서 관련 기사를 바로 확인할 수 있습니다."
        : "DART에서 공시 원문을 확인할 수 있습니다.";
    }
    return `<div class="detail-note ${cls}" data-detail="${key}"><div class="detail-meta"><strong>${esc(strong)}</strong>${meta.map((m) => `<span>${esc(m)}</span>`).join("")}</div>${p ? `<p>${esc(p)}</p>` : ""}</div>`;
  }
  function anaShort(a, key) {
    if (a.status === "ok") return key === "flows" ? `${a.count}거래일` : `${a.count}건`;
    if (a.status === "fail") return a.hasOld ? "이전 자료" : "수집 실패";
    if (a.status === "zero") return "이번 조회 0건";
    return "미수집";
  }
  function anaStatusCard(c, price) {
    const ov = anaOverall(c);
    const cells = ANA_KEYS.map((k) => {
      const a = anaItem(c, k);
      const d = a.status === "ok" || a.status === "fail" ? (a.asOf || "–") : (a.fetchedAt ? anaTs(a.fetchedAt) : "–");
      return `<div class="ana-cell k-${a.status}" data-ana="${k}"><span class="ana-k">${ANA_LABEL[k]}</span><b class="ana-v">${esc(anaShort(a, k))}</b><span class="ana-d num">${esc(d)}${a.status === "zero" || (a.status === "fail" && !a.hasOld) ? " 조회" : (a.asOf && (a.status === "ok" || a.status === "fail") ? ` ${k === "flows" ? "기준일" : (k === "news" ? "기사" : "공시")}` : "")}</span></div>`;
    }).join("");
    const qd = price && price.last_date ? `${price.last_date} 기준` : "기준일 없음";
    const updated = c.analysis && c.analysis.updated_at ? `자동 수집 ${anaTs(c.analysis.updated_at)} · 홈 후보` : "홈 후보 자동 수집";
    return `<section class="card section ana-status" id="company-analysis-status" data-state="${ov.k}">
      <div class="card-head"><h2>기업분석 수집 상태 <span class="ana-ov ${ov.k}">${esc(ov.t)}</span></h2><span class="muted num" style="font-size:12.5px">${esc(updated)}</span></div>
      <div class="ana-grid">
        <div class="ana-cell k-quote" data-ana="quote"><span class="ana-k">시세</span><b class="ana-v">${isNum(price && price.close) ? won(price.close) + "원" : "–"}</b><span class="ana-d num">${esc(qd)}</span></div>
        ${cells}
      </div>
      <p class="ana-foot">시세 시각과 각 자료의 기준일은 따로 표시합니다. 수급·뉴스·공시는 홈 후보(최대 3종목)가 바뀌면 자동으로 수집됩니다.</p>
    </section>`;
  }
  const shares = (v) => {
    if (!isNum(v)) return "–";
    const a = Math.abs(v), sgn = v > 0 ? "+" : v < 0 ? "−" : "";
    return a >= 1e4 ? `${sgn}${(a / 1e4).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}만주` : `${sgn}${Math.round(a).toLocaleString("ko-KR")}주`;
  };
  function flowCard(c) {
    const f = (c.flows || []).slice(-20);
    const head = `<div class="card-head"><h2>외국인·기관 수급</h2><span class="muted" style="font-size:12.5px">${f.length && isNum(f[f.length - 1][5]) ? `외국인 보유 ${pct(f[f.length - 1][5], 2, false)}` : ""}</span></div>`;
    const note = anaNote(c, "flows");
    if (!f.length) return `<div class="card">${head}${note}</div>`;
    const sum = (k, n) => f.slice(-n).reduce((a, r) => a + (r[k] || 0), 0);
    const max = Math.max(1, ...f.flatMap((r) => [Math.abs(r[1] || 0), Math.abs(r[2] || 0)]));
    const bar = (v) => `<span class="fbar ${v >= 0 ? "buy" : "sell"}" style="width:${Math.abs(v || 0) / max * 50}%;${v >= 0 ? "left:50%" : `right:50%`}"></span>`;
    const streak = (k) => { let n = 0; const s = Math.sign(f[f.length - 1][k] || 0); for (let i = f.length - 1; i >= 0 && Math.sign(f[i][k] || 0) === s && s; i--) n++; return s ? `${n}일 연속 ${s > 0 ? "순매수" : "순매도"}` : ""; };
    return `<div class="card">${head}${note}
      <div class="grid g2" style="gap:10px;margin-bottom:12px">
        <div class="flow-sum"><span class="sub">외국인</span><b class="num ${cls(sum(1, 5))}">5일 ${shares(sum(1, 5))}</b><span class="num ${cls(sum(1, 20))}">20일 ${shares(sum(1, 20))}</span><span class="muted">${streak(1)}</span></div>
        <div class="flow-sum"><span class="sub">기관</span><b class="num ${cls(sum(2, 5))}">5일 ${shares(sum(2, 5))}</b><span class="num ${cls(sum(2, 20))}">20일 ${shares(sum(2, 20))}</span><span class="muted">${streak(2)}</span></div>
      </div>
      <div class="flow-table"><div class="fh"><span>날짜</span><span>외국인</span><span>기관</span></div>
        ${f.slice(-10).reverse().map((r) => `<div class="fr"><span class="num muted">${r[0].slice(5)}</span>
          <span class="fcell" title="${shares(r[1])}">${bar(r[1])}<em class="num ${cls(r[1])}">${shares(r[1])}</em></span>
          <span class="fcell" title="${shares(r[2])}">${bar(r[2])}<em class="num ${cls(r[2])}">${shares(r[2])}</em></span></div>`).join("")}
      </div></div>`;
  }
  // 목표주가·투자의견(증권사 컨센서스) — 종목 상세 카드와 검색 결과 한 줄이 같은 데이터·규칙을 쓴다
  function consensusData(f, close) {
    if (!f) return null;
    const d = {};
    if (isNum(f.target) && f.target > 0) { d.target = f.target; d.up = isNum(close) ? f.target / close - 1 : null; }
    if (isNum(f.recomm)) { d.recomm = f.recomm; d.grade = f.recomm >= 4.5 ? "강력매수" : f.recomm >= 3.5 ? "매수" : f.recomm >= 2.5 ? "중립" : "매도"; }
    if (isNum(f.cns_per)) d.cnsPer = f.cns_per;
    return (d.target || d.grade || d.cnsPer) ? d : null;
  }
  function consensusLine(f, price) {
    const d = consensusData(f, price?.close);
    if (!d) return "";
    const cells = [];
    if (isNum(d.target)) cells.push(`<div class="cons-cell"><span class="cons-lab">목표주가</span><div class="cons-val"><b class="num">${won(d.target)}원</b>${d.up !== null ? `<em class="${cls(d.up)}">현재가 대비 ${pct(d.up)}</em>` : ""}</div></div>`);
    if (d.grade) cells.push(`<div class="cons-cell"><span class="cons-lab">투자의견</span><div class="cons-val"><b>${d.grade}</b><em class="num cons-score">${d.recomm.toFixed(2)}/5</em></div></div>`);
    if (isNum(d.cnsPer)) cells.push(`<div class="cons-cell"><span class="cons-lab">추정 PER</span><div class="cons-val"><b class="num">${times(d.cnsPer)}</b></div></div>`);
    return `<div class="consensus"><div class="cons-head"><b>목표주가 · 투자의견</b><span>증권사 컨센서스</span></div><div class="cons-grid">${cells.join("")}</div></div>`;
  }
  function consMiniHTML(d) {
    if (!d) return "";
    const g = [];
    if (isNum(d.target)) g.push(`<span class="sgc"><i>목표주가</i> <b class="num">${won(d.target)}원</b>${d.up !== null ? ` <em class="${cls(d.up)}">${pct(d.up)}</em>` : ""}</span>`);
    if (d.grade) g.push(`<span class="sgc"><i>투자의견</i> <b>${d.grade}</b> <em class="num muted">${d.recomm.toFixed(2)}/5</em></span>`);
    return g.join('<span class="sep">·</span>');
  }
  function disclosureCard(c) {
    const d = c.disclosures || [];
    const head = `<div class="card-head"><h2>최근 공시</h2><a class="more" href="https://dart.fss.or.kr/dsab007/main.do?textCrpNm=${encodeURIComponent(c.name || "")}" target="_blank" rel="noopener">DART ↗</a></div>`;
    const note = anaNote(c, "disclosures");
    if (!d.length) return `<div class="card">${head}${note}<div class="news-list"></div></div>`;
    const tag = (x) => (!x.impact || x.impact === "중립" ? "" : posLocked(x.impact) ? `<span class="badge">회원 전용</span>` : impactBadge(x.impact));
    return `<div class="card">${head}${note}
      <div class="news-list">${d.map((x) => `<div class="news-item">${x.url ? `<a class="t" style="font-weight:600" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : `<div class="t" style="font-weight:600">${esc(x.title)}</div>`}<div class="meta num">${tag(x)} ${esc(x.date)}${x.url ? " · DART 원문" : ""}</div></div>`).join("")}</div></div>`;
  }


  // ------------------------------------------------------------ 하단 탭바 (모바일) · 앱 설치
  // v51 (2026-12-27): 모바일 하단 탭은 「오늘 · 감시 · 복기」 3개만
  function renderTabbar() {
    if (document.getElementById("tabbar")) return;
    const t = document.createElement("nav");
    t.id = "tabbar";
    t.className = "tabbar";
    t.setAttribute("aria-label", "하단 메뉴");
    const ic = {
      today: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
      watch: '<path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/>',
      review: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17"/>',
    };
    t.innerHTML = [["today", "#/", "오늘"], ["watch", "#/watch", "감시"], ["review", "#/routine", "복기"]]
      .map(([k, h, l]) => `<a href="${h}" data-group="${k}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ic[k]}</svg><span>${l}</span></a>`).join("");
    document.body.appendChild(t);
  }
  let deferredInstall = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e; });
  function installCard() {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    if (standalone) return "";
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    return `<div class="card section install"><div><b>앱처럼 쓰기</b><div class="sub" style="font-size:13px;margin-top:2px">${ios ? "사파리 아래쪽 <b>공유 버튼 → 홈 화면에 추가</b>를 누르면 앱 아이콘으로 열려요." : "홈 화면에 설치하면 앱처럼 바로 열려요."}</div></div>${ios ? "" : `<button class="btn primary sm" id="install">설치</button>`}</div>`;
  }
  function wireInstall() {
    document.getElementById("install")?.addEventListener("click", async () => {
      if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; }
      else alertBox("브라우저 메뉴(⋮)에서 '앱 설치' 또는 '홈 화면에 추가'를 눌러주세요.");
    });
  }
  function alertBox(msg) {
    const d = document.createElement("div"); d.className = "toast"; d.textContent = msg; document.body.appendChild(d);
    setTimeout(() => d.remove(), 3500);
  }

  // ------------------------------------------------------------ 시장 전체
  const mkState = { mkt: "전체", sort: "amount", dir: -1, limit: 30, group: null, quick: null };
  // 장중 골라보기: 상한가 도달 · 투자경고 · 급상승 · 거래대금 상위
  const QUICK = {
    limit: { label: "상한가 도달", test: (r) => isNum(r.chg) && r.chg >= 0.295, sort: "chg" },
    warn: { label: "투자경고", test: (r) => (WARNS[r.code] || []).some((w) => /투자경고|투자위험/.test(w)), sort: "chg" },
    surge: { label: "급상승 +10%↑", test: (r) => isNum(r.chg) && r.chg >= 0.1, sort: "chg" },
    amount: { label: "거래대금 상위", test: () => true, sort: "amount" },
  };
  const SORTS = { amount: "거래대금", chg: "등락률", r1w: "1주", r1m: "1개월", r3m: "3개월", marcap: "시가총액", pos52: "52주 위치" };
  function marketRows() {
    let rows = LIST.map((r) => ({ code: r[1], name: r[0], market: r[2], sector: r[3] || "", ...(ALL[r[1]] || {}) }));
    if (mkState.group) { const set = new Set(mkState.group.codes || []); rows = rows.filter((r) => set.has(r.code)); }
    if (mkState.mkt === "KOSPI") rows = rows.filter((r) => r.market === "KOSPI");
    else if (mkState.mkt === "KOSDAQ") rows = rows.filter((r) => (r.market || "").startsWith("KOSDAQ"));
    else if (mkState.mkt === "신고가") rows = rows.filter((r) => (r.pos52 ?? 0) >= 0.98);
    else if (mkState.mkt === "신저가") rows = rows.filter((r) => r.pos52 !== undefined && r.pos52 !== null && r.pos52 <= 0.02);
    else if (mkState.mkt === "추천 테마") { const t = new Set(trackedCodes()); rows = rows.filter((r) => t.has(r.code)); }
    const Q = QUICK[mkState.quick];
    if (Q) rows = rows.filter(Q.test);
    const k = Q && mkState.sort === "_q" ? Q.sort : mkState.sort;
    rows.sort((a, b) => ((isNum(b[k]) ? b[k] : -Infinity) - (isNum(a[k]) ? a[k] : -Infinity)) * (mkState.dir === -1 ? 1 : -1));
    return rows;
  }
  function quickCounts() {
    const all = LIST.map((r) => ({ code: r[1], ...(ALL[r[1]] || {}) }));
    return Object.fromEntries(Object.entries(QUICK).map(([k, q]) => [k, k === "amount" ? null : all.filter(q.test).length]));
  }
  function pageMarket(parts = []) {
    if (parts[1] === "groups") {
      const kind = parts[2] === "industry" ? "industry" : "theme";
      return `<div class="page-head"><div><h1>${kind === "theme" ? "테마" : "업종"} 순위</h1><p class="lede">오늘 평균 등락률 순 · 막대는 상승 종목 비율 · ${esc(GROUPS?.as_of || "")} 기준</p></div></div>
        <div class="chips"><a class="chip ${kind === "theme" ? "on" : ""}" href="#/market/groups/theme">테마</a><a class="chip ${kind === "industry" ? "on" : ""}" href="#/market/groups/industry">업종</a></div>
        <div class="card">${groupList(kind, 400)}</div>`;
    }
    mkState.group = parts[1] === "g" ? findGroup(parts[2], parts[3]) || null : null;
    const rows = marketRows();
    const b = MK.breadth;
    const th = (k, label, r = true) => `<th class="${r ? "r" : ""} sortable" data-sort="${k}">${label}${mkState.sort === k ? (mkState.dir === -1 ? " ▼" : " ▲") : ""}</th>`;
    const G = mkState.group;
    const WSET = new Set((MYCACHE?.watch || []).map((w) => w.code));
    return `<div class="page-head"><div><h1>${G ? esc(G.name) : "시장 전체"}</h1><p class="lede">${G ? `${parts[2] === "industry" ? "업종" : "테마"} · ${G.total}종목 · 평균 <span class="${cls(G.chg)}">${pct(G.chg, 2)}</span> · 상승 ${G.rise} / 하락 ${G.fall} · <a href="#/sectors/${parts[2] === "industry" ? "industry" : "theme"}/${G.no}" style="color:var(--accent-ink)">섹터 뉴스·분위기</a> · <a href="#/market" style="color:var(--accent-ink)">전체 시장 보기</a>` : `국내 상장 ${LIST.length.toLocaleString()}개 종목 · ${esc(ALLMETA.as_of || "자동 갱신 후 표시")} 기준`}</p></div></div>
      ${!G ? indexCards() : ""}
      ${searchBox("q")}
      ${b && !G ? `<div class="grid g2 section">
        <div class="card stat"><div class="label">52주 신고가</div><div class="value num up">${b.high52}</div><div class="foot">종가 기준 1년 최고</div></div>
        <div class="card stat"><div class="label">52주 신저가</div><div class="value num down">${b.low52}</div><div class="foot">종가 기준 1년 최저</div></div>
      </div>` : ""}
      ${!G && GROUPS ? leadersCard() : ""}
      <div class="card section">
        <div class="card-head" style="flex-wrap:wrap">
          <div class="chips" style="margin:0">${(G ? ["전체", "KOSPI", "KOSDAQ"] : ["전체", "KOSPI", "KOSDAQ", "신고가", "신저가", "추천 테마"]).map((m) => `<button class="chip ${m === mkState.mkt ? "on" : ""}" data-mkt="${m}">${m}</button>`).join("")}</div>
          <span class="muted" style="font-size:13px">${rows.length.toLocaleString()}종목 · 제목을 눌러 정렬</span>
        </div>
        ${!G ? (() => { const qc = quickCounts(); return `<div class="quick">${Object.entries(QUICK).map(([k, q]) => `<button class="qchip ${mkState.quick === k ? "on" : ""}" data-quick="${k}">${q.label}${qc[k] !== null ? ` <b class="num">${qc[k]}</b>` : ""}</button>`).join("")}</div>`; })() : ""}
        ${Object.keys(ALL).length ? `<div class="table-wrap"><table class="mk-table">
          <thead><tr><th class="rank">순위</th><th class="heart-td"></th><th>종목</th>${th("close", "현재가")}${th("chg", "등락률")}${th("amount", "거래대금")}${th("marcap", "시가총액")}<th class="r opt sortable" data-sort="r1w">1주${mkState.sort === "r1w" ? (mkState.dir === -1 ? " ▼" : " ▲") : ""}</th><th class="r opt sortable" data-sort="r1m">1개월${mkState.sort === "r1m" ? (mkState.dir === -1 ? " ▼" : " ▲") : ""}</th><th class="opt sortable" data-sort="pos52">52주 위치${mkState.sort === "pos52" ? (mkState.dir === -1 ? " ▼" : " ▲") : ""}</th></tr></thead>
          <tbody>${rows.slice(0, mkState.limit).map((r, i) => { const gt = goldTrace(r.code), bt = boraTrace(r.code); return `<tr class="link" data-go="#/company/${r.code}">
            <td class="rank num">${i + 1}</td>
            <td class="heart-td"><button class="heart ${WSET.has(r.code) ? "on" : ""}" data-heart="${r.code}" data-name="${esc(r.name)}" aria-label="관심 종목">♥</button></td>
            <td><div class="stock-cell">${logoMark(r.code, r.name)}<div><span class="stock-name">${esc(r.name)}</span><span class="code">${r.code}</span>${warnBadge(r.code)}${(gt || bt || r.sector) ? `<div class="stock-sub">${gt}${bt}${r.sector ? `<span class="muted sub-sector">${esc(r.sector)}</span>` : ""}</div>` : ""}</div></div></td>
            <td class="r num"><span class="px" data-px="${r.code}">${won(r.close)}원</span></td>
            <td class="r num"><span class="chg-pill ${cls(r.chg)}" data-px="${r.code}">${pct(r.chg, 2)}</span></td>
            <td class="r num">${bigWon(r.amount)}</td>
            <td class="r num">${cap(r.marcap)}</td>
            <td class="r num opt ${cls(r.r1w)}">${pct(r.r1w)}</td>
            <td class="r num opt ${cls(r.r1m)}">${pct(r.r1m)}</td>
            <td class="opt">${pos52(r.pos52)}</td></tr>`; }).join("")}</tbody></table></div>
          ${rows.length > mkState.limit ? `<button class="more-bar" id="more">더보기 <span class="muted num">${mkState.limit} / ${rows.length.toLocaleString()}</span> ⌄</button>` : ""}
          ${!rows.length ? `<div class="empty">지금 조건에 맞는 종목이 없어요.</div>` : ""}`
        : `<div class="empty">전 종목 시세는 다음 자동 갱신(평일 16:20) 후 표시됩니다.</div>`}
      </div>`;
  }
  function wireMarket() {
    document.querySelectorAll("[data-mkt]").forEach((b) => b.addEventListener("click", () => { mkState.mkt = b.dataset.mkt; mkState.limit = 30; rerender(); }));
    document.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.sort;
      if (mkState.sort === k) mkState.dir *= -1; else { mkState.sort = k; mkState.dir = -1; }
      rerender();
    }));
    document.getElementById("more")?.addEventListener("click", () => { mkState.limit += 30; rerender(); });
    document.querySelectorAll("[data-quick]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.quick;
      mkState.quick = mkState.quick === k ? null : k;
      mkState.sort = mkState.quick ? "_q" : "amount"; mkState.dir = -1; mkState.limit = 30;
      rerender(); setTimeout(realtimeTick, 300);
    }));
    document.querySelectorAll("[data-heart]").forEach((b) => b.addEventListener("click", async (e) => {
      e.stopPropagation();
      const on = await toggleWatch(b.dataset.heart, b.dataset.name);
      if (on !== null) b.classList.toggle("on", on);
    }));
  }
  // 종목 로고 대신: 이름 첫 글자 + 종목코드로 정한 색 동그라미
  function logoMark(code, name) {
    const h = (parseInt(code, 10) * 47) % 360;
    return `<span class="logo" style="--h:${h}">${esc(String(name || "?").replace(/^\(.*?\)/, "").trim().charAt(0))}</span>`;
  }
  // 코스피·코스닥 카드 + 오늘 흐름 미니 차트
  const idxFmt = (v) => (isNum(v) ? v.toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "–");
  function sparkSvg(pts, base, tone) {
    if (!pts || pts.length < 2) return `<div class="spark-empty">장중 1분마다<br>흐름이 그려져요</div>`;
    const W = 160, H = 52, mins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
    const vals = pts.map((p) => p[1]).concat(isNum(base) ? [base] : []);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const x = (t) => Math.max(0, Math.min(W, ((mins(t) - 540) / 395) * W));
    const y = (v) => H - 4 - ((v - lo) / (hi - lo || 1)) * (H - 8);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
    const last = pts[pts.length - 1];
    return `<svg class="spark ${tone}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      ${isNum(base) ? `<line class="base" x1="0" x2="${W}" y1="${y(base).toFixed(1)}" y2="${y(base).toFixed(1)}"/>` : ""}
      <path class="area" d="${d}L${x(last[0]).toFixed(1)},${H}L${x(pts[0][0]).toFixed(1)},${H}Z"/><path class="line" d="${d}"/></svg>`;
  }
  function indexCards() {
    const items = [["코스피", IDX?.kospi || MK.kospi, SERIES?.kospi], ["코스닥", IDX?.kosdaq, SERIES?.kosdaq]].filter(([, v]) => v && isNum(v.close));
    if (!items.length) return "";
    const b = MK.breadth;
    const share = b && b.up + b.down ? b.up / (b.up + b.down) : null;
    return `<div class="idx-row section">${items.map(([n, v, sr]) => {
      const base = isNum(v.chg) ? v.close / (1 + v.chg) : null;
      return `<div class="card idx-card"><div><div class="label">${n}</div><div class="value num">${idxFmt(v.close)}</div>
        <div class="num ${cls(v.chg)} idx-chg">${isNum(base) ? `${v.close - base > 0 ? "+" : ""}${idxFmt(v.close - base)} ` : ""}(${pct(v.chg, 2)})</div></div>${sparkSvg(sr, base, cls(v.chg))}</div>`;
    }).join("")}
      ${share !== null ? `<div class="card idx-card breadth-card"><div style="flex:1"><div class="label">상승 · 하락 종목</div>
        <div class="value num"><span class="up">${b.up.toLocaleString()}</span> <span class="muted" style="font-weight:500">/</span> <span class="down">${b.down.toLocaleString()}</span></div>
        <div class="ratio-bar"><span style="width:${(share * 100).toFixed(1)}%"></span></div>
        <div class="muted" style="font-size:12px;margin-top:4px">상승 비율 ${(share * 100).toFixed(0)}% · ${esc(LIVE ? `${LIVE.session === "nxt" ? "NXT " : ""}${LIVE.updated_at.slice(11, 16)} 기준` : MK.as_of || "")}</div></div></div>` : ""}
    </div>`;
  }
  function homeMarketCard() {
    if (!Object.keys(ALL).length) return "";
    const rows = LIST.map((r) => ({ code: r[1], name: r[0], ...(ALL[r[1]] || {}) })).filter((r) => isNum(r.chg));
    const topAmt = [...rows].sort((a, b) => (b.amount || 0) - (a.amount || 0)).slice(0, 5);
    const topUp = [...rows].filter((r) => (r.amount || 0) > 5e8).sort((a, b) => b.chg - a.chg).slice(0, 5);
    const li = (r, v) => `<div class="mini-row" data-go="#/company/${r.code}"><span>${esc(r.name)}</span><span class="num ${v === "amt" ? "" : cls(r.chg)}">${v === "amt" ? bigWon(r.amount) : pct(r.chg, 1)}</span></div>`;
    return `<div class="card"><div class="card-head"><h2>오늘의 시장</h2><a class="more" href="#/market">시장 전체 →</a></div>
      <div class="grid g2" style="gap:20px">
        <div><div class="mini-title">거래대금 상위</div>${topAmt.map((r) => li(r, "amt")).join("")}</div>
        <div><div class="mini-title">상승률 상위 <span class="muted">(거래대금 5억↑)</span></div>${topUp.map((r) => li(r, "chg")).join("")}</div>
      </div></div>`;
  }

  // ------------------------------------------------------------ 로그인
  function sbReady() {
    const c = window.KM_CONFIG?.supabase;
    return c && c.url && !c.url.startsWith("YOUR") && window.supabase?.createClient;
  }
  // ---------------------------------------------------------- 회원 승인제
  let PROFILE = null, PROFILE_OK = false, PENDING_N = 0;
  const APPROVAL = () => !!(window.KM_CONFIG?.approval && SB);
  const IS_ADMIN = () => !!PROFILE?.is_admin;
  // 승인된 회원인가? (승인제를 끄거나, 회원 정보 표가 아직 없으면 로그인만으로 통과)
  const CAN_SEE = () => !APPROVAL() || (USER && (!PROFILE_OK || PROFILE?.status === "approved"));
  const LOCKED_PAGES = new Set(["themes", "sectors", "news", "my", "admin", "brief", "purple"]);
  // 긍정 뉴스는 관리자가 열어준 회원만 (회원별 권한)
  // 관리자 '회원 화면 미리보기': 켜면 관리자도 일반 회원(긍정 뉴스 권한 없음)처럼 보여요
  const PREVIEW = () => { try { return IS_ADMIN() && localStorage.getItem("km_preview") === "1"; } catch { return false; } };
  const CAN_POS = () => PREVIEW() ? false : !APPROVAL() || IS_ADMIN() || (CAN_SEE() && (!PROFILE_OK || PROFILE?.can_positive === true || PROFILE?.can_positive === undefined));
  // 긍정·악재 뉴스는 관리자가 열어준 회원만 (보통 뉴스는 누구나)
  const posLocked = (imp) => (imp === "긍정" || imp === "주의" || imp === "부정") && !CAN_POS();
  const posLockHTML = (imp) => `<span class="pos-lock">${imp === "긍정" ? "긍정" : "악재"} 뉴스 가림 · 관리자에게 문의하세요</span>`;
  // 카카오 가입 후 추가 정보가 비었는지
  const NEEDS_INFO = () => APPROVAL() && USER && PROFILE_OK && PROFILE && !PROFILE.is_admin && (!PROFILE.phone || !PROFILE.agreed_at);
  let NOTIF = [];
  const seenAt = () => { try { return localStorage.getItem("km_seen_" + USER?.id) || ""; } catch { return ""; } };
  const UNREAD = () => NOTIF.filter((n) => n.created_at > seenAt()).length;
  async function loadNotif() {
    NOTIF = [];
    if (!SB || !USER || !PROFILE_OK) return;
    const r = await SB.from("notifications").select("*").eq("user_id", USER.id).order("created_at", { ascending: false }).limit(100);
    if (!r.error) NOTIF = r.data;
  }
  async function loadProfile() {
    PROFILE = null; PROFILE_OK = false; PENDING_N = 0; NOTIF = [];
    if (!SB || !USER) return;
    const r = await SB.from("profiles").select("*").eq("id", USER.id).maybeSingle();
    if (r.error) return; // 표가 아직 없음 → 기존 방식(로그인만)
    PROFILE_OK = true; PROFILE = r.data;
    if (PROFILE?.is_admin) {
      const c = await SB.from("profiles").select("id", { count: "exact", head: true }).eq("status", "pending");
      PENDING_N = c.count || 0;
    }
    await loadNotif();
  }
  // ---------- 기기 제한: 휴대폰 1대 + PC 1대 (새로 로그인한 기기가 이김)
  const DEVICE_KIND = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? "mobile" : "pc";
  const DEVICE_ID = (() => { try { let d = localStorage.getItem("km_dev"); if (!d) { d = (crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now()); localStorage.setItem("km_dev", d); } return d; } catch { return "nostore"; } })();
  const markLogin = () => { try { sessionStorage.setItem("km_claim", "1"); } catch {} };
  async function claimDevice() {
    if (!SB || !USER) return;
    await SB.from("user_devices").upsert({ user_id: USER.id, kind: DEVICE_KIND, device_id: DEVICE_ID, label: navigator.userAgent.slice(0, 140), updated_at: new Date().toISOString() });
  }
  async function checkDevice() {
    if (!SB || !USER || !APPROVAL()) return true;
    let claim = false; try { claim = sessionStorage.getItem("km_claim") === "1"; sessionStorage.removeItem("km_claim"); } catch {}
    if (claim) { await claimDevice(); return true; }
    if (IS_ADMIN()) return true;
    const r = await SB.from("user_devices").select("device_id").eq("user_id", USER.id).eq("kind", DEVICE_KIND).maybeSingle();
    if (r.error) return true; // 표가 아직 없음
    if (!r.data) { await claimDevice(); return true; }
    if (r.data.device_id !== DEVICE_ID) {
      await SB.auth.signOut();
      alertBox(`다른 ${DEVICE_KIND === "mobile" ? "휴대폰" : "PC"}에서 로그인해서 이 기기는 로그아웃됐어요. (휴대폰 1대 + PC 1대까지)`);
      return false;
    }
    return true;
  }
  function gateCard(what) {
    if (!USER) return `<div class="lock"><div class="lock-card"><div class="lock-ic">🔒</div><h1>회원 전용${what ? ` · ${esc(what)}` : ""}</h1>
      <p>테마·섹터·뉴스와 종목 점수·재무 지표는<br>승인된 회원만 볼 수 있어요.</p>
      <button class="btn primary" data-auth="signup" style="width:100%;justify-content:center">회원가입</button>
      <button class="btn" data-auth="login" style="width:100%;justify-content:center">이미 회원이에요 · 로그인</button></div></div>`;
    const st = PROFILE?.status;
    return `<div class="lock"><div class="lock-card"><div class="lock-ic">${st === "rejected" ? "🚫" : "⏳"}</div>
      <h1>${st === "rejected" ? "승인되지 않았어요" : "승인 대기 중이에요"}</h1>
      <p>${st === "rejected" ? "관리자에게 문의해 주세요." : `관리자가 가입 정보를 확인한 뒤 승인하면<br>모든 화면이 열려요.`}</p>
      ${PROFILE ? `<div class="muted" style="font-size:13px">${esc(PROFILE.name || "")} · ${esc(PROFILE.email || USER.email)}</div>` : ""}
      ${NEEDS_INFO() ? `<button class="btn primary" id="gate-info" style="width:100%;justify-content:center">가입 정보 입력하기</button>` : ""}
      <button class="btn" id="gate-refresh" style="width:100%;justify-content:center">승인 확인하기</button></div></div>`;
  }
  // 종목 화면의 점수·재무 지표 가림막 (실제 숫자는 화면에 넣지 않음)
  function secretBox(title, h = 220) {
    return `<div class="card secret-card"><div class="card-head"><h2>${esc(title)}</h2><span class="badge">회원 전용</span></div>
      <div class="secret" style="height:${h}px"><div class="secret-fake">${Array.from({ length: 6 }, (_, i) => `<i style="width:${90 - i * 9}%"></i>`).join("")}</div>
      <div class="secret-msg"><b>${USER ? (PROFILE?.status === "rejected" ? "승인되지 않은 계정이에요" : "관리자 승인 후 보여요") : "회원만 볼 수 있어요"}</b>
      ${USER ? "" : `<button class="btn primary sm" data-auth="signup">회원가입</button><button class="btn sm" data-auth="login">로그인</button>`}</div></div></div>`;
  }
  function renderAuthButton() {
    const el = document.getElementById("auth");
    if (!el) return;
    if (!SB) { el.innerHTML = ""; return; }
    el.innerHTML = USER
      ? `${CAN_SIGNAL() ? `<a class="btn sm admin-btn" href="#/purple" title="보라봉">보라봉</a>` : ""}<a class="btn sm admin-btn bell" href="#/alerts" title="알람">알람${UNREAD() ? `<b class="dot num">${UNREAD()}</b>` : ""}</a>${IS_ADMIN() ? `<button class="btn sm admin-btn ${PREVIEW() ? "primary" : ""}" id="preview" title="회원 화면 미리보기">${PREVIEW() ? "회원 화면 보는 중" : "회원 화면"}</button>` : ""}${IS_ADMIN() ? `<a class="btn sm admin-btn ${PENDING_N ? "primary" : ""}" href="#/admin" title="회원 관리">회원 관리${PENDING_N ? ` <b class="num">${PENDING_N}</b>` : ""}</a>` : ""}<a class="btn sm" href="#/my">내 투자</a><button class="btn sm ghost" id="logout" title="${esc(USER.email)}">로그아웃</button>`
      : `${APPROVAL() ? `<button class="btn sm" id="signup">회원가입</button>` : ""}<button class="btn sm primary" id="login">로그인</button>`;
    document.getElementById("signup")?.addEventListener("click", () => openAuth("signup"));
    document.getElementById("login")?.addEventListener("click", () => openAuth("login"));
    document.getElementById("logout")?.addEventListener("click", async () => { await SB.auth.signOut(); });
    document.getElementById("preview")?.addEventListener("click", () => {
      try { localStorage.setItem("km_preview", PREVIEW() ? "0" : "1"); } catch {}
      alertBox(PREVIEW() ? "회원 화면으로 보는 중이에요 (긍정·악재 뉴스 가림). 상단 '회원 화면'을 다시 누르면 관리자 화면으로 돌아와요." : "관리자 화면으로 돌아왔어요");
      renderAuthButton(); rerender();
    });
  }
  const KAKAO = () => !!window.KM_CONFIG?.kakao;
  async function kakaoLogin() {
    markLogin();
    const r = await SB.auth.signInWithOAuth({ provider: "kakao", options: { redirectTo: location.origin + location.pathname } });
    if (r.error) alertBox("카카오 로그인을 시작하지 못했어요: " + r.error.message);
  }
  // 카카오로 가입한 뒤 이름·생년월일·성별·전화번호·동의 받기
  function openProfileInfo() {
    closeModal();
    const p = PROFILE || {};
    const m = document.createElement("div");
    m.className = "modal-bg";
    m.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      <h2>가입 정보 입력</h2><p class="sub" style="font-size:13.5px;margin:6px 0 14px">카카오 인증이 끝났어요. 관리자 승인을 위해 아래 정보를 적어 주세요.</p>
      <form id="pinfo" class="form">
        <label>이름<input name="name" required maxlength="30" value="${esc(p.name || "")}"></label>
        <label>생년월일<input name="birth" type="date" required min="1920-01-01" max="${new Date().toISOString().slice(0, 10)}" value="${esc(p.birth || "")}"></label>
        <div class="radio-row"><span>성별</span>${["남", "여"].map((g) => `<label class="radio"><input type="radio" name="gender" value="${g}" required ${p.gender === g ? "checked" : ""}> ${g}</label>`).join("")}</div>
        <label>전화번호<input name="phone" type="tel" required inputmode="numeric" placeholder="010-1234-5678" pattern="01[016789]-?\\d{3,4}-?\\d{4}" value="${esc(p.phone || "")}"></label>
        <label class="check"><input type="checkbox" name="agree" required> <span><b>[필수] 개인정보 수집·이용 동의</b><br><span class="hint">수집 항목: 이름, 생년월일, 성별, 전화번호, 카카오 계정 정보 · 목적: 회원 확인과 승인 · 보관: 탈퇴 시까지</span></span></label>
        <div class="form-msg"></div>
        <button class="btn primary" type="submit" style="width:100%;justify-content:center">가입 신청</button>
      </form>
      <div class="modal-foot"><a href="#" id="pinfo-out">나중에 할게요 (로그아웃)</a></div></div>`;
    document.body.appendChild(m);
    m.querySelector("#pinfo-out").addEventListener("click", async (e) => { e.preventDefault(); closeModal(); await SB.auth.signOut(); });
    m.querySelector("#pinfo").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), out = m.querySelector(".form-msg");
      const phone = String(fd.get("phone")).replace(/\D/g, "").replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3");
      out.textContent = "저장 중…";
      const r = await SB.from("profiles").update({ name: fd.get("name").trim(), birth: fd.get("birth"), gender: fd.get("gender"), phone, agreed_at: new Date().toISOString() }).eq("id", USER.id);
      if (r.error) { out.textContent = /duplicate|unique/i.test(r.error.message) ? "이미 가입된 전화번호예요. 한 번호로 한 계정만 만들 수 있어요." : "저장하지 못했어요: " + r.error.message; return; }
      await loadProfile(); renderAuthButton();
      m.querySelector(".modal").innerHTML = `<h2>가입 신청 완료</h2><p style="font-size:14px;line-height:1.7">관리자가 확인하고 승인하면 테마·뉴스·종목 점수가 열려요.<br>승인되면 알람으로 알려드려요.</p>
        <button class="btn primary" style="width:100%;justify-content:center" onclick="this.closest('.modal-bg').remove()">확인</button>`;
      rerender();
    });
  }
  function openAuth(mode = "login", msg = "") {
    if (mode === "signup" && APPROVAL()) return openSignup();
    closeModal();
    const m = document.createElement("div");
    m.className = "modal-bg";
    m.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      <button class="modal-x" aria-label="닫기">×</button>
      <h2>${mode === "login" ? "로그인" : mode === "signup" ? "회원가입" : "비밀번호 재설정"}</h2>
      <p class="sub" style="font-size:13.5px;margin:6px 0 16px">${mode === "reset" ? "가입한 이메일로 재설정 링크를 보내드려요." : "내 포트폴리오·매매 일지·자동 일지는 본인만 볼 수 있어요."}</p>
      ${mode === "login" && KAKAO() ? `<button class="btn kakao" id="kakao-btn" type="button">카카오로 로그인</button><div class="or"><span>또는 이메일</span></div>` : ""}
      <form id="authform" class="form">
        <label>이메일<input name="email" type="email" required autocomplete="email"></label>
        ${mode !== "reset" ? `<label>비밀번호<input name="pw" type="password" required minlength="6" autocomplete="${mode === "signup" ? "new-password" : "current-password"}"></label>` : ""}
        <div class="form-msg">${esc(msg)}</div>
        <button class="btn primary" style="width:100%;justify-content:center" type="submit">${mode === "login" ? "로그인" : mode === "signup" ? "가입하기" : "링크 보내기"}</button>
      </form>
      <div class="modal-foot">${mode === "login"
        ? `<a href="#" data-mode="signup">처음이신가요? 회원가입</a><a href="#" data-mode="reset">비밀번호를 잊었어요</a>`
        : `<a href="#" data-mode="login">이미 계정이 있어요. 로그인</a>`}</div></div>`;
    document.body.appendChild(m);
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest(".modal-x")) closeModal(); });
    m.querySelectorAll("[data-mode]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); openAuth(a.dataset.mode); }));
    m.querySelector("#kakao-btn")?.addEventListener("click", kakaoLogin);
    m.querySelector("input")?.focus();
    m.querySelector("#authform").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), email = fd.get("email"), pw = fd.get("pw");
      const out = m.querySelector(".form-msg");
      out.textContent = "처리 중…";
      const redirect = location.origin + location.pathname;
      let r;
      if (mode === "login") { markLogin(); r = await SB.auth.signInWithPassword({ email, password: pw }); }
      else if (mode === "signup") r = await SB.auth.signUp({ email, password: pw, options: { emailRedirectTo: redirect } });
      else r = await SB.auth.resetPasswordForEmail(email, { redirectTo: redirect });
      if (r.error) { out.textContent = authError(r.error.message); return; }
      if (mode === "signup" && !r.data.session) { out.innerHTML = "<b>메일함을 확인해 주세요.</b> 인증 링크를 누르면 가입이 완료돼요."; return; }
      if (mode === "reset") { out.innerHTML = "<b>메일을 보냈어요.</b> 링크를 눌러 새 비밀번호를 정하세요."; return; }
      closeModal();
    });
  }
  // 회원가입: ① 이름·생년월일·성별·전화번호 + 동의 → ② 이메일·비밀번호 → 가입 완료(승인 대기)
  function openSignup() {
    closeModal();
    if (KAKAO()) {
      const k = document.createElement("div");
      k.className = "modal-bg";
      k.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="modal-x" aria-label="닫기">×</button>
        <h2>회원가입</h2><p class="sub" style="font-size:13.5px;margin:6px 0 16px">휴대폰 인증이 된 <b>카카오 계정</b>으로만 가입할 수 있어요.<br>카카오 인증 → 가입 정보 입력 → 관리자 승인 순서예요.</p>
        <button class="btn kakao" id="kakao-signup" type="button">카카오로 가입하기</button>
        <div class="modal-foot"><a href="#" data-mode="login">이미 회원이에요. 로그인</a></div></div>`;
      document.body.appendChild(k);
      k.addEventListener("click", (e) => { if (e.target === k || e.target.closest(".modal-x")) closeModal(); });
      k.querySelector("#kakao-signup").addEventListener("click", kakaoLogin);
      k.querySelector("[data-mode]").addEventListener("click", (e) => { e.preventDefault(); openAuth("login"); });
      return;
    }
    const info = {}, opened = Date.now();
    const m = document.createElement("div");
    m.className = "modal-bg";
    document.body.appendChild(m);
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest(".modal-x")) closeModal(); });
    const steps = (n) => `<div class="steps"><span class="${n >= 1 ? "on" : ""}">1 회원 정보</span><span class="${n >= 2 ? "on" : ""}">2 계정 만들기</span><span class="${n >= 3 ? "on" : ""}">3 완료</span></div>`;
    const step1 = () => {
      m.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="modal-x" aria-label="닫기">×</button>
        <h2>회원가입</h2>${steps(1)}
        <form id="s1" class="form">
          <label class="hp" aria-hidden="true">웹사이트<input name="website" tabindex="-1" autocomplete="off"></label>
          <label>이름<input name="name" required maxlength="30" autocomplete="name" value="${esc(info.name || "")}"></label>
          <label>생년월일<input name="birth" type="date" required min="1920-01-01" max="${new Date().toISOString().slice(0, 10)}" value="${esc(info.birth || "")}"></label>
          <div class="radio-row"><span>성별</span>${["남", "여"].map((g) => `<label class="radio"><input type="radio" name="gender" value="${g}" required ${info.gender === g ? "checked" : ""}> ${g}</label>`).join("")}</div>
          <label>전화번호<input name="phone" type="tel" required inputmode="numeric" placeholder="010-1234-5678" pattern="01[016789]-?\\d{3,4}-?\\d{4}" value="${esc(info.phone || "")}">
            <span class="hint">승인할 때 관리자가 이 번호로 본인 확인을 할 수 있어요.</span></label>
          <label class="check"><input type="checkbox" name="agree" required ${info.agreed ? "checked" : ""}> <span><b>[필수] 개인정보 수집·이용 동의</b><br><span class="hint">수집 항목: 이름, 생년월일, 성별, 전화번호, 이메일 · 목적: 회원 확인과 승인 · 보관: 탈퇴 시까지 (탈퇴하면 바로 삭제)</span></span></label>
          <div class="form-msg"></div>
          <button class="btn primary" type="submit" style="width:100%;justify-content:center">다음</button>
        </form>
        <div class="modal-foot"><a href="#" data-mode="login">이미 회원이에요. 로그인</a></div></div>`;
      m.querySelector("[data-mode]").addEventListener("click", (e) => { e.preventDefault(); openAuth("login"); });
      m.querySelector("#s1").addEventListener("submit", (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        if (fd.get("website")) { info.bot = true; } // 사람은 볼 수 없는 칸 — 채워져 있으면 로봇
        Object.assign(info, { name: fd.get("name").trim(), birth: fd.get("birth"), gender: fd.get("gender"), phone: String(fd.get("phone")).replace(/\D/g, "").replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3"), agreed: true });
        step2();
      });
    };
    const step2 = () => {
      m.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="modal-x" aria-label="닫기">×</button>
        <h2>회원가입</h2>${steps(2)}
        <div class="muted" style="font-size:13px;margin-bottom:10px">${esc(info.name)} · ${esc(info.birth)} · ${esc(info.gender)} · ${esc(info.phone)} <a href="#" id="back" style="color:var(--accent-ink)">수정</a></div>
        <form id="s2" class="form">
          <label>이메일<input name="email" type="email" required autocomplete="email"></label>
          <label>비밀번호<input name="pw" type="password" required minlength="8" autocomplete="new-password"><span class="hint">8자 이상</span></label>
          <label>비밀번호 확인<input name="pw2" type="password" required minlength="8" autocomplete="new-password"></label>
          <div class="form-msg"></div>
          <button class="btn primary" type="submit" style="width:100%;justify-content:center">가입하기</button>
        </form></div>`;
      m.querySelector("#back").addEventListener("click", (e) => { e.preventDefault(); step1(); });
      m.querySelector("#s2").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target), out = m.querySelector(".form-msg");
        if (fd.get("pw") !== fd.get("pw2")) { out.textContent = "비밀번호가 서로 달라요."; return; }
        if (info.bot || Date.now() - opened < 6000) { out.textContent = "잠시 후 다시 시도해 주세요."; return; } // 로봇 자동가입 차단
        out.textContent = "처리 중…";
        const r = await SB.auth.signUp({ email: fd.get("email"), password: fd.get("pw"),
          options: { emailRedirectTo: location.origin + location.pathname, data: { name: info.name, birth: info.birth, gender: info.gender, phone: info.phone, agreed: true } } });
        if (r.error) { out.textContent = /Database error/i.test(r.error.message) ? "이미 가입된 전화번호예요. 한 번호로 한 계정만 만들 수 있어요." : authError(r.error.message); return; }
        m.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="modal-x" aria-label="닫기">×</button>
          <h2>가입 신청 완료</h2>${steps(3)}
          <p style="font-size:14px;line-height:1.7">${r.data.session ? "" : `<b>① 메일함</b>에서 인증 링크를 눌러 주세요. (스팸함도 확인)<br>`}<b>${r.data.session ? "①" : "②"} 관리자 승인</b> 후 테마·뉴스·종목 점수가 열려요.<br>승인되면 같은 이메일·비밀번호로 로그인하면 돼요.</p>
          <button class="btn primary" style="width:100%;justify-content:center" onclick="this.closest('.modal-bg').remove()">확인</button></div>`;
      });
    };
    step1();
  }
  function openNewPassword(welcome) {
    closeModal();
    const m = document.createElement("div");
    m.className = "modal-bg";
    m.innerHTML = `<div class="modal"><h2>${welcome ? "환영해요! 비밀번호를 정해 주세요" : "새 비밀번호"}</h2>${welcome ? `<p class="sub" style="font-size:13.5px;margin-top:6px">다음부터 이 이메일과 비밀번호로 로그인해요.</p>` : ""}<form id="pwform" class="form" style="margin-top:14px">
      <label>새 비밀번호<input name="pw" type="password" minlength="6" required autocomplete="new-password"></label>
      <div class="form-msg"></div><button class="btn primary" type="submit">저장</button></form></div>`;
    document.body.appendChild(m);
    m.querySelector("#pwform").addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = await SB.auth.updateUser({ password: new FormData(e.target).get("pw") });
      m.querySelector(".form-msg").textContent = r.error ? authError(r.error.message) : "저장했어요.";
      if (!r.error) setTimeout(closeModal, 800);
    });
  }
  const authError = (m) => /Invalid login/i.test(m) ? "이메일 또는 비밀번호가 맞지 않아요."
    : /not confirmed/i.test(m) ? "메일 인증이 아직 안 됐어요. 메일함의 링크를 눌러주세요."
    : /already registered/i.test(m) ? "이미 가입된 이메일이에요. 로그인해 주세요."
    : /Password should be/i.test(m) ? "비밀번호는 6자 이상이어야 해요."
    : /rate limit/i.test(m) ? "요청이 많아요. 잠시 뒤 다시 시도해 주세요." : m;
  function closeModal() { document.querySelectorAll(".modal-bg, .ws-bg").forEach((x) => x.remove()); document.body.classList.remove("no-scroll"); }

  // ------------------------------------------------------------ 내 투자 데이터
  async function loadMine(force) {
    if (!SB || !USER) return null;
    if (MYCACHE && !force) return MYCACHE;
    const [t, w, j] = await Promise.all([
      SB.from("trades").select("*").order("trade_date", { ascending: false }).order("created_at", { ascending: false }),
      SB.from("watchlist").select("*").order("created_at", { ascending: false }),
      SB.from("journal").select("*").order("date", { ascending: false }).limit(250),
    ]);
    const err = t.error || w.error || j.error;
    if (err) throw err;
    const th = await SB.from("my_themes").select("*").order("created_at", { ascending: false });
    MYCACHE = { trades: t.data, watch: w.data, journal: j.data, themes: th.error ? [] : th.data, themesReady: !th.error };
    backfillWatchPrice(MYCACHE.watch);
    return MYCACHE;
  }
  function portfolio(trades) {
    const pos = {};
    let realized = 0, bought = 0;
    [...trades].sort((a, b) => (a.trade_date + (a.created_at || "")).localeCompare(b.trade_date + (b.created_at || ""))).forEach((t) => {
      const p = (pos[t.code] ||= { code: t.code, name: t.name, qty: 0, avg: 0 });
      const q = +t.qty, price = +t.price, fee = +(t.fee || 0);
      if (t.side === "buy") { p.avg = (p.avg * p.qty + price * q + fee) / (p.qty + q); p.qty += q; bought += price * q + fee; }
      else { const qq = Math.min(q, p.qty); realized += (price - p.avg) * qq - fee; p.qty -= qq; }
    });
    const list = Object.values(pos).filter((p) => p.qty > 1e-9).map((p) => {
      const pr = priceOf(p.code);
      const close = isNum(pr.close) ? pr.close : p.avg;
      const value = close * p.qty, cost = p.avg * p.qty;
      const day = isNum(pr.chg) ? value - value / (1 + pr.chg) : 0;
      return { ...p, close, chg: pr.chg, value, cost, pnl: value - cost, pnlPct: p.avg ? close / p.avg - 1 : null, day, pos52: pr.pos52, stale: !isNum(pr.close) };
    }).sort((a, b) => b.value - a.value);
    const total = list.reduce((a, p) => a + p.value, 0), cost = list.reduce((a, p) => a + p.cost, 0), day = list.reduce((a, p) => a + p.day, 0);
    list.forEach((p) => (p.weight = total ? p.value / total : 0));
    return { list, total, cost, day, realized, bought, unreal: total - cost, dayRet: total - day > 0 ? day / (total - day) : null, totalRet: bought ? (total - cost + realized) / bought : null };
  }
  function themeOf(code) { return themeOfCode(code)[0] || null; }

  function myTabs(active) {
    return `<div class="tabs">${[["", "포트폴리오"], ["trades", "매매 일지"], ["journal", "자동 일지"]].map(([k, l]) => `<a href="#/my${k ? "/" + k : ""}" class="${active === k ? "on" : ""}">${l}</a>`).join("")}</div>`;
  }
  function needLogin() {
    if (!SB) return `<div class="page-head"><div><h1>내 투자</h1></div></div><div class="empty">로그인 기능을 준비 중이에요.</div>`;
    return `<div class="page-head"><div><h1>내 투자</h1><p class="lede">보유 종목, 매매 기록, 매일 자동으로 쌓이는 투자 일지를 한곳에서.</p></div></div>
      <div class="card hero-login">
        <div class="grid g3">
          <div><div class="hl-ico">01</div><h3>포트폴리오</h3><p class="sub">평가금액·수익률·테마 비중을 실시간 시세로 계산해요.</p></div>
          <div><div class="hl-ico">02</div><h3>매매 일지</h3><p class="sub">사고판 이유와 메모를 남기고 나중에 결과와 비교해요.</p></div>
          <div><div class="hl-ico">03</div><h3>자동 일지</h3><p class="sub">장 마감 후 수익, 급등락, 뉴스가 매일 자동 기록돼요.</p></div>
        </div>
        <div class="btn-row" style="justify-content:center;margin-top:24px"><button class="btn primary" data-auth="signup">무료로 시작하기</button><button class="btn" data-auth="login">로그인</button></div>
      </div>`;
  }

  const adminBanner = () => (IS_ADMIN() && PENDING_N ? `<a class="banner section admin-banner" href="#/admin">승인 대기 회원 <b>${PENDING_N}명</b> · 눌러서 승인하기 →</a>` : "");
  async function pageMy(tab) {
    if (!USER) return needLogin();
    let d;
    try { d = await loadMine(); } catch (e) { return `<div class="empty">내 데이터를 불러오지 못했어요: ${esc(e.message)}</div>`; }
    const head = `<div class="page-head"><div><h1>내 투자</h1><p class="lede">${esc(USER.email)}</p></div>
      <div style="display:flex;gap:8px">${IS_ADMIN() ? `<a class="btn" href="#/admin">회원 관리${PENDING_N ? ` <b class="num">${PENDING_N}</b>` : ""}</a>` : ""}<button class="btn primary" data-newtrade>+ 매매 기록</button></div></div>${adminBanner()}${myTabs(tab || "")}`;
    if (tab === "trades") return head + pageTrades(d);
    if (tab === "journal") return head + pageJournal(d);
    return head + pagePortfolio(d);
  }

  function pagePortfolio(d) {
    const P = portfolio(d.trades);
    if (!d.trades.length) return `<div class="empty" style="padding:48px 16px"><b style="font-size:16px;color:var(--ink)">첫 매매를 기록해 보세요</b><br>보유 종목을 매수 기록으로 넣으면 포트폴리오와 자동 일지가 시작돼요.<br><br><button class="btn primary" data-newtrade>+ 매매 기록</button></div>${watchCard(d)}${myThemesCard(true)}`;
    // 테마·업종 비중
    const group = (keyFn) => {
      const g = {};
      P.list.forEach((p) => { const k = keyFn(p) || "기타"; g[k] = (g[k] || 0) + p.weight; });
      return Object.entries(g).sort((a, b) => b[1] - a[1]);
    };
    const byTheme = group((p) => themeOf(p.code));
    const bySector = group((p) => LMAP[p.code]?.[3]);
    const warn = [];
    const top = P.list[0];
    if (top && top.weight > 0.35) warn.push(`${esc(top.name)} 비중이 ${pct(top.weight, 0, false)}로 높아요. 한 종목 쏠림을 점검하세요.`);
    if (byTheme[0] && byTheme[0][0] !== "기타" && byTheme[0][1] > 0.6) warn.push(`${esc(byTheme[0][0])} 테마 비중이 ${pct(byTheme[0][1], 0, false)}예요.`);
    P.list.filter((p) => isNum(p.pnlPct) && p.pnlPct <= -0.15).forEach((p) => warn.push(`${esc(p.name)} 손실률 ${pct(p.pnlPct)} — 손절 기준을 확인하세요.`));
    const series = [...d.journal].reverse();
    const bars = (rows) => rows.map(([k, w]) => `<div class="score-item"><span class="sub" title="${esc(k)}">${esc(k)}</span><div class="track"><div class="fill" style="width:${w * 100}%"></div></div><b class="num">${pct(w, 0, false)}</b></div>`).join("");
    return `<div class="grid g4">
        <div class="card stat"><div class="label">평가금액</div><div class="value num">${won(P.total)}<span class="unit">원</span></div><div class="foot">매입 ${bigWon(P.cost)}</div></div>
        <div class="card stat"><div class="label">평가손익</div><div class="value num ${cls(P.unreal)}">${signWon(P.unreal)}</div><div class="foot"><span class="${cls(P.unreal)}">${pct(P.cost ? P.unreal / P.cost : null)}</span> · 실현 <span class="${cls(P.realized)}">${signWon(P.realized)}</span></div></div>
        <div class="card stat"><div class="label">오늘 변동</div><div class="value num ${cls(P.day)}">${signWon(P.day)}</div><div class="foot"><span class="${cls(P.dayRet)}">${pct(P.dayRet, 2)}</span> · 코스피 <span class="${cls(MK.kospi?.chg)}">${pct(MK.kospi?.chg, 2)}</span></div></div>
        <div class="card stat"><div class="label">총 수익률</div><div class="value num ${cls(P.totalRet)}">${pct(P.totalRet, 2)}</div><div class="foot">(평가+실현) ÷ 총 매수금액</div></div>
      </div>
      ${warn.length ? `<div class="banner section">${warn.map((w) => `⚠️ ${w}`).join("<br>")}</div>` : ""}
      <div class="card section"><div class="card-head"><h2>보유 종목</h2><span class="muted" style="font-size:12.5px">시세 기준 ${esc(ALLMETA.as_of || MK.as_of || "")}</span></div>
        <div class="table-wrap"><table><thead><tr><th>종목</th><th class="r">수량</th><th class="r">평단</th><th class="r">현재가</th><th class="r">평가손익</th><th class="r">오늘</th><th>비중</th></tr></thead><tbody>
        ${P.list.map((p) => `<tr class="link" data-go="#/company/${p.code}"><td><span class="stock-name">${esc(p.name)}</span><span class="code">${p.code}</span>${themeOf(p.code) ? `<div class="muted" style="font-size:11.5px">${esc(themeOf(p.code))}</div>` : ""}</td>
          <td class="r num">${p.qty.toLocaleString("ko-KR")}</td><td class="r num">${won(p.avg)}</td><td class="r num">${won(p.close)}${p.stale ? " *" : ""}</td>
          <td class="r num ${cls(p.pnl)}">${signWon(p.pnl)}<div style="font-size:12px">${pct(p.pnlPct)}</div></td>
          <td class="r num ${cls(p.chg)}">${pct(p.chg, 2)}</td>
          <td><div class="pos52"><div class="bar"><i style="left:${p.weight * 100}%;background:var(--accent)"></i></div><span class="num">${pct(p.weight, 0, false)}</span></div></td></tr>`).join("")}
        </tbody></table></div></div>
      <div class="grid g-main section">
        <div class="card"><div class="card-head"><h2>내 수익률 vs 코스피</h2><span class="muted" style="font-size:12.5px">자동 일지 기준</span></div>${perfChart(series)}</div>
        <div class="card"><div class="card-head"><h2>비중 분석</h2></div>
          <div class="mini-title">테마</div><div class="score-items" style="margin-top:6px">${bars(byTheme)}</div>
          ${bySector.some(([k]) => k !== "기타") ? `<div class="mini-title" style="margin-top:18px">업종</div><div class="score-items" style="margin-top:6px">${bars(bySector.slice(0, 6))}</div>` : ""}</div>
      </div>
      ${watchCard(d)}${myThemesCard(true)}`;
  }
  function watchCard(d) {
    const rows = d.watch.map((w) => { const p = priceOf(w.code); const b = +w.price; return { w, p, ret: b > 0 && isNum(p.close) ? p.close / b - 1 : null }; });
    const rs = rows.map((r) => r.ret).filter(isNum);
    const best = rows.filter((r) => isNum(r.ret)).sort((a, b) => b.ret - a.ret);
    return `<div class="card section"><div class="card-head"><div><h2>관심 종목</h2><div class="muted" style="font-size:12.5px">기업분석에서 ☆를 누르면 그때 현재가가 등록가로 저장돼요</div></div>
        <a class="more" href="#/watch">그룹·메모 보드 →</a>
        ${rs.length ? `<span class="num" style="font-size:13px">평균 <b class="${cls(rs.reduce((a, b) => a + b, 0) / rs.length)}">${pct(rs.reduce((a, b) => a + b, 0) / rs.length, 2)}</b> · 상승 ${rs.filter((x) => x > 0).length}/${rs.length}</span>` : ""}</div>
      ${best.length > 1 ? `<div class="chips" style="margin:0 0 10px"><span class="chip">상승 1위 ${esc(best[0].w.name)} <b class="${cls(best[0].ret)}">${pct(best[0].ret, 1)}</b></span><span class="chip">하락 1위 ${esc(best[best.length - 1].w.name)} <b class="${cls(best[best.length - 1].ret)}">${pct(best[best.length - 1].ret, 1)}</b></span></div>` : ""}
      ${d.watch.length ? `<div class="table-wrap"><table><thead><tr><th>종목</th><th>등록일</th><th class="r">등록가</th><th class="r">현재가</th><th class="r">등록 후 수익률</th><th class="r">오늘</th><th>52주 위치</th></tr></thead><tbody>
        ${rows.map(({ w, p, ret }) => `<tr class="link" data-go="#/company/${w.code}"><td><span class="stock-name">${esc(w.name)}</span><span class="code">${w.code}</span></td>
          <td class="num muted">${esc((w.created_at || "").slice(0, 10))}</td>
          <td class="r num">${+w.price > 0 ? won(+w.price) : "–"}</td><td class="r num"><span class="px" data-px="${w.code}">${won(p.close)}</span></td>
          <td class="r num ${cls(ret)}"><b>${pct(ret, 2)}</b>${isNum(ret) && isNum(p.close) ? `<div style="font-size:11.5px">${ret >= 0 ? "+" : ""}${won(p.close - +w.price)}원</div>` : ""}</td>
          <td class="r num ${cls(p.chg)}">${pct(p.chg, 2)}</td><td>${pos52(p.pos52)}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">아직 관심 종목이 없어요.</div>`}</div>`;
  }
  function perfChart(series) {
    if (series.length < 2) return `<div class="empty">자동 일지가 2일 이상 쌓이면 그래프가 그려져요.<br>일지는 평일 장 마감 후(16:20) 자동으로 기록됩니다.</div>`;
    let k = 1;
    const pts = series.map((j, i) => {
      if (i > 0 && isNum(j.kospi_ret)) k *= 1 + j.kospi_ret;
      return { d: j.date, me: isNum(j.cum_ret) ? j.cum_ret : 0, ks: k - 1 };
    });
    const W = 640, H = 200, P = { l: 8, r: 52, t: 10, b: 24 };
    const vals = pts.flatMap((p) => [p.me, p.ks]);
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    const pad = (hi - lo) * 0.1 || 0.01; lo -= pad; hi += pad;
    const x = (i) => P.l + (i / (pts.length - 1)) * (W - P.l - P.r);
    const y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
    const line = (key) => pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join("");
    const last = pts[pts.length - 1];
    return `<div class="legend"><span><i style="background:var(--accent)"></i>내 수익률 <b class="num">${pct(last.me)}</b></span><span><i style="background:var(--ink-3)"></i>코스피 <b class="num">${pct(last.ks)}</b></span></div>
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">
        <line x1="${P.l}" x2="${W - P.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)"/>
        <text x="${W - P.r + 8}" y="${y(0) + 4}" font-size="11" fill="var(--ink-3)">0%</text>
        <path d="${line("ks")}" fill="none" stroke="var(--ink-3)" stroke-width="2" stroke-dasharray="4 3"/>
        <path d="${line("me")}" fill="none" stroke="var(--accent)" stroke-width="2"/>
        <text x="${P.l}" y="${H - 6}" font-size="11" fill="var(--ink-3)">${pts[0].d.slice(5)}</text>
        <text x="${W - P.r}" y="${H - 6}" font-size="11" fill="var(--ink-3)" text-anchor="end">${last.d.slice(5)}</text>
      </svg>`;
  }

  const REASONS = ["실적", "테마·모멘텀", "차트", "뉴스·이슈", "가치(저평가)", "분할매수", "손절", "익절", "기타"];
  function pageTrades(d) {
    const byDate = {};
    d.trades.forEach((t) => (byDate[t.trade_date] ||= []).push(t));
    return `${Object.keys(byDate).length ? Object.entries(byDate).map(([date, ts]) => `<div class="card section">
        <div class="card-head"><h2 class="num">${date}</h2><span class="muted" style="font-size:13px">${ts.length}건</span></div>
        ${ts.map((t) => { const now = priceOf(t.code).close; const after = isNum(now) && +t.price ? now / +t.price - 1 : null; return `<div class="trade-row">
          <span class="badge ${t.side === "buy" ? "pos" : "neg"}">${t.side === "buy" ? "매수" : "매도"}</span>
          <div class="tr-main"><a href="#/company/${t.code}" class="stock-name">${esc(t.name)}</a> <span class="num">${(+t.qty).toLocaleString("ko-KR")}주 × ${won(+t.price)}원</span> <span class="muted num">= ${bigWon(+t.qty * +t.price)}</span>
            ${t.reason ? `<span class="badge">${esc(t.reason)}</span>` : ""}
            ${t.memo ? `<div class="sub tr-memo">${esc(t.memo)}</div>` : ""}</div>
          <div class="tr-side num" title="기록 이후 현재가 변화">${after !== null ? `이후 <span class="${cls(after)}">${pct(after)}</span>` : ""}</div>
          <div class="tr-act"><button class="link-btn" data-edit="${t.id}">수정</button><button class="link-btn danger" data-del="${t.id}">삭제</button></div>
        </div>`; }).join("")}</div>`).join("")
      : `<div class="empty section">아직 매매 기록이 없어요. 오른쪽 위 <b>+ 매매 기록</b>으로 시작하세요.</div>`}`;
  }

  function pageJournal(d) {
    if (!d.journal.length) return `<div class="empty section" style="padding:40px 16px"><b style="color:var(--ink)">자동 일지는 장 마감 후 매일 쌓여요</b><br>매매 기록이 있으면 평일 16:20에 그날의 평가금액, 수익, 급등락, 뉴스를 자동으로 정리합니다.</div>`;
    return d.journal.map((j) => {
      const movers = [...(j.positions || [])].sort((a, b) => Math.abs(b.chg || 0) - Math.abs(a.chg || 0)).slice(0, 3);
      const ev = j.events || [];
      const icon = { move: "⚡", high: "🔺", low: "🔻", news: "📰", trade: "✍️" };
      return `<div class="card section journal-day">
        <div class="card-head"><div><h2 class="num">${j.date} <span class="muted" style="font-size:13px;font-weight:600">${["일", "월", "화", "수", "목", "금", "토"][new Date(j.date + "T00:00:00+09:00").getDay()]}요일</span></h2></div>
          <div class="num" style="text-align:right"><b class="${cls(j.day_pnl)}">${signWon(+j.day_pnl)}</b> <span class="${cls(j.day_ret)}">(${pct(j.day_ret, 2)})</span><div class="muted" style="font-size:12px">코스피 ${pct(j.kospi_ret, 2)} · 평가 ${bigWon(+j.total_value)} · 누적 ${pct(j.cum_ret)}</div></div></div>
        ${movers.length ? `<div class="chips" style="margin-bottom:10px">${movers.map((p) => `<a class="chip" href="#/company/${p.code}">${esc(p.name)} <span class="${cls(p.chg)}">${pct(p.chg, 1)}</span></a>`).join("")}</div>` : ""}
        ${ev.length ? `<ul class="events">${ev.map((e) => posLocked(e.impact) ? `<li><span>${icon[e.type] || "•"}</span>${posLockHTML(e.impact)} ${impactBadge(e.impact)}</li>` : `<li><span>${icon[e.type] || "•"}</span>${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.text)}</a>` : esc(e.text)}${e.impact ? " " + impactBadge(e.impact) : ""}</li>`).join("")}</ul>` : `<div class="muted" style="font-size:13px">특별한 이벤트 없음</div>`}
        <div class="note-box"><textarea data-note="${j.date}" placeholder="오늘의 한 줄 회고 (예: 반도체 비중 줄일지 고민)">${esc(j.note || "")}</textarea><button class="btn sm" data-savenote="${j.date}">메모 저장</button></div>
      </div>`;
    }).join("");
  }

  function openTradeForm(t) {
    closeModal();
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const m = document.createElement("div");
    m.className = "modal-bg";
    m.innerHTML = `<div class="modal"><button class="modal-x" aria-label="닫기">×</button>
      <h2>${t ? "매매 기록 수정" : "매매 기록"}</h2>
      <form id="tform" class="form" style="margin-top:14px">
        <div class="seg">${["buy", "sell"].map((s) => `<label class="${(t?.side || "buy") === s ? "on" : ""}"><input type="radio" name="side" value="${s}" ${(t?.side || "buy") === s ? "checked" : ""}>${s === "buy" ? "매수" : "매도"}</label>`).join("")}</div>
        <label>종목${searchBox("tq", t?.name || "").replace('type="search"', 'type="search" data-pick="1"' + (t ? ` data-code="${t.code}"` : ""))}</label>
        <div class="grid g2" style="gap:10px"><label>날짜<input name="date" type="date" value="${t?.trade_date || today}" required></label><label>수량(주)<input name="qty" type="number" min="0" step="any" value="${t?.qty ?? ""}" required></label></div>
        <div class="grid g2" style="gap:10px"><label>단가(원)<input name="price" type="number" min="0" step="any" value="${t?.price ?? ""}" required></label><label>수수료·세금(원)<input name="fee" type="number" min="0" step="any" value="${t?.fee ?? 0}"></label></div>
        <label>이유<select name="reason"><option value="">선택 안 함</option>${REASONS.map((r) => `<option ${t?.reason === r ? "selected" : ""}>${r}</option>`).join("")}</select></label>
        <label>메모<textarea name="memo" rows="3" placeholder="왜 샀는지/팔았는지, 목표가·손절가 등">${esc(t?.memo || "")}</textarea></label>
        <div class="form-msg"></div>
        <button class="btn primary" type="submit" style="width:100%;justify-content:center">저장</button>
      </form></div>`;
    document.body.appendChild(m);
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest(".modal-x")) closeModal(); });
    m.querySelectorAll(".seg input").forEach((r) => r.addEventListener("change", () => m.querySelectorAll(".seg label").forEach((l) => l.classList.toggle("on", l.querySelector("input").checked))));
    wireSearch("tq");
    const q = m.querySelector("#tq");
    q.addEventListener("picked", (e) => { const p = priceOf(e.detail); const pf = m.querySelector("[name=price]"); if (!pf.value && isNum(p.close)) pf.value = p.close; });
    m.querySelector("#tform").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), out = m.querySelector(".form-msg");
      const code = q.dataset.code;
      if (!code || !LMAP[code]) { out.textContent = "종목을 목록에서 선택해 주세요."; return; }
      const row = { code, name: LMAP[code][0], side: fd.get("side"), trade_date: fd.get("date"), qty: +fd.get("qty"), price: +fd.get("price"), fee: +(fd.get("fee") || 0), reason: fd.get("reason") || null, memo: fd.get("memo") || null };
      if (!(row.qty > 0)) { out.textContent = "수량을 확인해 주세요."; return; }
      if (row.side === "sell") {
        const held = portfolio((MYCACHE?.trades || []).filter((x) => x.id !== t?.id)).list.find((p) => p.code === code)?.qty || 0;
        if (row.qty > held + 1e-9) { out.textContent = `보유 수량(${held}주)보다 많이 팔 수 없어요.`; return; }
      }
      out.textContent = "저장 중…";
      const r = t ? await SB.from("trades").update(row).eq("id", t.id) : await SB.from("trades").insert(row);
      if (r.error) { out.textContent = r.error.message; return; }
      closeModal();
      await loadMine(true);
      if (!location.hash.startsWith("#/my")) location.hash = "#/my/trades"; else rerender();
    });
  }

  function wireMy() {
    document.querySelectorAll("[data-auth]").forEach((b) => b.addEventListener("click", () => openAuth(b.dataset.auth)));
    document.querySelectorAll("[data-newtrade]").forEach((b) => b.addEventListener("click", () => openTradeForm()));
    document.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => openTradeForm(MYCACHE.trades.find((t) => t.id === b.dataset.edit))));
    document.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "정말 삭제?"; setTimeout(() => { b.dataset.confirm = ""; b.textContent = "삭제"; }, 3000); return; }
      const r = await SB.from("trades").delete().eq("id", b.dataset.del);
      if (!r.error) { await loadMine(true); rerender(); }
    }));
    document.querySelectorAll("[data-savenote]").forEach((b) => b.addEventListener("click", async () => {
      const d = b.dataset.savenote, note = document.querySelector(`[data-note="${d}"]`).value;
      b.textContent = "저장 중…";
      const r = await SB.from("journal").update({ note }).eq("date", d).eq("user_id", USER.id);
      b.textContent = r.error ? "실패" : "저장됨 ✓";
      if (!r.error) { const j = MYCACHE.journal.find((x) => x.date === d); if (j) j.note = note; }
      setTimeout(() => (b.textContent = "메모 저장"), 1500);
    }));
  }
  // 관심 종목 넣기/빼기 → 바뀐 뒤 상태(true=관심) 돌려줌, 실패하면 null
  async function toggleWatch(code, name) {
    if (!USER || !CAN_SEE()) {
      // 로그인 전에도 이 기기(localStorage)에 관심종목을 담아 둘 수 있어요 — 관심종목 보드(#/watch)에서 그대로 보임
      const arr = loadLocalWatch(), on = arr.some((w) => w.code === code);
      if (on) saveLocalWatch(arr.filter((w) => w.code !== code));
      else { const px = priceOf(code).close; arr.unshift({ code, name: name || nameOf(code), price: isNum(px) ? px : null, created_at: new Date().toISOString() }); saveLocalWatch(arr); }
      if (!on) alertBox(`관심 종목에 추가했어요 · 등록가 ${won(priceOf(code).close)}원 (이 기기에 저장)`);
      renderDock();
      return !on;
    }
    try { await loadMine(); } catch { alertBox("관심 종목을 불러오지 못했어요"); return null; }
    const on = MYCACHE.watch.some((w) => w.code === code);
    let r;
    if (on) r = await SB.from("watchlist").delete().eq("code", code).eq("user_id", USER.id);
    else {
      const price = priceOf(code).close;
      r = await SB.from("watchlist").insert({ code, name, price: isNum(price) ? price : null });
      if (r.error && /price/.test(r.error.message || "")) r = await SB.from("watchlist").insert({ code, name }); // DB 업데이트 전
    }
    if (r.error) { alertBox("저장하지 못했어요: " + (r.error.message || "")); return null; }
    await loadMine(true);
    if (!on) alertBox(`관심 종목에 추가했어요 · 등록가 ${won(priceOf(code).close)}원`);
    renderDock();
    return !on;
  }
  async function toggleStar(btn) {
    const on = await toggleWatch(btn.dataset.code, btn.dataset.name);
    if (on !== null) btn.textContent = on ? "★ 관심" : "☆ 관심 추가";
  }
  // 예전에 등록해 등록가가 비어 있는 관심 종목: 등록일 종가로 한 번 채워 넣기
  async function backfillWatchPrice(list) {
    for (const w of (list || []).filter((x) => !("price" in x) ? false : x.price === null)) {
      const c = await getJSON(`companies/${w.code}.json`);
      const day = (w.created_at || "").slice(0, 10);
      const h = (c?.history || c?.history_w || []).filter((r) => r[0] <= day);
      const px = h.length ? h[h.length - 1][1] : null;
      if (!isNum(px)) continue;
      const r = await SB.from("watchlist").update({ price: px }).eq("code", w.code).eq("user_id", USER.id);
      if (!r.error) w.price = px;
    }
  }
  // 관심 테마(섹터) 등록 · 해제 — 등록 시점 소속 종목 종가를 함께 저장해 등록 후 수익률 계산
  async function toggleTheme(btn) {
    if (!USER) { openAuth("login"); return; }
    await loadMine();
    if (!MYCACHE.themesReady) { alertBox("관심 테마 저장소가 아직 준비되지 않았어요 (Supabase 업데이트 필요)."); return; }
    const { kind, no, name } = btn.dataset;
    const on = MYCACHE.themes.some((t) => t.kind === kind && String(t.no) === String(no));
    let r;
    if (on) r = await SB.from("my_themes").delete().eq("kind", kind).eq("no", String(no)).eq("user_id", USER.id);
    else {
      const g = findGroup(kind, no);
      const base = {};
      (g?.codes || []).forEach((c) => { if (isNum(ALL[c]?.close)) base[c] = ALL[c].close; });
      r = await SB.from("my_themes").insert({ kind, no: String(no), name, base });
    }
    if (r.error) { alertBox("저장하지 못했어요: " + r.error.message); return; }
    await loadMine(true);
    btn.textContent = on ? "☆ 관심 테마 추가" : "★ 관심 테마";
    if (!on) alertBox(`관심 테마에 추가했어요 · 오늘부터 수익률을 계산해요`);
  }
  // 관심 테마 등록 후 수익률 = 소속 종목 (현재가 ÷ 등록 시 종가 − 1) 평균
  function themeSince(t) {
    const rs = Object.entries(t.base || {}).map(([c, b]) => (isNum(ALL[c]?.close) && b > 0 ? ALL[c].close / b - 1 : null)).filter(isNum);
    return rs.length ? { ret: rs.reduce((a, b) => a + b, 0) / rs.length, up: rs.filter((x) => x > 0).length, n: rs.length } : null;
  }
  // 관심 테마 관심도 = 50 + (테마 1개월 - 코스피 1개월)×100 + (테마 3개월 - 코스피 3개월)×50  (추천 테마 랭킹과 같은 계산)
  function groupScore(g) {
    const avg = (k) => { const v = (g.codes || []).map((c) => ALL[c]?.[k]).filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const a1 = avg("r1m"), a3 = avg("r3m"), k1 = MK.kospi?.r1m, k3 = MK.kospi?.r3m;
    if (!isNum(a1) || !isNum(a3)) return { score: null, verdict: "확인 필요" };
    const b1 = isNum(k1) ? a1 - k1 : a1, b3 = isNum(k3) ? a3 - k3 : a3;
    const score = Math.max(0, Math.min(100, Math.round(50 + b1 * 100 + b3 * 50)));
    const verdict = score >= 70 ? "시장 압도" : score >= 58 ? "시장보다 강함" : score >= 45 ? "시장 수준" : score >= 33 ? "시장보다 약함" : "크게 약함";
    return { score, verdict, a1, a3 };
  }
  // 관심 테마 랭킹 (점수·시장 수준은 관리자가 열어준 회원만)
  function myThemeRanking(rows) {
    if (!rows.length) return "";
    const open = CAN_POS();
    // 가린 상태에서는 순서로도 점수가 드러나지 않게 등록 순서 그대로
    const list = rows.map((r) => ({ ...r, gs: open ? groupScore(r.g) : {} }));
    if (open) list.sort((a, b) => (b.gs.score ?? -1) - (a.gs.score ?? -1));
    return `<div class="my-rank"><div class="mini-title" style="margin:14px 0 4px">관심 테마 랭킹 <span class="muted">코스피 대비 1·3개월 · 50 = 기준선</span></div>
      ${list.map((r, i) => `<div class="rank-row" data-go="#/sectors/${r.t.kind}/${r.t.no}">
        <div class="rk num">${open ? i + 1 : "–"}</div>
        <div class="nm">${esc(r.t.name)}</div>
        ${open ? `<div class="track"><div class="fill" style="width:${r.gs.score ?? 0}%"></div><div class="mid"></div></div>
        <div class="sc num">${r.gs.score ?? "–"}</div><div>${verdictBadge(r.gs.verdict)}</div>`
        : `<div class="track locked-track"><span class="pos-lock">점수·시장 수준 가림 · 관리자에게 문의하세요</span></div><div class="sc num">–</div><div><span class="badge">회원 전용</span></div>`}
      </div>`).join("")}</div>`;
  }
  function myThemesCard(compact) {
    if (!SB) return "";
    if (!USER) return `<div class="card section"><div class="card-head"><h2>내 관심 테마</h2></div><div class="empty">로그인하면 섹터를 ☆로 등록하고 등록 후 수익률을 볼 수 있어요. <button class="btn sm primary" data-login>로그인</button></div></div>`;
    const ts = MYCACHE?.themes || [];
    const rows = ts.map((t) => ({ t, g: allGroups().find((x) => x.kind === t.kind && String(x.no) === String(t.no)) || findGroup(t.kind, t.no) || {}, s: themeSince(t) }));
    return `<div class="card section"><div class="card-head"><div><h2>내 관심 테마</h2><div class="muted" style="font-size:12.5px">섹터 화면에서 ☆를 눌러 추가 · 등록 후 수익률 = 소속 종목 평균</div></div><a class="more" href="#/sectors">섹터 찾기 →</a></div>
      ${MYCACHE && !MYCACHE.themesReady ? `<div class="empty">관심 테마 저장소 준비 중이에요 (Supabase 업데이트 후 사용 가능).</div>` : rows.length ? `<div class="table-wrap"><table><thead><tr><th>테마</th><th>등록일</th><th class="r">등록 후</th><th class="r">오늘</th><th class="r">1주</th>${compact ? "" : `<th class="r">1개월</th><th>최근 뉴스</th>`}</tr></thead><tbody>
        ${rows.map(({ t, g, s }) => `<tr class="link" data-go="#/sectors/${t.kind}/${t.no}"><td><span class="stock-name">${esc(t.name)}</span> <span class="badge">${t.kind === "theme" ? "테마" : "업종"}</span>${s ? `<div class="muted" style="font-size:11.5px">${s.up}/${s.n}종목 상승</div>` : ""}</td>
          <td class="num muted">${esc((t.created_at || "").slice(0, 10))}</td>
          <td class="r num ${cls(s?.ret)}"><b>${pct(s?.ret, 2)}</b></td>
          <td class="r num ${cls(g.chg)}">${pct(g.chg, 2)}</td><td class="r num ${cls(g.r1w)}">${pct(g.r1w)}</td>
          ${compact ? "" : `<td class="r num ${cls(g.r1m)}">${pct(g.r1m)}</td><td>${sentBar(gnewsOf(t.kind, t.no))}</td>`}</tr>`).join("")}
      </tbody></table></div>${compact ? "" : myThemeRanking(rows.filter((r) => r.g && r.g.codes))}` : `<div class="empty">아직 관심 테마가 없어요. <a href="#/sectors" style="color:var(--accent-ink)">섹터 검색기</a>에서 ☆를 눌러 추가하세요.</div>`}</div>`;
  }

  // ------------------------------------------------------------ 알람 (회원은 읽고 지우기만)
  const NICON = { notice: "공지", approval: "승인", move: "급등", high: "상승", news: "뉴스", perm: "권한", signal: "신호", diamond: "다이아" };
  // ---------- 눌림목 알림 (관리자가 켜 준 회원) — 휴대폰 푸시 켜기 + 오늘 후보
  const CAN_SIGNAL = () => !!(PROFILE && PROFILE.status === "approved" && (PROFILE.can_signal || PROFILE.is_admin));
  let PUSH_STATE = "unknown", SIGNAL_CAND = null;
  const b64u8 = (b) => { const p = "=".repeat((4 - (b.length % 4)) % 4), r = atob((b + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))); };
  async function pushStatus() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return (PUSH_STATE = "unsupported");
    if (Notification.permission === "denied") return (PUSH_STATE = "denied");
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    return (PUSH_STATE = sub ? "on" : "off");
  }
  async function pushOn() {
    if ((await pushStatus()) === "unsupported") return alertBox(/iPhone|iPad/.test(navigator.userAgent) ? "아이폰은 Safari 공유 버튼 → '홈 화면에 추가' 한 K-Market 앱에서 켜 주세요." : "이 브라우저는 휴대폰 알림을 지원하지 않아요.");
    if ((await Notification.requestPermission()) !== "granted") return alertBox("알림을 허용해야 받을 수 있어요. 브라우저 설정에서 알림을 허용해 주세요.");
    const k = await SB.from("app_public").select("val").eq("id", "vapid_public").maybeSingle();
    if (!k.data?.val) return alertBox("알림 서버를 준비 중이에요. 잠시 뒤 다시 눌러 주세요.");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u8(k.data.val) }));
    const j = sub.toJSON();
    const r = await SB.from("push_subs").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, label: DEVICE_KIND });
    if (r.error) return alertBox("알림 등록에 실패했어요: " + r.error.message);
    PUSH_STATE = "on"; alertBox("이 기기에서 눌림목 알림을 받아요"); rerender();
  }
  async function pushOff() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    if (sub) { await SB.from("push_subs").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
    PUSH_STATE = "off"; rerender();
  }
  function signalCard() {
    if (!CAN_SIGNAL()) return "";
    if (PUSH_STATE === "unknown") pushStatus().then(rerender);
    if (SIGNAL_CAND === null) { SIGNAL_CAND = []; SB.from("signal_cand").select("code,name,base,trend,inside,alerted_date").order("name").then((r) => { if (!r.error) { SIGNAL_CAND = r.data; rerender(); } }); }
    const st = { on: "이 기기에서 받는 중", off: "꺼져 있음", denied: "브라우저에서 알림이 막혀 있어요", unsupported: "이 브라우저는 지원 안 함", unknown: "확인 중…" }[PUSH_STATE];
    return `<div class="card section signal-card"><div class="card-head"><div><h2>실시간 신호 알림</h2><div class="muted" style="font-size:12.5px">눌림목(60분봉 골든크로스 뒤 5선→10선 눌림) · 5분봉 다이아몬드(봉 거래대금 90억↑ · +2%↑ · 거래량 2배↑) · 평일 09:00~15:30 · 참고용 정보</div></div>
        ${PUSH_STATE === "on" ? `<button class="btn sm" id="push-off">끄기</button>` : `<button class="btn primary sm" id="push-on">휴대폰 알림 켜기</button>`}</div>
      <p class="muted" style="font-size:12.5px;margin:0 0 8px">상태: <b>${st}</b>${/iPhone|iPad/.test(navigator.userAgent) ? " · 아이폰은 '홈 화면에 추가'한 앱에서만 받을 수 있어요" : ""}</p>
      ${SIGNAL_CAND?.length ? `<div class="chips">${SIGNAL_CAND.map((c) => `<a class="chip ${c.alerted_date ? "on" : ""}" href="#/company/${c.code}" title="기준봉 ${esc(c.base?.date || "")} · ${esc(c.trend || "")}">${esc(c.name)}${c.inside ? " ●" : ""}</a>`).join("")}</div>
        <div class="muted" style="font-size:11.5px;margin-top:6px">오늘 지켜보는 후보 ${SIGNAL_CAND.length}종목 · ● 지금 구간 안 · 진하게 = 오늘 알림 보냄 · 매일 16:05 갱신</div>` : `<div class="muted" style="font-size:12.5px">후보는 평일 16:05에 정해져요.</div>`}</div>`;
  }
  function pageAlerts() {
    const html = `<div class="page-head"><div><h1>알람</h1><p class="lede">관리자 공지와 관심종목 알람이 여기 쌓여요. 다 본 알람은 지울 수 있어요.</p></div>
      ${NOTIF.length ? `<button class="btn" id="al-clear">모두 지우기</button>` : ""}</div>
      <div class="btn-row" style="margin:-6px 0 14px"><a class="btn sm" href="#/history">5분봉 알림 내역 →</a><a class="btn sm" href="#/watch">관심종목 보드 →</a></div>
      ${CAN_SIGNAL() ? `<a class="card section" href="#/purple" style="display:block"><b>보라봉 보기 →</b> <span class="muted" style="font-size:12.5px">20봉 안 보라봉 종목 · 매일 16:05 갱신</span></a>` : ""}
      ${!PROFILE_OK ? `<div class="empty">알람 저장소 준비 중이에요.</div>` : NOTIF.length ? `<div class="alist">${NOTIF.map((n) => `<div class="card aitem ${n.created_at > seenAt() ? "new" : ""}">
        <span class="aic">${NICON[n.kind] || "알람"}</span>
        <div class="abody">${n.link ? `<a href="${esc(n.link)}" ${/^https?:/.test(n.link) ? 'target="_blank" rel="noopener"' : ""}><b>${esc(n.title)}</b></a>` : `<b>${esc(n.title)}</b>`}
          ${n.body ? `<p>${esc(n.body)}</p>` : ""}<span class="muted num">${esc(new Date(n.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }))}</span></div>
        <button class="ax" data-del="${n.id}" aria-label="지우기">✕</button></div>`).join("")}</div>` : `<div class="empty">새 알람이 없어요.</div>`}`;
    try { if (NOTIF[0]) localStorage.setItem("km_seen_" + USER.id, NOTIF[0].created_at); } catch {}
    setTimeout(renderAuthButton, 0);
    return html;
  }
  function wireAlerts() {
    document.getElementById("push-on")?.addEventListener("click", (e) => { e.target.disabled = true; pushOn().finally(() => { e.target.disabled = false; }); });
    document.getElementById("push-off")?.addEventListener("click", () => pushOff());
    document.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      const r = await SB.from("notifications").delete().eq("id", b.dataset.del);
      if (r.error) { alertBox("지우지 못했어요"); b.disabled = false; return; }
      NOTIF = NOTIF.filter((n) => String(n.id) !== b.dataset.del); rerender();
    }));
    document.getElementById("al-clear")?.addEventListener("click", async () => {
      if (!confirm("알람을 모두 지울까요?")) return;
      const r = await SB.from("notifications").delete().eq("user_id", USER.id);
      if (!r.error) { NOTIF = []; rerender(); }
    });
  }
  async function sendNotif(userIds, kind, title, body, link) {
    if (!userIds.length) return { error: null };
    return SB.from("notifications").insert(userIds.map((u) => ({ user_id: u, kind, title, body: body || null, link: link || null })));
  }


  // ------------------------------------------------------------ 신호 모음 (실시간 신호 알림 허용 회원 + 관리자)
  // 눌림목 · 💎 5분봉 다이아몬드 · 🥇 황금 다이아몬드(일봉)를 날짜·종류별로 정리. 휴대폰엔 "모였어요" 요약만 와요
  const SIG_KIND = { diamond: ["", "5분봉 다이아몬드"], pullback: ["", "눌림목"], golden: ["", "황금 다이아몬드"] };
  let SIGNALS = null, SIG_AT = 0;
  async function loadSignals(force) {
    if (!force && SIGNALS && Date.now() - SIG_AT < 60_000) return;
    const since = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
    const r = await SB.from("signals").select("date,at,kind,code,name,price,info").gte("date", since).order("at", { ascending: false }).limit(1000);
    if (!r.error) { SIGNALS = r.data; SIG_AT = Date.now(); }
    else if (!SIGNALS) SIGNALS = [];
  }
  function sigDesc(x) {
    const i = x.info || {}, b = i.base || {};
    if (x.kind === "diamond") return `${esc(i.bar || "")}봉 <b class="up">+${i.rise}%</b> · 거래대금 ${i.amt}억 · 직전 봉 ${i.x}배`;
    if (x.kind === "pullback") return `60분봉 5·10선 ${won(i.lo)}~${won(i.hi)} · 기준봉 ${esc(String(b.date || "").slice(5).replace("-", "/"))} 고가 +${b.high_pct ?? "?"}% · ${esc(i.trend || "")}`;
    if (x.kind === "golden") return `기준봉 ${esc(i.base || "")} (거래량 평소의 ${i.vbase}배) → 눌림 ${esc(i.pull || "")} → 5일 고가 돌파`;
    return "";
  }

  // ---------- 🟣 보라봉 통합검색기 (매일 16:05 저장된 최근 60거래일 보라봉을 기간·기준으로 걸러 봄)
  let PURPLE = null;
  const PURPLE_DEF = { win: 20, high: 15, body: 9, range: 15, amt: 500 };
  const purpleOpt = () => { try { return { ...PURPLE_DEF, ...JSON.parse(localStorage.getItem("km-purple") || "{}") }; } catch { return { ...PURPLE_DEF }; } };
  async function loadPurple() {
    const c = window.KM_CONFIG?.supabase;
    if (!c?.url || !TOKEN) { PURPLE = false; return; }
    try {
      const r = await fetch(`${c.url}/rest/v1/member_data?id=eq.purple&select=data`, { headers: { apikey: c.anonKey, Authorization: `Bearer ${TOKEN}` }, cache: "no-store" });
      if (r.ok) PURPLE = (await r.json())[0]?.data || { events: [] };
    } catch { /* 다음에 다시 */ }
  }
  function purpleBody() {
    if (PURPLE === null) { PURPLE = false; loadPurple().then(rerender); }
    if (!PURPLE) return `<div class="empty">불러오는 중…</div>`;
    const o = purpleOpt();
    const ev = (PURPLE.events || []).filter((e) => e.ago !== null && e.ago < o.win && e.high_pct >= o.high && e.body_pct >= o.body && e.range_pct >= o.range && e.amt >= o.amt * 1e8);
    const by = {};
    for (const e of ev) (by[e.code] ||= []).push(e);
    const rows = Object.values(by).map((es) => { const last = es.reduce((a, b) => (b.date > a.date ? b : a)); return { last, n: es.length }; }).sort((a, b) => a.last.ago - b.last.ago || b.last.amt - a.last.amt);
    const inp = (k, l, w = 54) => `<label style="font-size:12.5px">${l} <input data-pk="${k}" type="number" value="${o[k]}" style="width:${w}px"></label>`;
    return `<div class="purple-opt" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:10px">
        <span style="font-size:12.5px">기간 ${[5, 10, 20, 60].map((w) => `<a class="chip ${o.win === w ? "on" : ""}" data-pwin="${w}" href="javascript:void 0">${w}일</a>`).join(" ")}</span>
        ${inp("high", "고가(기준가 대비) %")} ${inp("body", "몸통(시가→종가) %")} ${inp("range", "폭(저가→고가) %")} ${inp("amt", "거래대금 억", 70)}
        <a class="chip" data-preset href="javascript:void 0">기본값</a></div>
      ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>종목</th><th>최근 보라봉</th><th class="r">경과</th><th class="r">횟수</th><th class="r">거래대금</th><th class="r">시가</th><th class="r">고가</th><th class="r">저가</th><th class="r">종가</th><th class="r">지금</th><th class="r">보라봉 종가 대비</th></tr></thead><tbody>
        ${rows.map(({ last: e, n }) => { const q = ALL[e.code] || {}, now = isNum(q.close) ? q.close : e.last_close, d = now / e.c - 1;
          return `<tr class="link" data-go="#/company/${e.code}"><td>${logoMark(e.code, e.name)}<span class="stock-name">${esc(e.name)}</span></td>
          <td class="num">${esc(e.date.slice(5).replace("-", "/"))}</td><td class="r num">${e.ago === 0 ? "오늘" : e.ago + "일 전"}</td><td class="r num">${n}회</td>
          <td class="r num">${won(e.amt / 1e8)}억</td><td class="r num">${won(e.o)}</td><td class="r num up">${won(e.h)}</td><td class="r num">${won(e.l)}</td><td class="r num">${won(e.c)}</td>
          <td class="r num">${won(now)}</td><td class="r num ${cls(d)}"><b>${pct(d, 1)}</b></td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">조건에 맞는 보라봉이 없어요.</div>`}
      <p class="muted" style="font-size:12px;margin-top:8px">보라봉 = 같은 날 4가지 모두: 고가가 기준가(권리락 반영) 대비 +${o.high}% · 종가가 시가 대비 +${o.body}% · 고가가 저가 대비 +${o.range}% · 거래대금 ${won(o.amt)}억 이상(증권사 실제 값).
        ${esc(String(PURPLE.updated_at || "").replace("T", " ").slice(0, 16))} 기준${PURPLE.confirmed === false ? " · 마지막 날은 장중 미완성 봉" : ""} · 매일 16:05 갱신 · 종목당 한 줄(가장 최근 보라봉)</p>`;
  }
  function wirePurple() {
    const save = (o) => { try { localStorage.setItem("km-purple", JSON.stringify(o)); } catch { /* 저장 안 돼도 이번 화면은 적용 */ } rerender(); };
    document.querySelectorAll("[data-pwin]").forEach((a) => a.addEventListener("click", () => save({ ...purpleOpt(), win: +a.dataset.pwin })));
    document.querySelectorAll("[data-pk]").forEach((i) => i.addEventListener("change", () => save({ ...purpleOpt(), [i.dataset.pk]: +i.value || 0 })));
    document.querySelector("[data-preset]")?.addEventListener("click", () => save({ ...PURPLE_DEF }));
  }

  // ------------------------------------------------------------ 🟡🟣 신호 카드 (황금봉 · 보라봉 공통 모양)
  // 토스증권처럼 한 줄에 [로고 · 종목명 · 신호 배지 · 포착 이유 1줄 · 오른쪽 지금 가격]
  const SIG_TF = { d: "일봉", 60: "60분", 5: "5분" };
  const sigBadge = (tf) => (tf === "p" ? `<span class="sbadge purple">보라봉</span>`
    : `<span class="sbadge gold">${SIG_TF[tf] || ""} 황금봉</span>`);
  const agoTag = (d) => (d === null || d === undefined ? "" : d === 0 ? "오늘" : d === 1 ? "어제" : `${d}일 전`);
  // 태그는 문자열 또는 { t: 글자, k: 클래스 } — 앞은 기본 톤, 뒤는 강조 종류
  const sigTag = (t) => (typeof t === "string" ? (t ? `<span class="sig-tag">${esc(t)}</span>` : "")
    : (t && t.t ? `<span class="sig-tag ${t.k || ""}">${esc(t.t)}</span>` : ""));
  function sigRow({ code, name, tf, why, price, chg, tags = [] }) {
    return `<a class="sig-row" href="#/company/${code}">
      ${logoMark(code, name)}
      <div class="sig-b">
        <div class="sig-t"><b>${esc(name)}</b>${sigBadge(tf)}${tags.filter(Boolean).map(sigTag).join("")}</div>
        <div class="sig-w">${why}</div>
      </div>
      <div class="sig-r" title="신호 봉 종가 대비 지금"><b class="num">${price}</b><span class="num ${chg?.[1] || "muted"}">${chg?.[0] || ""}</span></div>
    </a>`;
  }

  // ------------------------------------------------------------ 🟡 황금봉 (키움 수식 · 2026-12-16 → 5분봉 확정 수식 2026-12-30 v58)
  // 일봉  V > V(1)×6.0 and C > O×1.05     → 거래량 6배 넘게 터지고 +5% 이상 오른 날
  // 60분  V > V(1)×3.0 and C > O×1.02     → 거래량 3배 넘게 터지고 +2% 이상 오른 봉
  // 5분 (확정)  B = ((L+H+O+C)/4×V)/1e8 > 90 and C > O×1.02 and V > V(1)×2 and C <= O×1.10
  //             → 거래대금 90억 초과 · +2% 초과 ~ +10% 이하 · 전 봉의 2배 초과 (golden.json 의 hit5 / amt5_b)
  // 자료: 로그인 회원은 Supabase member_data 'golden'(장중 15분마다), 아니면 data/golden.json(장 마감 스냅샷)
  // 1순위 필터 (2026-12-25) — golden.json 줄의 excl·warn·day_amt·amt1000·hi52_flag 를 읽고,
  //   아직 그 필드가 없는 옛 자료는 같은 뜻을 화면에 있는 자료(WARNS·ALL)로 대신 계산한다.
  const GOLD_WARN_EXCL = ["관리종목", "거래정지", "단기과열", "투자경고", "투자위험"];
  const GOLD_AMT1000 = 1000e8, GOLD_HI52_BREAK = 0.995, GOLD_HI52_NEAR = 0.95;
  const GOLD_SPAC_RE = /스팩|SPAC/i;
  const goldWarns = (h) => (Array.isArray(h.warn) ? h.warn : (WARNS[h.code] || []));
  const goldExcl = (h) => {
    if (Array.isArray(h.excl)) return h.excl;
    const out = goldWarns(h).filter((w) => GOLD_WARN_EXCL.includes(w));
    if (h.spac === true || GOLD_SPAC_RE.test(h.name || "")) out.push("스팩");
    if (h.jeomsang === true) out.push("점상");
    return out;
  };
  const goldMeta = (h) => {
    const q = ALL[h.code] || {};
    const dayAmt = isNum(h.day_amt) ? h.day_amt : (isNum(q.amount) ? q.amount : null);
    const pos = isNum(h.pos52) ? h.pos52 : (isNum(q.pos52) ? q.pos52 : null);
    const hi = isNum(h.hi52) ? h.hi52 : (isNum(q.hi52) ? q.hi52 : null);
    const close = isNum(q.close) ? q.close : null;
    let flag = null;
    if ("hi52_flag" in h) flag = h.hi52_flag || null;
    else if ((pos != null && pos >= GOLD_HI52_BREAK) || (close != null && hi != null && close >= hi)) flag = "break";
    else if (pos != null && pos >= GOLD_HI52_NEAR) flag = "near";
    const amt1000 = isNum(h.day_amt) ? h.amt1000 === true : (dayAmt != null && dayAmt >= GOLD_AMT1000);
    return { dayAmt, amt1000, pos, hi, flag };
  };
  let GOLDEN = null, GOLDEN_PUB = null, GOLDEN_AT = 0;
  const GOLD_DEF = { d: [6.0, 5.0], 60: [3.0, 2.0], 5: [2.0, 2.0] };
  // v58: 5분봉 확정 수식(2026-12-30) — 2.0배 초과 · +2% 초과 ~ +10% 이하 · 거래대금 90억 초과(B = ((L+H+O+C)/4×V)/1e8)
  const GOLD5 = { vx: 2.0, rise: 2.0, cap: 10.0, amt: 9e9, eps: 1e-9 };
  const goldStrict = (h) => {
    if (!h) return false;
    if (h.tf === "5") {
      if (h.hit5 === true) return true;            // 스캐너가 반올림 전 값으로 판정한 결과 (golden.json)
      if (h.hit5 === false) return false;
      return isNum(h.vx) && isNum(h.rise) && isNum(h.amt)
        && h.vx > GOLD5.vx + GOLD5.eps && h.rise > GOLD5.rise + GOLD5.eps
        && h.rise <= GOLD5.cap + GOLD5.eps && h.amt > GOLD5.amt;
    }
    const d = GOLD_DEF[h.tf];
    return !!(d && isNum(h.vx) && isNum(h.rise) && h.vx >= d[0] && h.rise >= d[1]);
  };
  // pool: 종목 풀 — purple(🟣 보라봉 500억↑ 20봉 안) 과 amt(💰 장중 거래대금 상위) 를 각각 켜고 꾸면 교집합, 둘 다 끄면 전체 종목
  // excl: 경고·스팩·점상 제외(기본 ON) · amt1000: 당일 거래대금 1,000억↑ · hi52: 52주 신고가(돌파+근접)
  const GOLD_OPT = { tf: "all", sort: "recent", min: 0, loose: false, pool: { purple: true, amt: false }, excl: true, amt1000: false, hi52: false };
  const goldOpt = () => {
    try {
      const o = { ...GOLD_OPT, ...JSON.parse(localStorage.getItem("km-golden") || "{}") };
      o.pool = { ...GOLD_OPT.pool, ...(o.pool || {}) };
      return o;
    } catch { return { ...GOLD_OPT, pool: { ...GOLD_OPT.pool } }; }
  };
  const goldSet = (patch) => { try { localStorage.setItem("km-golden", JSON.stringify({ ...goldOpt(), ...patch })); } catch { /* 이번 화면만 적용 */ } rerender(); };

  async function loadGolden() {
    const c = window.KM_CONFIG?.supabase;
    if (c?.url && TOKEN) {
      try {
        const r = await fetch(`${c.url}/rest/v1/member_data?id=eq.golden&select=data`, { headers: { apikey: c.anonKey, Authorization: `Bearer ${TOKEN}` }, cache: "no-store" });
        if (r.ok) {
          const j = (await r.json())[0]?.data;
          if (j?.rows) { GOLDEN = j; GOLDEN_AT = Date.now(); return; }
        }
      } catch { /* 공개 스냅샷으로 */ }
    }
    if (!GOLDEN_PUB) GOLDEN_PUB = await getJSON("golden.json");
    GOLDEN = GOLDEN_PUB || "none";
    GOLDEN_AT = Date.now();
  }

  // 🟣 보라봉 500억↑ 편입 종목(20봉 안) 집합 — 황금봉 화면의 '보라봉 안에서만' 필터 기준
  const PURPLE_LIMIT = { win: 20, high: 15, body: 9, range: 15, amt: 500 };
  function purpleSet() {
    const o = PURPLE_LIMIT, set = new Set();
    for (const e of (PURPLE?.events || [])) {
      if (e.ago === null || e.ago === undefined) continue;
      if (e.ago < o.win && e.high_pct >= o.high && e.body_pct >= o.body && e.range_pct >= o.range && e.amt >= o.amt * 1e8) set.add(e.code);
    }
    return set;
  }

  // 💰 장중 거래대금 상위 종목 — 오늘(장중이면 지금까지) 거래대금 상위 50종목 + 거래대금 500억↑ 종목
  const AMT_POOL = { top: 50, min: 500 };
  function amtSet() {
    const arr = Object.entries(ALL).filter(([, v]) => isNum(v.amount)).sort((a, b) => b[1].amount - a[1].amount);
    const set = new Set(arr.slice(0, AMT_POOL.top).map(([c]) => c));
    for (const [c, v] of arr) if (v.amount >= AMT_POOL.min * 1e8) set.add(c);
    return set;
  }

  // 고른 종목 풀을 하나의 집합으로 (null = 전체 종목)
  function poolSet(o, ps, as) {
    const on = o.pool || {};
    const p = on.purple ? (ps || null) : null;
    const a = on.amt ? (as || null) : null;
    if (p && a) return new Set([...p].filter((c) => a.has(c)));
    return p || a || null;
  }

  function goldRows(o, pset) {
    const lv = GOLDEN?.loose || { vx: 2, rise: 1 };
    return (GOLDEN?.rows || []).filter((h) => (o.tf === "all" || h.tf === o.tf)
      && (!pset || pset.has(h.code))
      && (o.loose ? h.vx >= lv.vx && h.rise >= lv.rise : goldStrict(h))
      && (!o.min || h.amt >= o.min * 1e8)
      && (o.excl === false || goldExcl(h).length === 0)
      && (!o.amt1000 || goldMeta(h).amt1000)
      && (!o.hi52 || goldMeta(h).flag != null));
  }
  const goldWhy = (h, m) => {
    const b = h.bar || "", when = h.tf === "d" ? `${+b.slice(5, 7)}/${+b.slice(8, 10)} 일봉` : `${+b.slice(4, 6)}/${+b.slice(6, 8)} ${b.slice(8, 10)}:${b.slice(10, 12)} 봉`;
    return `${when} · 거래량 <b>${h.vx.toFixed(1)}배</b> · 시가→종가 <b class="up">+${h.rise.toFixed(1)}%</b> · 봉 거래대금 ${bigWon(h.amt)}${m && isNum(m.dayAmt) ? ` · 당일 ${bigWon(m.dayAmt)}` : ""}`;
  };

  // 오른쪽 패널 「오늘 황금봉 TOP 5」 — 오늘(days=0) 키움 수식 황금봉 중 거래가 얇지 않은(thin 아님) 종목을
  // 거래량 배수(vx) 높은 순으로 종목당 한 줄. 자료는 황금봉 화면과 같은 loadGolden() (회원은 최신 member_data, 아니면 공개 golden.json)
  const kstDate = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  function goldenTop5() {
    const G = GOLDEN;
    if (!G || typeof G !== "object" || !Array.isArray(G.rows)) return [];
    if (G.today && G.today !== kstDate()) return []; // 장 전·휴장일(자료가 전일 기준) 등 오늘 자료가 아직 없음
    const rows = G.rows.filter((h) => goldStrict(h) && h.days === 0 && !h.thin && goldExcl(h).length === 0).sort((a, b) => b.vx - a.vx);
    const seen = new Set(), top = [];
    for (const h of rows) {
      if (seen.has(h.code)) continue;
      seen.add(h.code); top.push(h);
      if (top.length >= 5) break;
    }
    return top;
  }
  const goldBarLabel = (h) => {
    const b = String(h.bar || "");
    if (h.tf === "d") return h.date ? `일봉 · ${+h.date.slice(5, 7)}/${+h.date.slice(8, 10)}` : "일봉";
    const tf = h.tf === "60" ? "60분봉" : "5분봉";
    return b.length >= 12 ? `${tf} · ${+b.slice(4, 6)}/${+b.slice(6, 8)} ${b.slice(8, 10)}:${b.slice(10, 12)}` : tf;
  };

  // 📈 종목 목록의 「황금봉 거래대금 흔적」 — golden.json(회원은 최신 member_data) 행을 종목코드별 한 줄로 추린다.
  //   우선순위: 키움 엄격 기준(goldStrict) 충족 행 중 가장 최근(같은 날이면 거래대금 큰 봉) → 없으면 전체 신호 중 가장 최근·거래대금 큰 행
  let GTRACE_SRC = null, GTRACE_MAP = null;
  const goldBetter = (a, b) => {
    const da = isNum(a.days) ? a.days : 99, db = isNum(b.days) ? b.days : 99;
    if (da !== db) return da < db;
    if ((a.amt || 0) !== (b.amt || 0)) return (a.amt || 0) > (b.amt || 0);
    return (a.vx || 0) > (b.vx || 0);
  };
  function goldTraceMap() {
    const G = GOLDEN;
    if (!G || typeof G !== "object" || !Array.isArray(G.rows)) return null;
    if (GTRACE_SRC === G && GTRACE_MAP) return GTRACE_MAP;
    const m = new Map();
    for (const h of G.rows) {
      if (!h || !h.code) continue;
      let e = m.get(h.code);
      if (!e) { e = { any: null, strict: null }; m.set(h.code, e); }
      if (!e.any || goldBetter(h, e.any)) e.any = h;
      if (goldStrict(h) && (!e.strict || goldBetter(h, e.strict))) e.strict = h;
    }
    GTRACE_SRC = G; GTRACE_MAP = m;
    return m;
  }
  function goldTraceWhen(h) {
    const day = String(h.date || (h.tf === "d" ? h.bar : "") || "").slice(5, 10);
    return /^\d{2}-\d{2}$/.test(day) ? `${+day.slice(0, 2)}/${+day.slice(3, 5)}` : "";
  }
  function goldTrace(code) {
    const m = goldTraceMap(), e = m && m.get(code);
    if (!e) return "";
    const h = e.strict || e.any;
    if (!h) return "";
    const strict = !!e.strict, amt = bigWon(h.amt), when = goldTraceWhen(h);
    const tip = `${goldBarLabel(h)} · 거래량 ${isNum(h.vx) ? h.vx.toFixed(1) : "–"}배 · 시가→종가 +${isNum(h.rise) ? h.rise.toFixed(1) : "–"}% · 거래대금 ${amt}${strict ? " · 키움 황금봉 기준 충족" : " · 약한 기준(거래량 2배↑·+1%↑)"}`;
    return `<span class="gtrace${strict ? "" : " loose"}" title="${esc(tip)}">황금봉 <b class="num">${esc(amt)}</b>${when ? `<span class="gt-when num">· ${esc(when)}</span>` : ""}</span>`;
  }

  // 🟣 종목 목록의 「일봉 보라봉 며칠 전」 — #/purple 화면과 같은 PURPLE(member_data purple) events에서
  //   기본 기준(고가 +15%·몸통 +9%·폭 +15%·거래대금 500억↑)·최근 20거래일 안 최신 보라봉을 종목당 한 줄로 추린다.
  let BTRACE_SRC = null, BTRACE_MAP = null;
  function boraTraceMap() {
    const P = PURPLE;
    if (!P || typeof P !== "object" || !Array.isArray(P.events)) return null;
    if (BTRACE_SRC === P && BTRACE_MAP) return BTRACE_MAP;
    const o = PURPLE_LIMIT, m = new Map();
    for (const e of P.events) {
      if (!e || !e.code || e.ago === null || e.ago === undefined || e.ago >= o.win) continue;
      if (e.high_pct < o.high || e.body_pct < o.body || e.range_pct < o.range || e.amt < o.amt * 1e8) continue;
      const prev = m.get(e.code);
      if (!prev || String(e.date) > String(prev.date) || (e.date === prev.date && (e.amt || 0) > (prev.amt || 0))) m.set(e.code, e);
    }
    BTRACE_SRC = P; BTRACE_MAP = m;
    return m;
  }
  const boraBaseDate = () => ALLMETA?.as_of || MK?.as_of || (PURPLE && PURPLE.last_date) || kstDate();
  function boraTrace(code) {
    const m = boraTraceMap(), e = m && m.get(code);
    if (!e) return "";
    const base = boraBaseDate(), t0 = Date.parse(base), t1 = Date.parse(e.date);
    const days = isFinite(t0) && isFinite(t1) ? Math.max(0, Math.round((t0 - t1) / 86400000)) : null;
    const md = `${+String(e.date).slice(5, 7)}/${+String(e.date).slice(8, 10)}`;
    const when = days === 0 ? "오늘" : days === null ? md : days <= 3 ? `${days}일 전` : `${md}(${days}일 전)`;
    const tip = `일봉 보라봉 ${e.date}${days !== null ? ` (${days}일 전 · 거래일 기준 ${e.ago}일 전)` : ""} · 거래대금 ${bigWon(e.amt)} · 고가 +${e.high_pct}% · 몸통 +${e.body_pct}% · 폭 +${e.range_pct}%`;
    return `<span class="btrace" title="${esc(tip)}">보라봉 <b class="num">${esc(when)}</b></span>`;
  }

  // ------------------------------------------------------------ 티마 1~2단계 (2026-12-25) · 관심종목 보드 · 존 게이지 · 5분봉 알림 내역
  // 관심종목: 종목 코드·등록가·등록일은 기존 저장소(Supabase watchlist 또는 이 기기 localStorage)를 그대로 쓰고,
  //   그룹(구분선) 순서·종목 순서·한 줄 메모는 이 브라우저(localStorage, 사용자별)에 저장한다.
  const WATCH_LOCAL_KEY = "km_watch_local_v1";
  const BOARD_KEY_PREFIX = "km_watch_board_v1:";
  const boardScope = () => (USER && CAN_SEE() ? USER.id : "guest");
  const loadLocalWatch = () => { try { const a = JSON.parse(localStorage.getItem(WATCH_LOCAL_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } };
  const saveLocalWatch = (arr) => { try { localStorage.setItem(WATCH_LOCAL_KEY, JSON.stringify(arr)); } catch {} };
  const watchSource = () => (USER && CAN_SEE() ? (MYCACHE?.watch || []) : loadLocalWatch());
  const watchCodeSet = () => new Set(watchSource().map((w) => w.code));
  // 기본 3그룹 틀 (2026-12-25, 고민 제로): 처음부터 바로 쓰는 관심종목 관리 틀
  const WATCH_TPL = [
    { name: "1. 노리는 자리", sub: "3~5개 · 살 자리/손절선 메모" },
    { name: "2. 관찰 중", sub: "5개 안쪽 · 눌림 기다리는 종목" },
    { name: "3. 보유·복기", sub: "진입 종목 · 나올 선 체크" },
  ];
  const BOARD_DEF_NAMES = WATCH_TPL.map((g) => g.name);
  function loadBoard() {
    let b = null;
    try { b = JSON.parse(localStorage.getItem(BOARD_KEY_PREFIX + boardScope()) || "null"); } catch { b = null; }
    if (b && Array.isArray(b.groups) && Array.isArray(b.items)) { b.notes = b.notes || {}; return b; }
    // 첫 사용자 기본 구조 — 실제 관심종목 저장 데이터는 건드리지 않고, 기본 구분선 세 개만 보여 준다
    return { v: 1, groups: WATCH_TPL.map((g, i) => ({ id: "g" + (i + 1), name: g.name, sub: g.sub })), items: WATCH_TPL.map((_, i) => ({ type: "group", gid: "g" + (i + 1) })), notes: {} };
  }
  function saveBoard(b) { try { localStorage.setItem(BOARD_KEY_PREFIX + boardScope(), JSON.stringify(b)); } catch {} }
  function syncBoard(b) {
    const codes = watchSource().map((w) => w.code);
    const set = new Set(codes), gids = new Set(b.groups.map((g) => g.id)), seen = new Set();
    b.items = b.items.filter((it) => (it.type === "group" ? gids.has(it.gid) : set.has(it.code)))
      .filter((it) => { if (it.type !== "stock") return true; if (seen.has(it.code)) return false; seen.add(it.code); return true; });
    codes.filter((c) => !seen.has(c)).forEach((c) => b.items.push({ type: "stock", code: c }));
    return b;
  }
  function boardNow() { return syncBoard(loadBoard()); }
  function boardSections(b) {
    const out = []; let cur = { gid: null, name: "미분류", stocks: [] };
    for (const it of b.items) {
      if (it.type === "group") {
        if (cur.gid !== null || cur.stocks.length) out.push(cur);
        cur = { gid: it.gid, name: b.groups.find((g) => g.id === it.gid)?.name || "그룹", stocks: [] };
      } else cur.stocks.push(it.code);
    }
    if (cur.gid !== null || cur.stocks.length) out.push(cur);
    return out;
  }
  function boardMoveStock(code, dir) {
    const b = boardNow(), i = b.items.findIndex((it) => it.type === "stock" && it.code === code), j = i + dir;
    if (i < 0 || j < 0 || j >= b.items.length) return false;
    [b.items[i], b.items[j]] = [b.items[j], b.items[i]];
    saveBoard(b); return true;
  }
  function boardMoveGroup(gid, dir) {
    const b = boardNow(), blocks = [];
    for (let i = 0; i < b.items.length;) {
      if (b.items[i].type === "group") { const start = i, id = b.items[i].gid; i++; while (i < b.items.length && b.items[i].type !== "group") i++; blocks.push({ gid: id, start, end: i }); }
      else i++;
    }
    const k = blocks.findIndex((x) => x.gid === gid), t = k + dir;
    if (k < 0 || t < 0 || t >= blocks.length) return false;
    const A = blocks[k], B = blocks[t];
    const a = b.items.slice(A.start, A.end), c = b.items.slice(B.start, B.end);
    if (dir > 0) b.items.splice(A.start, B.end - A.start, ...c, ...a);
    else b.items.splice(B.start, A.end - B.start, ...a, ...c);
    saveBoard(b); return true;
  }
  function boardAddGroup(name, sub) {
    const b = boardNow(), id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    b.groups.push({ id, name, ...(sub ? { sub } : {}) }); b.items.push({ type: "group", gid: id });
    saveBoard(b); return id;
  }
  // 기본 3그룹 틀 중 빠진 그룹을 한 번에 추가 (이미 있는 이름은 건드리지 않는다)
  function boardEnsureTemplate() {
    const b = boardNow();
    let added = 0;
    WATCH_TPL.forEach((t) => {
      if (b.groups.some((g) => g.name === t.name)) return;
      const id = "g" + Date.now().toString(36) + added + Math.random().toString(36).slice(2, 4);
      b.groups.push({ id, name: t.name, sub: t.sub }); b.items.push({ type: "group", gid: id }); added++;
    });
    if (added) saveBoard(b);
    return added;
  }
  function boardRenameGroup(gid, name) { const b = boardNow(), g = b.groups.find((x) => x.id === gid); if (!g) return; g.name = name; saveBoard(b); }
  function boardDeleteGroup(gid) { const b = boardNow(); b.groups = b.groups.filter((g) => g.id !== gid); b.items = b.items.filter((it) => !(it.type === "group" && it.gid === gid)); saveBoard(b); }
  function setBoardNote(code, text) {
    const b = boardNow(), t = String(text || "").trim().slice(0, 200);
    if (t) b.notes[code] = t; else delete b.notes[code];
    saveBoard(b);
  }
  async function addWatchAny(code, name) {
    if (USER && CAN_SEE()) { if (!watchCodeSet().has(code)) await toggleWatch(code, name || nameOf(code)); return; }
    const arr = loadLocalWatch(); if (arr.some((w) => w.code === code)) return;
    const p = priceOf(code).close;
    arr.unshift({ code, name: name || nameOf(code), price: isNum(p) ? p : null, created_at: new Date().toISOString() });
    saveLocalWatch(arr);
  }
  async function delWatchAny(code) {
    if (USER && CAN_SEE()) { if (watchCodeSet().has(code)) await toggleWatch(code, nameOf(code)); return; }
    saveLocalWatch(loadLocalWatch().filter((w) => w.code !== code));
  }

  // ---- 존(Zone) 포착 미니 게이지 — 3선 지지 구간(B1 ma5 · B2 ma10 · B3 ma20) · 저항선 · 현재가 빨간 점 ----
  // v50 (2026-12-27): 판정 순서를 엄격하게 — 하단 이탈(below)을 먼저 검사해 '도달'에서 완전히 분리.
  const ZONE_NEAR = 0.03;
  function zoneLines(it) {
    const m = it?.daily_ma || {};
    return [["B1", "ma5", m.ma5], ["B2", "ma10", m.ma10], ["B3", "ma20", m.ma20]]
      .filter((x) => isNum(x[2])).map(([k, mk, v]) => ({ k, mk, v }));
  }
  function zoneState(it) {
    const lines = zoneLines(it), p = it?.price;
    if (!lines.length || !isNum(p)) return { state: "none" };
    const top = Math.max(...lines.map((x) => x.v)), bottom = Math.min(...lines.map((x) => x.v));
    // 1) 하단 이탈 — 현재가 < 3선 최솟값 → '도달'에서 제외 (추세 눌림 후보 제외)
    if (p < bottom) return { state: "below", gap: p / bottom - 1, levels: [], lines, top, bottom };
    // 2) 구간 안 — 하단 ≤ 현재가 ≤ 상단
    if (p <= top) {
      let levels = lines.filter((x) => p <= x.v).map((x) => x.k);
      if (!levels.length) levels = [lines.reduce((a, b) => (b.v >= a.v ? b : a)).k];   // 방어: p ≤ top 이면 최소 상단 선은 포함
      return { state: "reached", levels, lines, top, bottom };
    }
    // 3) 상단 초과 — 3% 안은 근접, 그보다 위는 대기
    const gap = p / top - 1;
    return { state: p <= top * (1 + ZONE_NEAR) ? "near" : "wait", gap, lines, top, bottom };
  }
  function zoneBadgeText(z) {
    if (z.state === "reached") { const L = z.levels; return L.length >= 3 ? "도달 B1~B3" : `도달 ${L.join("·")}`; }
    if (z.state === "below") return `이탈 ${(z.gap * 100).toFixed(1)}%`;
    if (z.state === "near") return `근접 +${(z.gap * 100).toFixed(1)}%`;
    if (z.state === "wait") return `대기 +${(z.gap * 100).toFixed(1)}%`;
    return "";
  }
  function zoneBadge(z) {
    if (z.state === "none") return "";
    const tip = z.state === "reached" ? "3선(B1 ma5 · B2 ma10 · B3 ma20) 지지선 터치/진입"
      : z.state === "below" ? "3선 하단(최솟값) 이탈 — 추세 눌림 후보 제외"
      : z.state === "near" ? "3선 상단(존) 위 3% 안 근접"
      : "3선 상단(존) 위 3% 초과 — 대기";
    return `<span class="zst ${esc(z.state)}" title="${esc(tip)}">${esc(zoneBadgeText(z))}</span>`;
  }

  // ---- v50 (2026-12-27): A(추세 눌림) / B(과매도 반등) 독립 상태 · 교차 구분 · 엄격 조건 ----
  // 새 entry.json(a_state·b_state·cross_mode·strict_trigger)이 있으면 그대로 쓰고,
  // 예전 entry.json(예: 491000 리브스메드)은 daily_ma.below_ma20 · zoneState · stoch/macd.cross_ago · rsi 로 화면에서 즉시 계산한다.
  const EV_CACHE = new WeakMap();
  function entryView(it) {
    if (!it || typeof it !== "object") return { a: "none", b: "none", cross: "none", strict: false, stat: "none", broken: false, observe: false, z: "none", isA: false, isB: false, derived: true };
    if (EV_CACHE.has(it)) return EV_CACHE.get(it);
    const pat = String(it.pattern || ""), isA = pat.includes("A"), isB = pat.includes("B");
    const m = it.daily_ma || {}, r = it.rsi || {}, s = it.stoch || {}, mc = it.macd || {};
    const z = zoneState(it);
    const sa = s.cross_ago, ma = mc.cross_ago, cw = 2;
    const stochRecent = s.recent === true || (isNum(sa) && sa <= cw);
    const macdRecent = mc.recent === true || (isNum(ma) && ma <= cw);
    const bothCross = stochRecent && macdRecent && isNum(sa) && isNum(ma) && Math.abs(sa - ma) <= cw;
    let cross = it.cross_mode;
    if (!cross || !["sync", "seq", "none"].includes(cross)) {
      cross = !bothCross ? "none" : (sa === 0 && ma === 0 ? "sync" : "seq");
    }
    const rsiTouch = r.touch === true || (isNum(r.rsi_min) && r.rsi_min <= (ENTRY?.params?.rsi_oversold ?? 30));
    const rsiStrict = r.strict_hit === true || (isNum(r.rsi_min) && r.rsi_min <= (r.strict_threshold ?? ENTRY?.params?.rsi_strict ?? 14));
    const belowMa20 = m.below_ma20 === true || z.state === "below";
    let a, b;
    if (typeof it.a_state === "string") a = it.a_state;
    else if (!isA) a = "none";
    else if (it.status === "broken" || it.broken === true || belowMa20 || (isNum(it.last_close) && isNum(m.ma20) && it.last_close < m.ma20)) a = "broken";
    else if (rsiTouch && bothCross) a = "trigger";
    else if (rsiTouch || stochRecent || macdRecent) a = "near";
    else a = "watching";
    if (typeof it.b_state === "string") b = it.b_state;
    else if (!belowMa20) b = "none";
    else if (rsiTouch && bothCross) b = "trigger";
    else if (rsiTouch) b = "near";
    else b = isB ? "watching" : "none";
    let strict = it.strict_trigger === true;
    if (typeof it.strict_trigger !== "boolean") strict = !!(rsiStrict && cross === "sync");
    const observe = b === "trigger" || b === "near" || b === "watching";
    const stat = a !== "none" ? a : (observe ? "observe" : "none");
    const v = { a, b, cross, strict, stat, broken: a === "broken", observe, z: z.state, isA, isB, derived: typeof it.a_state !== "string" };
    EV_CACHE.set(it, v);
    return v;
  }
  // 화면용 한 줄 이유 — 새 스키마는 reason 그대로, 예전 스키마는 v50 기준으로 다시 계산해 보여준다
  function entryWhy(it) {
    const v = entryView(it);
    if (!v.derived) return it.reason || "";
    const m = it.daily_ma || {}, s = it.stoch || {}, mc = it.macd || {};
    const ago = (a) => (a === 0 ? "이번 봉" : `${a}봉 전`);
    const bits = [];
    if (v.a === "broken") {
      if (isNum(it.last_close) && isNum(m.ma20) && it.last_close < m.ma20) bits.push(`A 이탈 — 60분 확정 종가 ${won(it.last_close)}원 < 일봉 20일선 ${won(m.ma20)}원 (추세 눌림 후보 제외)`);
      else bits.push(`A 이탈 — 현재가 ${won(it.price)}원이 3선 지지구간(최솟값 ${won(Math.min(...(zoneLines(it).map((x) => x.v))))}원) 아래 (추세 눌림 후보 제외)`);
    }
    else if (v.a === "trigger") bits.push("A 매수 타점");
    else if (v.a === "near") bits.push("A 발사 임박");
    else if (v.a === "watching") bits.push("A 대기");
    if (v.observe) bits.push("B 과매도 반등 관찰 (일봉 20일선 아래 · 60분 RSI 과매도)");
    if (v.cross === "sync") bits.push("스토캐스틱·MACD 같은 60분 확정봉 동시 교차");
    else if (v.cross === "seq") bits.push(`순차 교차 — 스토캐스틱 ${isNum(s.cross_ago) ? ago(s.cross_ago) : "–"} · MACD ${isNum(mc.cross_ago) ? ago(mc.cross_ago) : "–"} (엄격 조건 아님)`);
    if (v.strict) bits.push(`RSI ≤ ${it.rsi?.strict_threshold ?? ENTRY?.params?.rsi_strict ?? 14} + 동시 교차 엄격 충족`);
    return `v50 판정 · ${bits.join(" · ")}`;
  }
  function zoneResistance(it, z) {
    const p = it?.price, g = it?.gold_bar;
    if (isNum(g?.high) && g.high > p * 1.001) return { v: g.high, label: "60분 황금봉 고가" };
    if (isNum(z?.top) && z.top > p * 1.001) return { v: z.top, label: "3선 상단" };
    return null;
  }
  function zoneGauge(it) {
    const z = zoneState(it);
    if (z.state === "none") return `<div class="zg zg-none muted">3선 데이터 없음</div>`;
    const res = zoneResistance(it, z), p = it.price;
    const vals = [p, ...z.lines.map((x) => x.v), ...(res ? [res.v] : [])];
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.02 || 1;
    lo -= pad; hi += pad;
    const pos = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
    const bandL = pos(z.bottom), bandR = pos(z.top);
    const ticks = z.lines.map((x) => `<i class="zg-tick" data-zk="${x.k}" style="left:${pos(x.v).toFixed(2)}%" title="${x.k} ${x.mk} ${won(x.v)}원"></i>`).join("");
    const resEl = res ? `<i class="zg-res" data-zres="1" style="left:${pos(res.v).toFixed(2)}%" title="저항 · ${esc(res.label)} ${won(res.v)}원"></i>` : "";
    return `<div class="zg" data-zstate="${z.state}" data-zlevels="${z.levels ? z.levels.join(",") : ""}" data-zprice="${p}">
      <div class="zg-track" role="img" aria-label="3선 지지 구간 ${zoneBadgeText(z)} · 현재가 ${won(p)}원">
        <span class="zg-band" style="left:${bandL.toFixed(2)}%;width:${Math.max(1.5, bandR - bandL).toFixed(2)}%"></span>
        ${ticks}${resEl}
        <i class="zg-dot" style="left:${pos(p).toFixed(2)}%" title="현재가 ${won(p)}원"></i>
      </div>
      <div class="zg-legend num">
        ${z.lines.map((x) => `<span data-zl="${x.k}"><em>${x.k}</em> ${won(x.v)}</span>`).join("")}
        ${res ? `<span class="zg-rl"><em>저항</em> ${won(res.v)}</span>` : `<span class="zg-rl muted"><em>저항</em> –</span>`}
      </div>
    </div>`;
  }

  // ---- 종목별 황금봉(키움 수식 충족)·타점·보라봉·1순위 배지 ----
  let GOLD_BY_CODE = null, GOLD_BY_SRC = null;
  function goldByCode() {
    const G = GOLDEN && typeof GOLDEN === "object" && Array.isArray(GOLDEN.rows) ? GOLDEN : null;
    if (!G) return null;
    if (GOLD_BY_SRC === G && GOLD_BY_CODE) return GOLD_BY_CODE;
    const m = new Map();
    for (const h of G.rows) {
      const d = GOLD_DEF[h.tf];
      if (!d || !(h.vx >= d[0] && h.rise >= d[1])) continue;
      let e = m.get(h.code); if (!e) { e = { tf: {}, today: [], rows: [] }; m.set(h.code, e); }
      e.rows.push(h);
      const cur = e.tf[h.tf];
      if (!cur || (h.days ?? 99) < (cur.days ?? 99) || ((h.days ?? 99) === (cur.days ?? 99) && String(h.bar || "") > String(cur.bar || ""))) e.tf[h.tf] = h;
      if (h.days === 0) e.today.push(h);
    }
    GOLD_BY_SRC = G; GOLD_BY_CODE = m; return m;
  }
  let ENTRY_MAP_SRC = null, ENTRY_MAP = null;
  function entryByCode() {
    if (!ENTRY || ENTRY === "none" || !Array.isArray(ENTRY.items)) return null;
    if (ENTRY_MAP_SRC === ENTRY && ENTRY_MAP) return ENTRY_MAP;
    const m = new Map(); for (const it of ENTRY.items) m.set(it.code, it);
    ENTRY_MAP_SRC = ENTRY; ENTRY_MAP = m; return m;
  }
  // 1순위 필터용 종목 메타 — golden.json 줄의 excl·amt1000·hi52_flag 우선, 없으면 지금 자료(ALL·WARNS)로 같은 뜻을 계산
  function codeFirstMeta(code) {
    const q = ALL[code] || {}, g = goldByCode()?.get(code)?.rows || [];
    const dayAmt = g.find((h) => isNum(h.day_amt))?.day_amt ?? (isNum(q.amount) ? q.amount : null);
    const pos = g.find((h) => isNum(h.pos52))?.pos52 ?? (isNum(q.pos52) ? q.pos52 : null);
    const hi = g.find((h) => isNum(h.hi52))?.hi52 ?? (isNum(q.hi52) ? q.hi52 : null);
    const close = isNum(q.close) ? q.close : null;
    let flag = g.find((h) => h.hi52_flag)?.hi52_flag || null;
    if (!flag) {
      if ((pos != null && pos >= GOLD_HI52_BREAK) || (close != null && hi != null && hi > 0 && close >= hi)) flag = "break";
      else if (pos != null && pos >= GOLD_HI52_NEAR) flag = "near";
    }
    const amt1000 = g.some((h) => h.amt1000 === true) || (dayAmt != null && dayAmt >= GOLD_AMT1000);
    return { dayAmt, amt1000, pos, hi, flag };
  }
  function entryMeta(it) {
    const w = WARNS[it.code] || [], excl = w.filter((x) => GOLD_WARN_EXCL.includes(x));
    if (GOLD_SPAC_RE.test(it.name || "")) excl.push("스팩");
    if ((goldByCode()?.get(it.code)?.rows || []).some((h) => h.jeomsang === true)) excl.push("점상");
    const fm = codeFirstMeta(it.code);
    return { warns: w, excl: [...new Set(excl)], dayAmt: fm.dayAmt != null ? fm.dayAmt : null, amt1000: fm.amt1000, pos52: fm.pos, hi52: fm.hi, flag: fm.flag };
  }
  function watchSignalNow(code) {
    const ge = goldByCode()?.get(code);
    if (ge && ge.today.length) return true;
    const ent = entryByCode()?.get(code);
    return !!(ent && entryView(ent).stat === "trigger");
  }
  function watchBadges(code) {
    const out = [];
    const ge = goldByCode()?.get(code);
    if (ge) for (const tf of ["5", "60", "d"]) {
      const h = ge.tf[tf]; if (!h) continue;
      out.push({ t: `황금봉 ${SIG_TF[tf]}`, k: "gold", title: `${goldBarLabel(h)} · 거래량 ${h.vx.toFixed(1)}배 · +${h.rise.toFixed(1)}% · 봉 거래대금 ${bigWon(h.amt)}${h.days === 0 ? " · 최근 거래일" : ""}` });
    }
    const ent = entryByCode()?.get(code);
    if (ent) {
      const v = entryView(ent), z = zoneState(ent);
      const outZone = v.stat === "broken" || z.state === "below";
      if (outZone) out.push(z.state === "below"
        ? { t: `이탈 ${(z.gap * 100).toFixed(1)}%`, k: "zone-out", title: "3선 하단(최솟값) 이탈 — 추세 눌림 후보 제외" }
        : { t: "A 이탈", k: "zone-out", title: "60분 확정 종가가 일봉 20일선 아래로 이탈 — 추세 눌림 후보 제외" });
      if (v.observe) out.push({ t: "B 관찰", k: "b-obs", title: "B 과매도 반등 관찰 목록 — 일봉 20일선 아래 · 기본 알림 꺼짐" });
      if (!outZone && v.stat !== "none" && v.stat !== "observe") {
        if (z.state === "reached") out.push({ t: z.levels.length >= 3 ? "타점 B1~B3" : `타점 ${z.levels.join("·")}`, k: "zone", title: `60분봉 매수 타점 후보 · ${zoneBadgeText(z)} · ${entryWhy(ent)}` });
        else if (z.state === "near") out.push({ t: "타점 근접", k: "zone-soft", title: `60분봉 매수 타점 근접 · 3선 상단 +${(z.gap * 100).toFixed(1)}%` });
        if (v.stat === "trigger") out.push({ t: "타점 발사", k: "zone-hot", title: "60분봉 A 매수 타점 — RSI 과매도 + 스토캐스틱·MACD 골든크로스" + (v.strict ? " (엄격 충족)" : " (일반 조건)") });
      }
    }
    const bm = boraTraceMap(); if (bm && bm.has(code)) out.push({ t: "보라봉", k: "purple", title: "최근 20봉 안 일봉 보라봉" });
    const fm = codeFirstMeta(code);
    if (fm.amt1000) out.push({ t: "1,000억↑", k: "amt", title: `당일 거래대금 1,000억↑ (${bigWon(fm.dayAmt)})` });
    if (fm.flag === "break") out.push({ t: "52주 신고가 돌파", k: "hi", title: `52주 위치 ${Math.round((fm.pos ?? 0) * 100)}%` });
    else if (fm.flag === "near") out.push({ t: "52주 신고가 근접", k: "hi-soft", title: `52주 위치 ${Math.round((fm.pos ?? 0) * 100)}%` });
    return out;
  }

  // ---- 관심종목 보드 화면 (#/watch) ----
  // 행 가독성 (2026-12-25): 종목명·등락률·신호 배지 핵심 1~2개를 앞세우고, 메모는 아래 회색 줄로
  const WB_PRI = { "zone-hot": 0, "zone-out": 1, gold: 2, zone: 3, purple: 4, amt: 5, "zone-soft": 6, "b-obs": 7, hi: 8, "hi-soft": 9 };
  function pageWatch() {
    const b = boardNow(), secs = boardSections(b);
    const gsecs = secs.filter((s) => s.gid);
    const ws = watchSource(), n = ws.length;
    const hits = ws.filter((w) => watchSignalNow(w.code)).length;
    const wmap = new Map(ws.map((w) => [w.code, w]));
    const tplMissing = WATCH_TPL.filter((t) => !b.groups.some((g) => g.name === t.name)).length;
    const rowHtml = (code) => {
      const w = wmap.get(code) || { code, name: nameOf(code) };
      const p = priceOf(code), note = (b.notes || {})[code] || "", hit = watchSignalNow(code), warns = warnBadge(code);
      const all = watchBadges(code).map((x, i) => ({ ...x, i })).sort((a, c) => (WB_PRI[a.k] ?? 9) - (WB_PRI[c.k] ?? 9) || a.i - c.i);
      const top = all.slice(0, hit ? 1 : 2), rest = all.slice(hit ? 1 : 2);
      const badges = `${hit ? `<span class="wb-b hot" title="최근 거래일 황금봉 또는 타점 발사">신호 도달</span>` : ""}${top.map((x) => `<span class="wb-b ${x.k}" title="${esc(x.title || "")}">${esc(x.t)}</span>`).join("")}${rest.length ? `<span class="wb-b more" title="${esc(rest.map((x) => x.t).join(" · "))}">+${rest.length}</span>` : ""}`;
      return `<div class="wb-row${hit ? " hit" : ""}" data-code="${esc(code)}" tabindex="0" role="button" aria-label="${esc(w.name)} 요약 열기">
        <div class="wb-main">
          ${logoMark(code, w.name)}
          <div class="wb-nm">
            <div class="wb-t"><b>${esc(w.name)}</b><span class="code num">${code}</span></div>
            ${badges ? `<div class="wb-badges">${badges}</div>` : ""}
          </div>
          <div class="wb-px"><b class="num">${won(p.close)}</b><span class="num ${cls(p.chg)}">${pct(p.chg, 2)}</span></div>
        </div>
        ${note ? `<div class="wb-note" title="${esc(note)}">${esc(note)}</div>` : ""}
        <div class="wb-foot">
          ${warns ? `<div class="wb-warns">${warns}</div>` : `<span></span>`}
          <div class="wb-act">
            <button type="button" class="wb-btn" data-wup="${code}" title="위로" aria-label="위로">↑</button>
            <button type="button" class="wb-btn" data-wdown="${code}" title="아래로" aria-label="아래로">↓</button>
            <button type="button" class="wb-btn" data-wnote="${code}" title="메모 편집">메모</button>
            <button type="button" class="wb-btn danger" data-wdel="${code}" title="관심 해제" aria-label="관심 해제">해제</button>
          </div>
        </div>
      </div>`;
    };
    const groupHtml = (sec, gi) => {
      if (!sec.gid) return sec.stocks.length ? `<section class="wb-group wb-ungrouped"><div class="wb-gh"><div class="wb-ght"><h2>미분류</h2><span class="wb-gn num">${sec.stocks.length}</span></div></div>${sec.stocks.map(rowHtml).join("")}</section>` : "";
      const g = b.groups.find((x) => x.id === sec.gid);
      return `<section class="wb-group" data-gid="${esc(sec.gid)}">
        <div class="wb-gh">
          <div class="wb-ght"><h2>${esc(sec.name)}</h2><span class="wb-gn num">${sec.stocks.length}</span>${g?.sub ? `<span class="wb-gsub">${esc(g.sub)}</span>` : ""}</div>
          <div class="wb-gact">
            <button type="button" class="wb-btn" data-gup="${esc(sec.gid)}" title="그룹 위로" ${gi === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="wb-btn" data-gdown="${esc(sec.gid)}" title="그룹 아래로" ${gi === gsecs.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="wb-btn" data-gren="${esc(sec.gid)}" title="이름 수정">이름</button>
            <button type="button" class="wb-btn danger" data-gdel="${esc(sec.gid)}" title="그룹 삭제 (종목은 남아요)">삭제</button>
          </div>
        </div>
        ${sec.stocks.length ? sec.stocks.map(rowHtml).join("") : `<div class="wb-empty">이 그룹은 비어 있어요 — 위 검색으로 종목을 추가하거나, 종목의 ↑·↓로 옮겨 보세요.</div>`}
      </section>`;
    };
    const scopeNote = USER && CAN_SEE()
      ? "회원 계정 관심종목(Supabase)과 이어져요 · 그룹·메모는 이 브라우저에 저장"
      : "로그인 전에는 이 기기에만 저장돼요 · 로그인하면 계정 관심종목과 이어져요";
    return `${staleBanner()}
    ${watchTopHtml()}
    <section class="wb-sec" id="wb-sec">
    <div class="page-head"><div><h1>관심종목 보드</h1><p class="lede">그룹으로 나누고 순서를 바꾸며, 한 줄 메모와 신호 배지를 한눈에 봐요. <span class="muted">${scopeNote}</span></p></div>
      <div class="btn-row" style="margin-top:0">${tplMissing ? `<button class="btn sm primary" id="w-tpl">기본 3그룹 틀 넣기</button>` : ""}<button class="btn sm${tplMissing ? "" : " primary"}" id="w-add-group">+ 그룹 추가</button><a class="btn sm" href="#/history">알림 내역 →</a></div></div>
    <div class="card section wb-tools">
      <div class="wb-stats"><span>관심 <b class="num">${n}</b>종목</span><span>신호 도달 <b class="num up">${hits}</b></span><span class="muted">${GOLDEN && typeof GOLDEN === "object" && GOLDEN.updated_at ? `황금봉 ${esc(String(GOLDEN.updated_at).slice(5, 16).replace("T", " "))} 기준` : "황금봉 자료 불러오는 중…"}</span></div>
      <div class="wb-tip"><b>관리 팁</b><span>10개 안쪽 유지 · 3일 넘게 신호 없으면 정리 · 메모엔 살 자리와 손절선</span></div>
      <div class="wb-search">${searchBox("wq").replace('type="search"', 'type="search" data-pick="1"')}<button class="btn sm" id="w-add-pick">추가</button></div>
    </div>
    <div class="wb-board">${secs.length ? secs.map((s) => groupHtml(s, gsecs.findIndex((g) => g.gid === s.gid))).join("") : `<div class="card empty">아직 관심 종목이 없어요. 위 검색에서 종목을 추가해 보세요.</div>`}</div>
    <details class="wb-help"><summary>신호 배지·저장 방법 안내</summary><p class="muted">신호 배지: <b>황금봉</b> = data/golden.json 키움 수식 충족(5분·60분·일봉) · <b>타점 B1~B3</b> = entry.json 3선 지지 구간 안(도달) · <b>이탈</b> = 3선 하단 아래(추세 눌림 후보 제외) · <b>B 관찰</b> = 20일선 아래 과매도 반등 관찰 · <b>타점 발사</b> = 패턴 A 조건 충족 · <b>1,000억↑</b> 당일 거래대금 · <b>52주 신고가</b> 돌파/근접 · <b>보라봉</b> 최근 20봉 안 · 경고는 warnings.json 기준 · <b>신호 도달</b> = 최근 거래일 황금봉 또는 타점 발사.<br>그룹·메모는 이 브라우저(localStorage)에 저장돼요 — Supabase watchlist 표에는 그룹·메모 칸이 없어 계정 간 자동 동기화는 아직 안 돼요.${GOLDEN === "none" ? "<br>황금봉 자료가 없어 신호 배지는 다음 갱신 뒤 표시돼요." : ""}</p></details>
    </section>`;
  }
  function openGroupDialog(gid) {
    closeModal();
    const editing = !!gid, g = editing ? boardNow().groups.find((x) => x.id === gid) : null;
    const m = document.createElement("div"); m.className = "modal-bg";
    m.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="modal-x" aria-label="닫기">×</button>
      <h2>${editing ? "그룹 이름 바꾸기" : "새 그룹 추가"}</h2>
      <p class="sub" style="font-size:13px;margin:6px 0 12px">${editing ? "이 구분선 아래에 있는 종목들이 이 그룹에 속해요. 그룹을 지워도 종목은 사라지지 않아요." : "관심종목 사이에 넣을 구분선이에요. 예: 1. 노리는 자리, 2. 관찰 중, 3. 보유·복기"}</p>
      <form id="gform" class="form">
        <label>그룹 이름<input name="name" required maxlength="24" value="${esc(g?.name || "")}" placeholder="예: 1. 노리는 자리"></label>
        <div class="form-msg"></div>
        <button class="btn primary" type="submit" style="width:100%;justify-content:center">${editing ? "저장" : "추가"}</button>
        ${editing ? `<button class="btn ghost" type="button" id="gdel" style="width:100%;justify-content:center;color:var(--up-ink)">그룹 삭제</button>` : ""}
      </form></div>`;
    document.body.appendChild(m);
    document.body.classList.add("no-scroll");
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest(".modal-x")) closeModal(); });
    m.querySelector("input")?.focus();
    m.querySelector("#gform").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = String(new FormData(e.target).get("name") || "").trim();
      if (!name) return;
      if (editing) boardRenameGroup(gid, name); else boardAddGroup(name);
      closeModal(); rerender();
    });
    const del = m.querySelector("#gdel");
    if (del) del.addEventListener("click", () => {
      if (del.dataset.confirm !== "1") { del.dataset.confirm = "1"; del.textContent = "정말 삭제할까요? (종목은 남아요)"; return; }
      boardDeleteGroup(gid); closeModal(); rerender();
    });
  }
  function wireWatch() {
    wireSearch("wq");
    const wq = document.getElementById("wq");
    const doAdd = async (code) => { const r = LIST.find((x) => x[1] === code); if (!r) return; await addWatchAny(code, r[0]); rerender(); };
    wq?.addEventListener("picked", (e) => doAdd(e.detail));
    document.getElementById("w-add-pick")?.addEventListener("click", () => { if (wq?.dataset.code) doAdd(wq.dataset.code); });
    document.getElementById("w-add-group")?.addEventListener("click", () => openGroupDialog(null));
    document.getElementById("w-tpl")?.addEventListener("click", () => { const k = boardEnsureTemplate(); alertBox(k ? `기본 3그룹 틀을 넣었어요 (${k}개)` : "기본 3그룹이 이미 있어요"); rerender(); });
    document.querySelectorAll("[data-gup]").forEach((b) => b.addEventListener("click", () => { if (boardMoveGroup(b.dataset.gup, -1)) rerender(); }));
    document.querySelectorAll("[data-gdown]").forEach((b) => b.addEventListener("click", () => { if (boardMoveGroup(b.dataset.gdown, 1)) rerender(); }));
    document.querySelectorAll("[data-gren]").forEach((b) => b.addEventListener("click", () => openGroupDialog(b.dataset.gren)));
    document.querySelectorAll("[data-gdel]").forEach((b) => b.addEventListener("click", () => openGroupDialog(b.dataset.gdel)));
    document.querySelectorAll("[data-wup]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); if (boardMoveStock(b.dataset.wup, -1)) rerender(); }));
    document.querySelectorAll("[data-wdown]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); if (boardMoveStock(b.dataset.wdown, 1)) rerender(); }));
    document.querySelectorAll("[data-wdel]").forEach((b) => b.addEventListener("click", async (e) => { e.stopPropagation(); await delWatchAny(b.dataset.wdel); rerender(); }));
    document.querySelectorAll("[data-wnote]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); openStockSheet(b.dataset.wnote, true); }));
    document.querySelectorAll(".wb-row").forEach((row) => {
      row.addEventListener("click", (e) => { if (!e.target.closest("button")) openStockSheet(row.dataset.code); });
      row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openStockSheet(row.dataset.code); } });
    });
  }

  // ---- 종목 요약 바텀시트 (시세·52주 위치·메모 편집·외부 차트 링크) ----
  function stockFacts(code) {
    const p = priceOf(code), close = isNum(p.close) ? p.close : null, chg = isNum(p.chg) ? p.chg : null;
    const prev = close != null && chg != null && (1 + chg) > 0 ? close / (1 + chg) : null;
    return { close, chg, prev, amount: isNum(p.amount) ? p.amount : null, marcap: isNum(p.marcap) ? p.marcap : null, pos52: isNum(p.pos52) ? p.pos52 : null, hi52: isNum(p.hi52) ? p.hi52 : null, lo52: isNum(p.lo52) ? p.lo52 : null };
  }
  function openStockSheet(code, focusMemo) {
    closeModal();
    const name = nameOf(code), f = stockFacts(code), b = boardNow(), note = (b.notes || {})[code] || "";
    const ws = watchSource().find((w) => w.code === code), inWatch = !!ws;
    const ent = entryByCode()?.get(code), z = ent ? zoneState(ent) : { state: "none" };
    const m = document.createElement("div"); m.className = "ws-bg";
    m.innerHTML = `<div class="ws" role="dialog" aria-modal="true" aria-labelledby="ws-title">
      <div class="ws-grab" aria-hidden="true"></div>
      <div class="ws-head"><div><div class="wb-t"><h2 id="ws-title">${esc(name)}</h2><span class="code num">${code}</span>${warnBadge(code)}</div>
        ${ws && isNum(ws.price) ? `<div class="muted" style="font-size:12px">등록가 ${won(ws.price)}원 · ${esc(String(ws.created_at || "").slice(0, 10))}</div>` : ""}</div>
        <button class="modal-x" aria-label="닫기">×</button></div>
      <div class="ws-body">
        <div class="ws-price"><b class="num">${won(f.close)}<span class="unit">원</span></b><span class="num ${cls(f.chg)}">${pct(f.chg, 2)}</span></div>
        ${ent && z.state !== "none" ? `<div class="ws-zone"><div class="ws-zone-h"><span class="zst ${esc(z.state)}">${esc(zoneBadgeText(z))}</span><span class="muted">${esc(entryWhy(ent))}</span></div>${zoneGauge(ent)}</div>` : ""}
        <dl class="ws-kv">
          <div><dt>전일 종가</dt><dd class="num">${f.prev != null ? `${won(f.prev)}원 <small class="muted">등락률로 계산</small>` : "–"}</dd></div>
          <div><dt>시가 / 고가 / 저가</dt><dd class="num muted">– · – · – <small>장중 시·고·저는 제공 데이터에 없어요</small></dd></div>
          <div><dt>시가총액</dt><dd class="num">${cap(f.marcap)}</dd></div>
          <div><dt>당일 거래대금</dt><dd class="num">${bigWon(f.amount)}</dd></div>
          <div><dt>52주 위치</dt><dd>${f.pos52 != null ? `${pos52(f.pos52)} <small class="muted num">${f.lo52 != null ? won(f.lo52) : "–"} ~ ${f.hi52 != null ? won(f.hi52) : "–"}원</small>` : "–"}</dd></div>
          <div><dt>소속 테마</dt><dd>${themeOfCode(code).slice(0, 3).map((t) => `<span class="badge">${esc(t)}</span>`).join(" ") || esc(entryTheme(code))}</dd></div>
        </dl>
        <div class="ws-memo">
          <label for="ws-memo-in">한 줄 메모</label>
          <textarea id="ws-memo-in" maxlength="200" rows="2" placeholder="예: AI 반도체 · 기준봉 12/24 · 20일선 확인">${esc(note)}</textarea>
          <div class="ws-memo-act"><span class="muted" style="font-size:11.5px">이 브라우저에 저장 (이 기기 전용)</span><button class="btn sm primary" id="ws-memo-save">메모 저장</button></div>
        </div>
        <div class="ws-links">
          <a class="btn sm" href="https://finance.naver.com/item/main.naver?code=${code}" target="_blank" rel="noopener">네이버증권 ↗</a>
          <a class="btn sm" href="https://tossinvest.com/stocks/A${code}" target="_blank" rel="noopener">토스증권 ↗</a>
          <a class="btn sm" href="#/company/${code}" data-ws-go>기업분석 →</a>
          ${inWatch ? "" : `<button class="btn sm primary" id="ws-add">★ 관심종목 추가</button>`}
        </div>
        <p class="muted" style="font-size:11.5px;margin:0">시세 기준 ${esc(ALLMETA.as_of || MK.as_of || "")} · 참고용 정보이며 매수·매도 권유가 아니에요.</p>
      </div></div>`;
    document.body.appendChild(m);
    document.body.classList.add("no-scroll");
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest(".modal-x") || e.target.closest("[data-ws-go]")) closeModal(); });
    m.querySelector("#ws-memo-save").addEventListener("click", () => {
      setBoardNote(code, m.querySelector("#ws-memo-in").value);
      const btn = m.querySelector("#ws-memo-save"); btn.textContent = "저장됨 ✓"; setTimeout(() => { if (btn.isConnected) btn.textContent = "메모 저장"; }, 1400);
      if (location.hash.startsWith("#/watch")) rerender();
    });
    m.querySelector("#ws-add")?.addEventListener("click", async () => { await addWatchAny(code, name); closeModal(); rerender(); });
    if (focusMemo) setTimeout(() => m.querySelector("#ws-memo-in")?.focus(), 50);
  }

  // ---- 5분봉 알림 내역함 (#/history) ----
  let HIST_DATE = null;
  function histOpt() { try { return { onlyWatch: false, excl: true, ...JSON.parse(localStorage.getItem("km-history") || "{}") }; } catch { return { onlyWatch: false, excl: true }; } }
  function histSet(patch) { try { localStorage.setItem("km-history", JSON.stringify({ ...histOpt(), ...patch })); } catch {} rerender(); }
  function histData() {
    const G = GOLDEN && typeof GOLDEN === "object" ? GOLDEN : null;
    if (!G || !Array.isArray(G.rows)) return null;
    const rows = G.rows.filter((h) => h.tf === "5" && goldStrict(h));
    const dates = [...new Set(rows.map((h) => h.date))].filter(Boolean).sort().reverse();
    const date = dates.includes(HIST_DATE) ? HIST_DATE : (dates[0] || null);
    const day = rows.filter((h) => h.date === date);
    return { G, rows, dates, date, day };
  }
  function histRow(h) {
    const q = ALL[h.code] || {}, m = goldMeta(h), wl = goldWarns(h);
    const tags = [ h.n > 1 ? `${h.n}회` : "", h.thin ? "거래 적음" : "",
      m.amt1000 ? { t: "1,000억↑", k: "amt" } : "",
      m.flag === "break" ? { t: "52주 신고가 돌파", k: "hi" } : m.flag === "near" ? { t: "52주 신고가 근접", k: "hi-soft" } : "",
      ...wl.map((w) => ({ t: w, k: "alert" })),
      ...goldExcl(h).filter((x) => !wl.includes(x)).map((x) => ({ t: x, k: "alert" })) ].flat();
    const price = isNum(q.close) ? q.close : h.c;
    const vs = isNum(h.vs) ? h.vs : (h.c ? (price / h.c - 1) * 100 : null);
    const why = `봉 종가 <b>${won(h.c)}</b> · 거래량 <b>${h.vx.toFixed(1)}배</b> · 시가→종가 <b class="up">+${h.rise.toFixed(1)}%</b> · 봉 거래대금 ${bigWon(h.amt)}${isNum(m.dayAmt) ? ` · 당일 ${bigWon(m.dayAmt)}` : ""}${isNum(vs) ? ` · 봉 종가 대비 <b class="${cls(vs)}">${pct(vs / 100, 1)}</b>` : ""}`;
    const chg = isNum(q.chg) ? [pct(q.chg, 1), cls(q.chg)] : (isNum(vs) ? [pct(vs / 100, 1), cls(vs)] : null);
    return sigRow({ code: h.code, name: h.name, tf: "5", why, price: won(price), chg, tags });
  }
  function pageHistory() {
    const head = `<div class="page-head"><div><h1>5분봉 알림 내역</h1><p class="lede">키움 「황금봉」 5분봉 확정 수식(<b>거래량 2배 초과 · 시가→종가 +2% 초과~+10% 이하 · 거래대금 90억 초과</b>)으로 잡힌 5분봉 신호를 <b>시간순</b>으로 모아 그날 흐름을 복기해요. 최근 거래일 스냅샷 자료예요.</p></div>
      <div class="btn-row" style="margin-top:0"><a class="btn sm" href="#/golden">황금봉 →</a><a class="btn sm" href="#/watch">관심종목 →</a><button class="btn sm" id="hist-refresh">새로고침</button></div></div>`;
    if (!GOLDEN) return head + `<div class="card empty">불러오는 중…</div>`;
    if (GOLDEN === "none" || !GOLDEN.rows) return head + `<div class="card empty">아직 황금봉 자료가 없어요. 장중·장 마감 뒤 자동으로 채워져요.</div>`;
    const H = histData();
    if (!H || !H.day.length) return head + `<div class="card section"><div class="empty">5분봉 황금봉 신호가 아직 없어요.</div></div>`;
    const o = histOpt(), wset = watchCodeSet();
    const isExcl = (h) => goldExcl(h).length > 0;
    const main = H.day.filter((h) => (!o.excl || !isExcl(h)) && (!o.onlyWatch || wset.has(h.code)));
    const exclRows = H.day.filter((h) => isExcl(h) && (!o.onlyWatch || wset.has(h.code)));
    const watchHits = H.day.filter((h) => wset.has(h.code) && (!o.excl || !isExcl(h))).length;
    const nExcl = H.day.filter(isExcl).length;
    const groups = (arr) => {
      const m = new Map(); arr.forEach((h) => { const t = String(h.bar || "").slice(8, 12); if (!m.has(t)) m.set(t, []); m.get(t).push(h); });
      return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([t, rows]) => `<div class="hist-group"><div class="hist-time"><b class="num">${t.slice(0, 2)}:${t.slice(2, 4)}</b><span class="num muted">${rows.length}종목</span></div><div class="sig-list">${rows.slice().sort((a, b) => (b.vx || 0) - (a.vx || 0)).map(histRow).join("")}</div></div>`).join("");
    };
    const chip = (attr, v, label, on) => `<a class="chip ${on ? "on" : ""}" ${attr}="${v}" href="javascript:void 0">${label}</a>`;
    return head + `
      <div class="card section hist-sum">
        <div class="sig-cell"><span>${esc(String(H.date).slice(5).replace("-", "/"))} 5분봉 신호</span><b class="num">${H.day.length}</b></div>
        <div class="sig-cell"><span>종목</span><b class="num">${new Set(H.day.map((h) => h.code)).size}</b></div>
        <div class="sig-cell"><span>관심종목 도달</span><b class="num up">${watchHits}</b></div>
        <div class="sig-cell"><span>경고·스팩·점상 제외</span><b class="num">${nExcl}</b></div>
      </div>
      <div class="card section">
        <div class="sig-pills"><span class="sig-lab">날짜</span>${H.dates.slice(0, 6).map((d) => chip("data-hdate", d, `${+d.slice(5, 7)}/${+d.slice(8, 10)} <b class="num">${H.rows.filter((h) => h.date === d).length}</b>`, d === H.date)).join("")}</div>
        <div class="sig-pills sm"><span class="sig-lab">보기</span>
          ${chip("data-honly", "1", `관심종목만 <b class="num">${wset.size}</b>`, o.onlyWatch)}
          ${chip("data-hexcl", "1", `경고·스팩·점상 제외 <b class="num">${nExcl}</b>`, o.excl !== false)}
        </div>
        <p class="muted" style="font-size:12px;margin:4px 0 0">관심종목 = ${USER && CAN_SEE() ? "계정 관심종목" : "이 기기 관심종목"} · ${o.excl !== false ? "제외 종목은 아래에 따로 모았어요" : "제외 종목도 함께 표시 중"}</p>
      </div>
      <div class="card section hist-body">
        ${main.length ? `<div class="hist-tl">${groups(main)}</div>` : `<div class="empty">${o.onlyWatch && wset.size === 0 ? "관심종목이 없어요. <a href=\"#/watch\" style=\"color:var(--accent)\">관심종목 보드</a>에서 종목을 추가해 보세요." : "조건에 맞는 5분봉 신호가 없어요."}</div>`}
        ${o.excl !== false && exclRows.length ? `<details class="sig-detail hist-excl"><summary>경고·스팩·점상 제외 종목 ${exclRows.length}</summary><div class="hist-tl" style="margin-top:8px">${groups(exclRows)}</div></details>` : ""}
        <p class="muted sig-note">기준: data/golden.json 5분봉(최근 40봉 스캔) · ${esc(String(H.G.updated_at || "").replace("T", " ").slice(0, 16))} 기준 · 시간은 신호가 난 5분봉 시작 시각이에요. 같은 봉에 여러 종목이 잡히면 거래량 배수 높은 순.<br>휴대폰 알림은 5분 고속 스캔(보라봉·거래대금 상위 종목)에서만 울려요 — 이 내역은 전체 종목 스캔 스냅샷이라 알림보다 더 많은 종목이 보일 수 있어요.</p>
      </div>`;
  }
  function wireHistory() {
    document.querySelectorAll("[data-hdate]").forEach((a) => a.addEventListener("click", () => { HIST_DATE = a.dataset.hdate; rerender(); }));
    document.querySelectorAll("[data-honly]").forEach((a) => a.addEventListener("click", () => histSet({ onlyWatch: !histOpt().onlyWatch })));
    document.querySelectorAll("[data-hexcl]").forEach((a) => a.addEventListener("click", () => histSet({ excl: histOpt().excl === false })));
    document.getElementById("hist-refresh")?.addEventListener("click", () => { delete cache["golden.json"]; GOLDEN = null; GOLDEN_PUB = null; rerender(); });
  }
  function watchHomeCard() {
    const ws = watchSource(); let hits = 0;
    if (GOLDEN && typeof GOLDEN === "object") ws.forEach((w) => { if (watchSignalNow(w.code)) hits++; });
    const H = GOLDEN && typeof GOLDEN === "object" ? histData() : null;
    return `<div class="grid g2 section wh-home">
      <a class="card wh-tile" href="#/watch"><div class="wh-t"><span class="wh-k">관심종목 보드</span><span class="wh-go">→</span></div><b class="num">${ws.length}종목${hits ? ` <span class="wb-hit">신호 도달 ${hits}</span>` : ""}</b><span class="muted">그룹 구분선 · 순서 변경 · 한 줄 메모 · 신호 배지</span></a>
      <a class="card wh-tile" href="#/history"><div class="wh-t"><span class="wh-k">5분봉 알림 내역</span><span class="wh-go">→</span></div><b class="num">${H && H.day.length ? `${H.day.length}건 <span class="muted" style="font-weight:600;font-size:12px">${esc(String(H.date).slice(5).replace("-", "/"))}</span>` : "시간순 복기"}</b><span class="muted">그날 잡힌 5분봉 황금봉을 시간순으로 · 관심종목만</span></a>
    </div>`;
  }

  // ============================================================ v58 (2026-12-30): 죠스바 (60분봉 · data/jawsbar.json)
  //  음달 「핵심전략」 확정 수식 — 전상(전일 상한가) 날의 고가 A · 저가 B 로 되돌림 자리:
  //    죠 = A - (A-B)×0.236 · 스 = 0.382 · 바 = 0.50 · 매도 10% = 죠×1.10   (D = 상한가 다음 거래일부터 경과한 거래일 수 < 100)
  let JAWS = null, jawsD = "all", jawsStatus = "all";
  const JAWS_STATUS_CLASS = { "위": "above", "죠 근처": "near", "죠~스": "js", "스~바": "sb", "바 이탈": "out" };
  const JAWS_STATUSES = ["위", "죠 근처", "죠~스", "스~바", "바 이탈"];
  const jawsDMax = (k) => (k === "10" ? 10 : k === "30" ? 30 : k === "60" ? 60 : 999);
  const jawsRow = (r) => {
    const k = JAWS_STATUS_CLASS[r.status] || "none";
    const md = String(r.up_date || "").slice(5).replace("-", "/");
    const ex = (r.excl || []).map((x) => `<span class="sig-tag alert">${esc(x)}</span>`).join(" ");
    const gap = isNum(r.gap_pct) ? `${r.gap_pct > 0 ? "+" : ""}${r.gap_pct.toFixed(1)}%` : "–";
    const gapCls = !isNum(r.gap_pct) ? "muted" : r.gap_pct > 0 ? "up" : "down";
    return `<a class="jb-row" href="#/company/${esc(r.code)}">
      <div class="jb-top">
        <span class="jb-nm"><b>${esc(r.name)}</b><span class="code num">${esc(r.code)}</span></span>
        <span class="jb-right"><span class="jb-cur num">${won(r.cur)}</span><span class="jb-badge st-${k}">${esc(r.status || "–")}</span></span>
      </div>
      <div class="jb-meta num">상한가 <b>${esc(md)}</b> (+${esc(String(r.up_chg ?? "–"))}%) · <b>D+${r.D}</b>${r.D === 0 ? " <span class=\"muted\">(기준일 상한가)</span>" : ""} · 죠 대비 <b class="${gapCls}">${gap}</b> ${ex}</div>
      <div class="jb-lv num">
        <span class="lv lv-jaws"><i>죠</i><b>${won(r.jaws)}</b></span>
        <span class="lv lv-s"><i>스</i><b>${won(r.s)}</b></span>
        <span class="lv lv-bar"><i>바</i><b>${won(r.bar)}</b></span>
        <span class="lv lv-t10"><i>매도+10%</i><b>${won(r.target10)}</b></span>
      </div>
    </a>`;
  };
  function pageJawsbar() {
    const head = `<div class="page-head"><div><h1>죠스바 · 60분봉</h1><p class="lede">전일 <b>상한가</b>가 난 날의 고가(A)·저가(B)로 되돌림 자리를 계산해요. 60분봉 키움 수식 — <b>죠 23.6% · 스 38.2% · 바 50%</b>, <b>매도 +10% = 죠 × 1.10</b>. 상한가 다음 거래일부터 <b>100거래일 미만(D &lt; 100)</b>까지 유효해요.</p></div>
      <div class="btn-row" style="margin-top:0"><a class="btn sm" href="#/entry">매수 타점 →</a><a class="btn sm" href="#/golden">황금봉 →</a><button class="btn sm" id="jb-refresh">새로고침</button></div></div>`;
    if (JAWS === null) { JAWS = false; getJSON("jawsbar.json").then((j) => { JAWS = j || "none"; rerender(); }); }
    if (!JAWS) return head + `<div class="card empty">불러오는 중…</div>`;
    if (JAWS === "none" || !Array.isArray(JAWS.rows)) return head + `<div class="card empty">아직 죠스바 자료가 없어요. 장 마감 뒤 자동으로 채워져요.</div>`;
    const J = JAWS, all = J.rows || [];
    const kept = all.filter((r) => !(r.excl || []).length);
    const excluded = all.filter((r) => (r.excl || []).length > 0);
    const dmax = jawsDMax(jawsD);
    const base = kept.filter((r) => jawsD === "all" || r.D <= dmax);
    const shown = base.filter((r) => jawsStatus === "all" || r.status === jawsStatus);
    const stCount = (s) => base.filter((r) => r.status === s).length;
    const pill = (attr, val, label, on) => `<a class="chip ${on ? "on" : ""}" ${attr}="${val}" href="javascript:void 0">${label}</a>`;
    const LIST_MAX = 120;
    const nearPct = ((J.params?.near ?? 0.015) * 100).toFixed(1);
    return head + `
      <div class="card section sig-sum">
        <div class="sig-cell"><span>죠스바 종목</span><b class="num">${kept.length}</b></div>
        <div class="sig-cell"><span>D+10 이내</span><b class="num">${kept.filter((r) => r.D <= 10).length}</b></div>
        <div class="sig-cell"><span>죠 근처·죠~스</span><b class="num" style="color:var(--accent-ink)">${kept.filter((r) => r.status === "죠 근처" || r.status === "죠~스").length}</b></div>
        <div class="sig-cell"><span>경고·스팩 제외</span><b class="num">${excluded.length}</b></div>
      </div>
      <div class="card section">
        <div class="sig-pills"><span class="sig-lab">D+일수</span>${[["all", "전체"], ["10", "D+10"], ["30", "D+30"], ["60", "D+60"]].map(([v, l]) => pill("data-jbd", v, `${l} <b class="num">${v === "all" ? kept.length : kept.filter((r) => r.D <= jawsDMax(v)).length}</b>`, jawsD === v)).join("")}</div>
        <div class="sig-pills sm"><span class="sig-lab">현재가 위치</span>
          ${pill("data-jbst", "all", `전체 <b class="num">${base.length}</b>`, jawsStatus === "all")}
          ${JAWS_STATUSES.map((s) => pill("data-jbst", s, `${s} <b class="num">${stCount(s)}</b>`, jawsStatus === s)).join("")}
        </div>
        <p class="muted" style="font-size:12px;margin:4px 0 0">D+ = 상한가 다음 거래일부터 경과한 거래일 수 (기준일 상한가는 D+0, 다음 거래일 60분봉부터 수식이 걸려요) · 현재가 위치 밴드는 죠 ±${nearPct}%</p>
      </div>
      <div class="card section">
        ${shown.length ? `<div class="jb-list">${shown.slice(0, LIST_MAX).map(jawsRow).join("")}</div>${shown.length > LIST_MAX ? `<p class="muted" style="font-size:12px;margin:10px 2px 0">${shown.length}종목 중 상위 ${LIST_MAX}종목만 보여요 · D·위치 필터로 좁혀 보세요</p>` : ""}`
          : `<div class="empty">조건에 맞는 죠스바 종목이 없어요.</div>`}
        ${excluded.length ? `<details class="sig-detail jb-excl"><summary>경고·스팩 제외 종목 ${excluded.length}</summary><div class="jb-list" style="margin-top:8px">${excluded.slice(0, 60).map(jawsRow).join("")}</div></details>` : ""}
        <p class="muted sig-note">수식: A = 전상(전일 상한가) 날 고가, B = 그날 저가, D = 상한가 다음 거래일부터 경과한 거래일 수(&lt; 100) · 죠 = A − (A−B)×0.236 · 스 = 0.382 · 바 = 0.50 · 매도 +10% = 죠×1.10.<br>
          전상은 전일 종가 대비 <b>+29.5% 이상</b>(KRX 상한가 근사)으로 보고, 일봉 고·저로 계산한 참고 가격이에요. 매수·매도 권유가 아니에요.<br>
          ${esc(String(J.updated_at || "").replace("T", " ").slice(0, 16))} 갱신 · ${esc(J.as_of || "")} 기준 (장 마감 뒤 자동 갱신)</p>
      </div>`;
  }
  function wireJawsbar() {
    document.querySelectorAll("[data-jbd]").forEach((a) => a.addEventListener("click", () => { jawsD = a.dataset.jbd; jawsStatus = "all"; rerender(); }));
    document.querySelectorAll("[data-jbst]").forEach((a) => a.addEventListener("click", () => { jawsStatus = a.dataset.jbst; rerender(); }));
    document.getElementById("jb-refresh")?.addEventListener("click", () => { delete cache["jawsbar.json"]; JAWS = null; rerender(); });
  }

  function pageGolden() {
    if (!CAN_SIGNAL()) return `<div class="card empty" style="padding:28px">황금봉은 <b>관리자가 열어 준 회원</b>만 볼 수 있어요.</div>`;
    if (GOLDEN === null) { GOLDEN = false; loadGolden().then(rerender); }
    const o = goldOpt();
    if (o.pool?.purple && PURPLE === null) { PURPLE = false; loadPurple().then(rerender); }
    const head = `<div class="page-head"><div><h1>황금봉</h1><p class="lede">거래량이 확 터지면서 봉이 강하게 오른 자리예요. 키움 「황금봉」 수식 그대로 — 일봉은 <b>거래량 6배 · 시가대비 +5%</b>, 60분봉은 <b>3배 · +2%</b>, 5분봉은 확정 수식 <b>2배 초과 · +2% 초과~+10% 이하 · 거래대금 90억 초과</b>. 종목 풀은 <b>보라봉 500억↑</b> 안에서 먼저 보여드려요.</p></div>
      <div class="btn-row" style="margin-top:0"><a class="btn sm" href="#/history">알림 내역 →</a><a class="btn sm" href="#/entry">매수 타점 →</a><button class="btn sm" id="gold-refresh">새로고침</button></div></div>`;
    if (!GOLDEN) return head + `<div class="card empty">불러오는 중…</div>`;
    if (GOLDEN === "none" || !GOLDEN.rows) return head + `<div class="card empty">아직 황금봉 자료가 없어요. 장중·장 마감 뒤 자동으로 채워져요.</div>`;
    const G = GOLDEN;
    // 종목 풀: 🟣 보라봉(20봉 안·500억↑) · 💰 오늘 거래대금 상위(50위 안 또는 500억↑) — 둘 다 켜면 교집합
    const pOn = !!o.pool?.purple, aOn = !!o.pool?.amt;
    const asAll = amtSet();
    const ps = pOn ? purpleSet() : null, as = aOn ? asAll : null;
    const pool = poolSet(o, ps, as);
    const cnt = { d: goldRows({ ...o, tf: "d" }, pool).length, 60: goldRows({ ...o, tf: "60" }, pool).length, 5: goldRows({ ...o, tf: "5" }, pool).length };
    const all = goldRows(o, pool);
    const tot = goldRows({ ...o, tf: "all" }, pool).length;
    const allNoPool = goldRows({ ...o, tf: "all" }, null).length;
    // 1순위 필터 칩 숫자 — 제외 토글을 끈 상태에서 가려지는 줄 수 / 지금 보이는 줄 중 1,000억↑·52주 신고가 수
    const keptFirst = goldRows({ ...o, amt1000: false, hi52: false }, pool);
    const nExcl = goldRows({ ...o, excl: false, amt1000: false, hi52: false }, pool).filter((h) => goldExcl(h).length > 0).length;
    const nAmt1000 = keptFirst.filter((h) => goldMeta(h).amt1000).length;
    const nHi52 = keptFirst.filter((h) => goldMeta(h).flag != null).length;
    const fresh = all.filter((h) => h.days === 0).length;
    const rows = all.slice().sort({ recent: (a, b) => (a.days ?? 99) - (b.days ?? 99) || a.ago - b.ago || b.vx - a.vx, vx: (a, b) => b.vx - a.vx, amt: (a, b) => b.amt - a.amt }[o.sort]);
    const list = rows.slice(0, 200).map((h) => {
      const q = ALL[h.code] || {}, now = isNum(q.close) ? q.close : h.c;
      const vs = isNum(h.vs) ? h.vs : (h.c ? (now / h.c - 1) * 100 : null);
      const m = goldMeta(h), wl = goldWarns(h);
      const exExtra = o.excl === false ? goldExcl(h).filter((x) => !wl.includes(x)) : [];   // 제외를 끈 때만 스팩·점상 태그
      const warnTags = (o.excl === false ? wl : wl.filter((w) => !GOLD_WARN_EXCL.includes(w))).map((w) => ({ t: w, k: "alert" }));
      const tags = [agoTag(h.days), h.n > 1 ? `${h.n}회` : "", h.thin ? "거래 적음" : "", h.tf === "d" && h.date === G.today && !G.closed ? "진행 중" : "",
        m.amt1000 ? { t: "1,000억↑", k: "amt" } : "",
        m.flag === "break" ? { t: "52주 신고가 돌파", k: "hi" } : m.flag === "near" ? { t: "52주 신고가 근접", k: "hi-soft" } : "",
        ...warnTags, ...exExtra.map((x) => ({ t: x, k: "alert" }))].flat();
      return sigRow({ code: h.code, name: h.name, tf: h.tf, why: goldWhy(h, m), price: won(now),
        chg: isNum(vs) ? [pct(vs / 100, 1), cls(vs)] : null, tags });
    }).join("");
    const pill = (attr, val, label, on) => `<a class="chip ${on ? "on" : ""}" ${attr}="${val}" href="javascript:void 0">${label}</a>`;
    const poolNote = pOn && !ps ? `<p class="muted" style="font-size:12px;margin:-2px 2px 8px">보라봉 자료를 불러오는 중이에요. 불러오는 동안은 보라봉 조건 없이 보여드려요.</p>` : "";
    return head + `
      <div class="card section sig-sum">
        <div class="sig-cell"><span>일봉 황금봉</span><b class="num">${cnt.d}</b></div>
        <div class="sig-cell"><span>60분 황금봉</span><b class="num">${cnt[60]}</b></div>
        <div class="sig-cell"><span>5분 황금봉</span><b class="num">${cnt[5]}</b></div>
        <div class="sig-cell"><span>오늘 새로</span><b class="num" style="color:var(--accent-ink)">${fresh}</b></div>
      </div>
      <div class="card section">
        <div class="sig-pills"><span class="sig-lab">종목 풀</span>
          ${pill("data-gpool", "purple", `보라봉 500억↑${pOn ? ` <b class="num">${ps ? ps.size : "…"}</b>` : ""}`, pOn)}${pill("data-gpool", "amt", `거래대금 상위 <b class="num">${asAll.size}</b>`, aOn)}${pill("data-gpool", "all", `전체 종목 ${allNoPool}`, !pOn && !aOn)}
        </div>
        ${poolNote}
        <div class="sig-pills">
          ${pill("data-gtf", "all", `전체 ${tot}`, o.tf === "all")}${pill("data-gtf", "d", `일봉 ${cnt.d}`, o.tf === "d")}
          ${pill("data-gtf", "60", `60분 ${cnt[60]}`, o.tf === "60")}${pill("data-gtf", "5", `5분 ${cnt[5]}`, o.tf === "5")}
        </div>
        <div class="sig-pills sm"><span class="sig-lab">기준</span>
          ${pill("data-gloose", "0", "키움 수식", !o.loose)}${pill("data-gloose", "1", "느슨하게 (2배·+1%)", o.loose)}
        </div>
        <div class="sig-pills sm"><span class="sig-lab">봉 거래대금</span>
          ${[[0, "전체"], [1, "1억↑"], [5, "5억↑"]].map(([v, l]) => pill("data-gmin", v, l, o.min === v)).join("")}
        </div>
        <div class="sig-pills sm"><span class="sig-lab">1순위 필터</span>
          ${pill("data-gexcl", "1", `경고·스팩·점상 제외 <b class="num">${nExcl}</b>`, o.excl !== false)}${pill("data-gamt1000", "1", `1,000억↑ <b class="num">${nAmt1000}</b>`, !!o.amt1000)}${pill("data-ghi52", "1", `52주 신고가 <b class="num">${nHi52}</b>`, !!o.hi52)}
        </div>
        <div class="sig-pills sm" style="margin-bottom:0"><span class="sig-lab">정렬</span>
          ${[["recent", "최근"], ["vx", "거래량 배수"], ["amt", "거래대금"]].map(([k, l]) => pill("data-gsort", k, l, o.sort === k)).join("")}
        </div>
      </div>
      <div class="card section">
        ${rows.length ? `<div class="sig-list">${list}</div>${rows.length > 200 ? `<p class="muted" style="font-size:12px;margin:10px 2px 0">${rows.length}종목 중 상위 200종목만 보여요 · 조건을 좁혀 보세요</p>` : ""}`
        : `<div class="empty">${pOn || aOn ? "고른 종목 풀 안에는 지금 기준에 맞는 황금봉이 없어요. 종목 풀을 넓혀 보세요." : "지금 기준에 맞는 황금봉이 없어요."}</div>`}
        <p class="muted sig-note">일봉 = 거래량이 전일의 6배를 넘고 종가가 시가보다 5% 이상 오른 날 · 60분봉 = 전 봉의 3배를 넘고 2% 이상 오른 봉 · 5분봉 = 확정 수식 전 봉의 2배 초과·+2% 초과~+10% 이하·거래대금 90억 초과(B=((L+H+O+C)/4×V)/1e8)&nbsp;·
          분봉은 네이버 1분봉을 묶어 계산하고 봉 시가는 그 봉 첫 1분 가격을 써요(1분 이내 오차). 오른쪽 숫자는 <b>신호 봉 종가 대비 지금</b>이에요.<br>
          종목 풀: <b>보라봉</b> = 최근 20봉 안 보라봉(고가 +15% · 몸통 +9% · 폭 +15% · 거래대금 500억↑) 종목${pOn && PURPLE?.updated_at ? ` (${esc(String(PURPLE.updated_at).replace("T", " ").slice(0, 16))} 기준)` : ""} · <b>거래대금 상위</b> = 오늘 거래대금 50위 안 또는 500억↑. 두 개를 같이 켜면 두 조건을 모두 맞는 종목만 보여요.<br>
          1순위 필터: <b>경고·스팩·점상 제외</b>(기본 켜짐) = 관리종목·거래정지·단기과열·투자경고·투자위험 지정, 종목명 스팩·SPAC, 점상한가(최근 일봉 시·고·저·종 같음 + 전일 대비 25%↑) 종목을 숨겨요. 투자주의는 제외하지 않고 배지로만 표시해요. · <b>1,000억↑</b> = 당일 거래대금 1,000억 원 이상 · <b>52주 신고가</b> = 52주 위치 99.5%↑ 또는 종가 ≥ 52주 고가(돌파), 95%↑(근접).<br>
          ${esc(String(G.updated_at || "").replace("T", " ").slice(0, 16))} 기준 · ${G.closed ? "장 마감 확정" : "장중(마지막 봉은 아직 움직여요)"} · 15분마다 갱신</p>
      </div>`;
  }
  function wireGolden() {
    document.querySelectorAll("[data-gpool]").forEach((a) => a.addEventListener("click", () => {
      const k = a.dataset.gpool, p = { ...(goldOpt().pool || {}) };
      if (k === "all") { p.purple = false; p.amt = false; } else p[k] = !p[k];
      goldSet({ pool: p });
    }));
    document.querySelectorAll("[data-gtf]").forEach((a) => a.addEventListener("click", () => goldSet({ tf: a.dataset.gtf })));
    document.querySelectorAll("[data-gloose]").forEach((a) => a.addEventListener("click", () => goldSet({ loose: a.dataset.gloose === "1" })));
    document.querySelectorAll("[data-gmin]").forEach((a) => a.addEventListener("click", () => goldSet({ min: +a.dataset.gmin })));
    document.querySelectorAll("[data-gsort]").forEach((a) => a.addEventListener("click", () => goldSet({ sort: a.dataset.gsort })));
    document.querySelectorAll("[data-gexcl]").forEach((a) => a.addEventListener("click", () => goldSet({ excl: goldOpt().excl === false })));
    document.querySelectorAll("[data-gamt1000]").forEach((a) => a.addEventListener("click", () => goldSet({ amt1000: !goldOpt().amt1000 })));
    document.querySelectorAll("[data-ghi52]").forEach((a) => a.addEventListener("click", () => goldSet({ hi52: !goldOpt().hi52 })));
    document.getElementById("gold-refresh")?.addEventListener("click", () => { GOLDEN = null; GOLDEN_PUB = null; rerender(); });
  }

  // 홈 화면 '오늘의 신호' — 황금봉·보라봉으로 가는 문 (숫자는 이미 불러온 경우에만)
  function signalHomeCard() {
    if (!CAN_SIGNAL()) return "";
    const g = GOLDEN && typeof GOLDEN === "object" ? GOLDEN : null;
    const tile = (href, tf, n, sub) => `<a class="sig-tile" href="${href}"><span class="sbadge ${tf === "p" ? "purple" : "gold"}">${tf === "p" ? "보라봉" : `${SIG_TF[tf]} 황금봉`}</span>
      <b class="num">${n ?? ""}</b><span class="muted">${sub}</span></a>`;
    return `<div class="card section"><div class="card-head"><div><h2>오늘의 신호</h2><div class="muted" style="font-size:12.5px">거래량이 터진 자리만 모았어요 · 키움 「황금봉」 수식 + 보라봉</div></div>
        <a class="more" href="#/golden">황금봉 →</a></div>
      <div class="sig-home">
        ${tile("#/golden", "d", g?.strict?.d, "최근 20거래일")}
        ${tile("#/golden", "60", g?.strict?.["60"], "최근 14봉")}
        ${tile("#/golden", "5", g?.strict?.["5"], "최근 40봉")}
        ${tile("#/purple", "p", null, "20봉 안 선점")}
      </div></div>`;
  }

  // ------------------------------------------------------------ 매수 타점 (60분봉 · data/entry.json)
  // scripts/screen_entry.py 가 만든다 — 두 패턴을 나눠 보여준다.
  //   패턴 A: 일봉 5·10·20선 "안/위"에서 60분봉 황금봉 → 60분봉 RSI 과매도 + 스토캐스틱·MACD 골든크로스
  //   패턴 B: 일봉 20일선 "아래"에서 60분봉 RSI 과매도 + 반등 골든크로스
  let ENTRY = null, entryPat = "all", entryStat = "all";
  let HOME_ANA = null;   // v61: 홈 후보 자동 수집 대상 data/home_analysis.json
  let FORMULA = null;    // v60: 공통 포착·종가 복기 자료 data/formula_review.json
  let PULLBACK = null;   // v56: 「5·10일선 눌림 | K-Market 모의」 data/pullback.json
  const EN_ST = { trigger: "타점", near: "임박", watching: "대기", broken: "A 이탈", observe: "B 관찰" };
  function entryBadge(it) {
    const v = entryView(it);
    const bits = [];
    if (it.gold_bar) bits.push(`<span class="en-tag ${it.gold_bar.in_band ? "in" : "above"}">${esc(it.gold_bar.band)}</span>`);
    if (v.observe) bits.push(`<span class="en-tag below" title="일봉 20일선 아래 · 60분 RSI 과매도 — B 과매도 반등 관찰 목록 (기본 알림 꺼짐)">B 과매도 관찰</span>`);
    else if ((it.daily_ma || {}).below_ma20 === true) bits.push(`<span class="en-tag below" title="일봉 20일선 아래">20일선 아래</span>`);
    if (v.cross === "sync") bits.push(`<span class="en-tag sync" title="스토캐스틱·MACD가 같은 60분 확정봉에서 동시 상향 교차">동시 교차</span>`);
    else if (v.cross === "seq") bits.push(`<span class="en-tag seq" title="스토캐스틱·MACD 상향 교차가 1~2봉 차이 — 엄격 조건 아님">순차 교차</span>`);
    if (v.strict) bits.push(`<span class="en-tag strict" title="RSI(14) ≤ ${it.rsi?.strict_threshold ?? ENTRY?.params?.rsi_strict ?? 14} + 같은 60분 확정봉 동시 교차 — 엄격 조건 충족">엄격 충족</span>`);
    const tip = v.stat === "broken" ? " title=\"60분 확정 종가가 일봉 20일선 아래로 이탈 — 추세 눌림 후보 제외\"" : v.stat === "observe" ? " title=\"20일선 아래 과매도 반등 관찰 목록 — 기본 알림 꺼짐\"" : "";
    return `<span class="en-st ${esc(v.stat)}"${tip}>${EN_ST[v.stat] || esc(v.stat)}</span>${bits.join("")}`;
  }
  function entryCard(it) {
    const m = it.daily_ma || {}, r = it.rsi || {}, s = it.stoch || {}, mc = it.macd || {}, g = it.gold_bar;
    const v = entryView(it);
    const g6 = g ? `${Number(g.date.slice(5, 7))}/${Number(g.date.slice(8, 10))} ${esc(g.time)}` : "–";
    const maWhere = m.below_ma20 ? "20일선 아래" : m.above_all ? "3선 위" : "3선 사이";
    const cr = (val, ago) => (val ? (ago === 0 ? "골든 (이번 봉)" : `골든 ${ago}봉 전`) : "–");
    const rsiTh = r.strict_threshold ?? ENTRY?.params?.rsi_strict ?? 14;
    const rsiNote = r.strict_hit ? `RSI ${rsiTh} 이하 터치${v.strict ? " · 엄격 충족" : ""}` : r.touch ? `과매도(${ENTRY?.params?.rsi_oversold ?? 30} 이하) 터치` : "과매도 전";
    const fb = it.first_gold_bar;
    const fbPos = fb ? (fb.pos === "above_all" ? "3선 위" : fb.pos === "in_band" ? "3선 안" : "3선 아래") : "";
    const goldLine = it.gold_count > 0 ? `<div class="en-goldc">60분봉 황금봉 <b>${it.gold_count}회</b> · 첫 출발 <b>${fb ? `${Number(fb.date.slice(5, 7))}/${Number(fb.date.slice(8, 10))} ${esc(fb.time)}` : "–"}</b>${fb ? ` · 당시 ${fbPos}` : ""}</div>` : "";
    return `<a class="en-card" href="#/company/${it.code}">
      <div class="en-top">
        ${logoMark(it.code, it.name)}
        <div class="en-nm"><b>${esc(it.name)}</b><span class="num">${it.code}</span></div>
        <div class="en-bd">${entryBadge(it)}</div>
        <div class="en-px"><b class="num">${won(it.price)}</b><span class="num ${cls((it.rise || 0) / 100)}">${pct((it.rise || 0) / 100, 2)}</span></div>
      </div>
      <div class="en-mx">
        <div class="en-mi"><span>60분봉 황금봉</span><b class="num">${g6}</b><em>${g ? `${times(g.vx)} · ${bigWon(g.amt)}` : "황금봉 없음 (패턴 B)"}</em></div>
        <div class="en-mi"><span>일봉 5·10·20선</span><b>${maWhere}</b><em>5 ${won(m.ma5)} · 10 ${won(m.ma10)} · 20 ${won(m.ma20)}</em></div>
        <div class="en-mi"><span>60분 RSI</span><b class="num">${isNum(r.value) ? r.value.toFixed(1) : "–"} <small>· 최근 5봉 최저 ${isNum(r.rsi_min) ? r.rsi_min.toFixed(1) : "–"}</small></b><em>${rsiNote}</em></div>
        <div class="en-mi"><span>스토캐스틱 · MACD</span><b>스토 ${cr(s.recent, s.cross_ago)} · MACD ${cr(mc.recent, mc.cross_ago)}</b><em>K ${s.k ?? "–"} / D ${s.d ?? "–"} · MACD ${mc.macd ?? "–"} / 신호 ${mc.signal ?? "–"}</em></div>
      </div>
      ${goldLine}
      <div class="en-why">${esc(entryWhy(it))}</div>
    </a>`;
  }
  function entryHomeBanner() {
    return `<a class="card en-banner" href="#/entry"><b>60분봉 매수 타점</b><span class="muted">5·10·20선 안/위 황금봉(패턴 A) · 20일선 아래 과매도 반등(패턴 B)</span><span class="en-banner-go">보기 →</span></a>`;
  }
  // 2단계 · 「존(Zone) 포착」 미니 게이지 보드 (2026-12-25 개편)
  let entrySort = "default", entrySortDir = -1;
  const ENTRY_OPT_DEF = { excl: true, amt1000: false, hi52: false };
  const entryOpt = () => { try { return { ...ENTRY_OPT_DEF, ...JSON.parse(localStorage.getItem("km-entry-f") || "{}") }; } catch { return { ...ENTRY_OPT_DEF }; } };
  const entrySet = (patch) => { try { localStorage.setItem("km-entry-f", JSON.stringify({ ...entryOpt(), ...patch })); } catch {} rerender(); };
  function entryCards(it) {
    const meta = entryMeta(it), z = zoneState(it), o = entryOpt(), v = entryView(it);
    const m = it.daily_ma || {}, r = it.rsi || {}, s = it.stoch || {}, mc = it.macd || {}, g = it.gold_bar;
    const g6 = g ? `${Number(g.date.slice(5, 7))}/${Number(g.date.slice(8, 10))} ${esc(g.time)}` : "–";
    const maWhere = m.below_ma20 ? "20일선 아래" : m.above_all ? "3선 위" : "3선 사이";
    const cr = (val, ago) => (val ? (ago === 0 ? "골든 (이번 봉)" : `골든 ${ago}봉 전`) : "–");
    const rsiTh = r.strict_threshold ?? ENTRY?.params?.rsi_strict ?? 14;
    const rsiNote = r.strict_hit ? `RSI ${rsiTh} 이하 터치${v.strict ? " · 엄격 충족" : ""}` : r.touch ? `과매도(${ENTRY?.params?.rsi_oversold ?? 30} 이하) 터치` : "과매도 전";
    const fb = it.first_gold_bar;
    const fbPos = fb ? (fb.pos === "above_all" ? "3선 위" : fb.pos === "in_band" ? "3선 안" : "3선 아래") : "";
    const goldLine = it.gold_count > 0 ? `<div class="en-goldc">60분봉 황금봉 <b>${it.gold_count}회</b> · 첫 출발 <b>${fb ? `${Number(fb.date.slice(5, 7))}/${Number(fb.date.slice(8, 10))} ${esc(fb.time)}` : "–"}</b>${fb ? ` · 당시 ${fbPos}` : ""}</div>` : "";
    const warnTags = (o.excl === false ? meta.warns : meta.warns.filter((w) => !GOLD_WARN_EXCL.includes(w))).map((w) => `<span class="sig-tag alert">${esc(w)}</span>`).join("");
    const extraTags = o.excl === false ? meta.excl.filter((x) => !meta.warns.includes(x)).map((x) => `<span class="sig-tag alert">${esc(x)}</span>`).join("") : "";
    const tags = `${warnTags}${extraTags}${meta.amt1000 ? `<span class="sig-tag amt">1,000억↑</span>` : ""}${meta.flag === "break" ? `<span class="sig-tag hi">52주 신고가 돌파</span>` : meta.flag === "near" ? `<span class="sig-tag hi-soft">52주 신고가 근접</span>` : ""}`;
    return `<div class="en-card" data-go="#/company/${it.code}" data-code="${it.code}">
      <div class="en-top">
        ${logoMark(it.code, it.name)}
        <div class="en-nm"><b>${esc(it.name)}</b><span class="num">${it.code}</span></div>
        <div class="en-bd">${entryBadge(it)}${zoneBadge(z)}${tags}</div>
        <div class="en-px"><b class="num">${won(it.price)}</b><span class="num ${cls((it.rise || 0) / 100)}">${pct((it.rise || 0) / 100, 2)}</span></div>
      </div>
      ${zoneGauge(it)}
      <div class="en-mx">
        <div class="en-mi"><span>60분봉 황금봉</span><b class="num">${g6}</b><em>${g ? `${times(g.vx)} · ${bigWon(g.amt)}` : "황금봉 없음 (패턴 B)"}</em></div>
        <div class="en-mi"><span>일봉 5·10·20선</span><b>${maWhere}</b><em>5 ${won(m.ma5)} · 10 ${won(m.ma10)} · 20 ${won(m.ma20)}</em></div>
        <div class="en-mi"><span>60분 RSI</span><b class="num">${isNum(r.value) ? r.value.toFixed(1) : "–"} <small>· 최근 5봉 최저 ${isNum(r.rsi_min) ? r.rsi_min.toFixed(1) : "–"}</small></b><em>${rsiNote}</em></div>
        <div class="en-mi"><span>스토캐스틱 · MACD</span><b>스토 ${cr(s.recent, s.cross_ago)} · MACD ${cr(mc.recent, mc.cross_ago)}</b><em>K ${s.k ?? "–"} / D ${s.d ?? "–"} · MACD ${mc.macd ?? "–"} / 신호 ${mc.signal ?? "–"}</em></div>
      </div>
      ${goldLine}
      <div class="en-why">${esc(entryWhy(it))}</div>
      <div class="en-foot">
        <span class="en-amt">당일 거래대금 <b class="num">${meta.dayAmt != null ? bigWon(meta.dayAmt) : "–"}</b></span>
        <span class="en-theme">${esc(entryTheme(it.code))}</span>
        <button type="button" class="btn sm" data-sheet="${it.code}">요약</button>
      </div>
    </div>`;
  }
  function entryTheme(code) { return (CODE2THEMES[code] || [])[0]?.name || LMAP[code]?.[3] || "–"; }
  function entryTable(rows) {
    const th = (k, label) => `<th class="r sortable${entrySort === k ? " on" : ""}" data-esort="${k}">${label}${entrySort === k ? (entrySortDir === 1 ? " ▲" : " ▼") : ""}</th>`;
    return `<div class="table-wrap"><table class="en-table">
      <thead><tr><th class="sortable${entrySort === "name" ? " on" : ""}" data-esort="name">종목${entrySort === "name" ? (entrySortDir === 1 ? " ▲" : " ▼") : ""}</th><th>존 게이지 (B1 ma5 · B2 ma10 · B3 ma20 · 저항)</th>${th("rise", "상승률")}${th("amount", "거래대금")}${th("zone", "존 상태")}<th>테마</th><th>요약</th></tr></thead>
      <tbody>${rows.map((it) => {
        const meta = entryMeta(it), z = zoneState(it);
        return `<tr data-go="#/company/${it.code}" data-code="${it.code}">
          <td><div class="en-tcell">${logoMark(it.code, it.name)}<div><span class="stock-name">${esc(it.name)}</span><span class="code">${it.code}</span><div class="en-tsub">${entryBadge(it)}${meta.amt1000 ? `<span class="sig-tag amt">1,000억↑</span>` : ""}${meta.flag === "break" ? `<span class="sig-tag hi">52주 신고가 돌파</span>` : meta.flag === "near" ? `<span class="sig-tag hi-soft">52주 신고가 근접</span>` : ""}${meta.warns.map((w) => `<span class="sig-tag alert">${esc(w)}</span>`).join("")}</div></div></div></td>
          <td class="en-gcell">${zoneGauge(it)}</td>
          <td class="r num ${cls((it.rise || 0) / 100)}"><b>${pct((it.rise || 0) / 100, 2)}</b></td>
          <td class="r num">${meta.dayAmt != null ? bigWon(meta.dayAmt) : "–"}</td>
          <td>${zoneBadge(z)}</td>
          <td class="muted">${esc(entryTheme(it.code))}</td>
          <td><button type="button" class="btn sm" data-sheet="${it.code}">요약</button></td>
        </tr>`;
      }).join("")}</tbody></table></div>`;
  }
  function pageEntry(parts = []) {
    const head = `<div class="page-head"><div><h1>존(Zone) 포착 · 60분봉 매수 타점</h1><p class="lede">차트를 열기 전에 <b>3선 지지 구간(B1 ma5 · B2 ma10 · B3 ma20)</b>과 <b>현재가</b> 위치를 한 줄 미니 게이지로 보고, 60분봉 황금봉과 RSI·스토캐스틱·MACD가 만나는 자리를 찾아요. 참고용 정보이며 매수·매도 권유가 아니에요.</p></div>
      <div class="btn-row" style="margin-top:0"><a class="btn sm" href="#/history">알림 내역 →</a><a class="btn sm" href="#/jawsbar">죠스바 →</a><a class="btn sm" href="#/golden">황금봉 →</a><button class="btn sm" id="en-refresh">새로고침</button></div></div>`;
    if (ENTRY === null) { ENTRY = false; getJSON("entry.json").then((j) => { ENTRY = j || "none"; rerender(); }); }
    if (PULLBACK === null) { PULLBACK = false; getJSON("pullback.json").then((j) => { PULLBACK = j || "none"; rerender(); }); }
    const pbHtml = pullbackCard();
    if (ENTRY === false) return head + pbHtml + `<div class="card empty">불러오는 중…</div>`;
    if (!ENTRY || ENTRY === "none" || !Array.isArray(ENTRY.items)) return head + pbHtml + `<div class="card empty">아직 타점 자료가 없어요. 장중·장 마감 뒤 자동으로 채워져요.</div>`;
    const E = ENTRY, P = E.params || {}, items = E.items || [], o = entryOpt();
    const pat = entryPat, stat = entryStat;
    const metaOf = new Map(items.map((it) => [it.code, entryMeta(it)]));
    const viewOf = new Map(items.map((it) => [it.code, entryView(it)]));
    const vStat = (it) => viewOf.get(it.code).stat;
    const passF = (it, opt = o) => { const m = metaOf.get(it.code); return (opt.excl === false || m.excl.length === 0) && (!opt.amt1000 || m.amt1000) && (!opt.hi52 || m.flag != null); };
    const inPat = (it) => pat === "all" || (it.pattern || "").includes(pat);
    // v50: A 이탈(a_state/broken)은 주 후보에서 빼고 따로 모은다. B 관찰은 observe 상태로 남긴다.
    const live = items.filter((it) => vStat(it) !== "broken");
    const firstKept = live.filter((it) => passF(it));
    const patAll = firstKept.length, patA = firstKept.filter((it) => (it.pattern || "").includes("A")).length, patB = firstKept.filter((it) => (it.pattern || "").includes("B")).length;
    const baseItems = live.filter(inPat);
    const kept = baseItems.filter((it) => passF(it));
    const nExcl = baseItems.filter((it) => metaOf.get(it.code).excl.length > 0).length;
    const keptOff = baseItems.filter((it) => passF(it, { ...o, amt1000: false, hi52: false }));
    const n1000 = keptOff.filter((it) => metaOf.get(it.code).amt1000).length;
    const nHi = keptOff.filter((it) => metaOf.get(it.code).flag != null).length;
    const broken = items.filter((it) => vStat(it) === "broken" && inPat(it) && passF(it));
    const pc = { trigger: 0, near: 0, watching: 0, observe: 0, broken: broken.length };
    kept.forEach((it) => { const s = vStat(it); if (s in pc) pc[s]++; });
    const rows = stat === "broken" ? broken : kept.filter((it) => stat === "all" || vStat(it) === stat);
    const zrank = { reached: 0, near: 1, wait: 2, below: 3, none: 4 };
    const ranked = rows.map((it) => ({ it, meta: metaOf.get(it.code), z: zoneState(it) }));
    const cmp = {
      rise: (a, b) => (a.it.rise || 0) - (b.it.rise || 0),
      amount: (a, b) => (a.meta.dayAmt ?? -1) - (b.meta.dayAmt ?? -1),
      zone: (a, b) => (zrank[a.z.state] ?? 4) - (zrank[b.z.state] ?? 4),
      name: (a, b) => String(a.it.name).localeCompare(String(b.it.name), "ko"),
    }[entrySort];
    if (cmp) ranked.sort((a, b) => cmp(a, b) * entrySortDir);
    const sortedRows = ranked.map((x) => x.it);
    const zAll = { reached: 0, near: 0, wait: 0, below: 0 };
    [...kept, ...broken].forEach((it) => { const st = zoneState(it).state; if (st in zAll) zAll[st]++; });
    const avgRise = rows.length ? rows.reduce((a, it) => a + (it.rise || 0), 0) / rows.length / 100 : null;
    const sumAmt = rows.reduce((a, it) => a + (metaOf.get(it.code).dayAmt || 0), 0);
    const chip = (attr, v, label, on) => `<a class="chip ${on ? "on" : ""}" ${attr}="${v}" href="javascript:void 0">${label}</a>`;
    const statCell = (k, label) => `<button type="button" class="en-cell ${k}${stat === k ? " on" : ""}" data-enstat="${k}" title="눌러서 이 상태만 보기"><span>${label}</span><b class="num">${pc[k] ?? 0}</b></button>`;
    return head + pbHtml + `
      <div class="card section en-sum">
        <div class="en-rule">현재 파라미터 <b>RSI ${P.rsi_period}(${P.rsi_oversold}) · Stoch ${P.stoch_k},${P.stoch_slow_k},${P.stoch_slow_d} · MACD ${P.macd_fast},${P.macd_slow},${P.macd_signal}</b> — 1차 표준값 · 일봉 5·10·20선 기준 · 60분봉 황금봉(거래량 ${P.gold_vx}배 · 시가대비 +${P.gold_rise}%↑) 최근 ${P.valid_days}거래일</div>
        <div class="sig-pills">
          <span class="sig-lab">패턴</span>
          ${chip("data-enpat", "all", `전체 <b class="num">${patAll}</b>`, pat === "all")}
          ${chip("data-enpat", "A", `패턴 A · 5·10·20선 안/위 황금봉 <b class="num">${patA}</b>`, pat === "A")}
          ${chip("data-enpat", "B", `패턴 B · 20일선 아래 반등 <b class="num">${patB}</b>`, pat === "B")}
        </div>
        <div class="en-cells">${statCell("trigger", "타점 발사")}${statCell("near", "임박")}${statCell("watching", "관심 대기")}${statCell("observe", "B 관찰")}</div>
        <div class="sig-pills sm" style="margin:8px 0 0"><span class="sig-lab">상태</span>
          ${chip("data-enst", "all", `전체 ${(pc.trigger || 0) + (pc.near || 0) + (pc.watching || 0) + (pc.observe || 0)}`, stat === "all")}
          ${chip("data-enst", "trigger", "타점", stat === "trigger")}${chip("data-enst", "near", "임박", stat === "near")}${chip("data-enst", "watching", "대기", stat === "watching")}
          ${pc.observe ? chip("data-enst", "observe", `B 관찰 ${pc.observe}`, stat === "observe") : ""}${pc.broken ? chip("data-enst", "broken", `A 이탈 ${pc.broken}`, stat === "broken") : ""}
        </div>
        <div class="sig-pills sm" style="margin-bottom:0"><span class="sig-lab">1순위 필터</span>
          ${chip("data-eexcl", "1", `경고·스팩·점상 제외 <b class="num">${nExcl}</b>`, o.excl !== false)}
          ${chip("data-eamt1000", "1", `1,000억↑ <b class="num">${n1000}</b>`, !!o.amt1000)}
          ${chip("data-ehi52", "1", `52주 신고가 <b class="num">${nHi}</b>`, !!o.hi52)}
        </div>
        <div class="en-avgline"><span>존 <b class="num">도달 ${zAll.reached}</b> · <b class="num">근접 ${zAll.near}</b> · <b class="num">대기 ${zAll.wait}</b> · <b class="num" style="color:var(--up-ink)">이탈 ${zAll.below}</b></span><span>평균 상승률 <b class="num ${cls(avgRise)}">${pct(avgRise, 2)}</b></span><span>당일 거래대금 합 <b class="num">${bigWon(sumAmt)}</b></span></div>
      </div>
      ${banDetailHtml(parts[1] === "ban")}
      <div class="card section en-board">
        ${rows.length ? `<div class="en-desktop">${entryTable(sortedRows)}</div><div class="en-mobile"><div class="en-list">${sortedRows.map(entryCards).join("")}</div></div>` : `<div class="empty">${stat === "broken" ? "A 이탈로 제외된 종목이 없어요." : "조건에 딱 맞는 매수 타점이 아직 없어요."}</div>`}
        ${stat !== "broken" && broken.length ? `<details class="sig-detail"><summary>A 이탈 — 60분 확정 종가가 20일선 아래로 제외된 종목 ${broken.length}${pc.observe ? ` · B 과매도 관찰 포함` : ""}</summary><div class="en-list" style="margin-top:10px">${broken.map(entryCards).join("")}</div></details>` : ""}
        <p class="muted sig-note">v50 판정 — 가격 위치는 <b>하단 이탈</b>을 먼저 봐요. <b>도달</b> = 하단 ≤ 현재가 ≤ 상단(3선 안), <b>근접</b> = 상단 위 3% 안, <b>대기</b> = 그보다 위, <b>이탈</b> = 하단(최솟값) 아래 → 추세 눌림 후보에서 제외.<br>
          패턴 A(추세 눌림) = 일봉 5·10·20선 안/위에서 60분봉 황금봉이 뜬 뒤, 60분봉 RSI 과매도(최근 5봉 ≤ ${P.rsi_oversold})와 스토캐스틱·MACD 골든크로스가 오는 자리 — 60분 확정 종가가 20일선 아래로 이탈하면 <b>A 이탈</b>로 제외 · 패턴 B(과매도 반등) = 일봉 20일선 아래 과매도 반등 관찰 목록(기본 알림 꺼짐) — A 이탈 기록을 덮어쓰지 않아요.<br>
          교차는 스토캐스틱·MACD가 같은 60분 확정봉에서 동시에 상향 교차하면 <b>동시 교차</b>, 1~2봉 차이면 <b>순차 교차</b> · <b>엄격 충족</b> = RSI(${P.rsi_period ?? 14}) ≤ ${P.rsi_strict} + 동시 교차일 때만.<br>
          미니 게이지: <b>B1=ma5 · B2=ma10 · B3=ma20</b> 3선 지지 구간(옅은 띠)과 현재가(빨간 점)·저항선(점선, 60분 황금봉 고가 또는 3선 상단) 위치를 같은 눈금으로 그려요.<br>
          1순위 필터: <b>경고·스팩·점상 제외</b>(기본 켜짐) · <b>1,000억↑</b> 당일 거래대금 1,000억 원 이상 · <b>52주 신고가</b> 52주 위치 99.5%↑(돌파) 또는 95%↑(근접).<br>
          ${esc(String(E.as_of || "").replace("T", " ").slice(0, 16))} 기준 · ${E.closed ? "장 마감 확정" : "장중(마지막 봉은 아직 움직여요)"} · 후보 ${E.pool?.total ?? "–"}종목 중 ${E.scanned ?? "–"}종목 스캔 · 자동 갱신(45분 쿨다운)</p>
      </div>`;
  }
  function wireEntry() {
    document.querySelectorAll("[data-enpat]").forEach((a) => a.addEventListener("click", () => { entryPat = a.dataset.enpat; rerender(); }));
    document.querySelectorAll("[data-enst]").forEach((a) => a.addEventListener("click", () => { entryStat = a.dataset.enst; rerender(); }));
    document.querySelectorAll("button[data-enstat]").forEach((b) => b.addEventListener("click", () => { entryStat = entryStat === b.dataset.enstat ? "all" : b.dataset.enstat; rerender(); }));
    document.querySelectorAll("[data-eexcl]").forEach((a) => a.addEventListener("click", () => entrySet({ excl: entryOpt().excl === false })));
    document.querySelectorAll("[data-eamt1000]").forEach((a) => a.addEventListener("click", () => entrySet({ amt1000: !entryOpt().amt1000 })));
    document.querySelectorAll("[data-ehi52]").forEach((a) => a.addEventListener("click", () => entrySet({ hi52: !entryOpt().hi52 })));
    document.querySelectorAll("[data-esort]").forEach((th) => th.addEventListener("click", () => {
      const k = th.dataset.esort;
      if (entrySort === k) entrySortDir *= -1; else { entrySort = k; entrySortDir = (k === "name" || k === "zone") ? 1 : -1; }
      rerender();
    }));
    document.querySelectorAll("[data-sheet]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); openStockSheet(b.dataset.sheet); }));
    document.getElementById("en-refresh")?.addEventListener("click", () => { delete cache["entry.json"]; ENTRY = null; ENTRY_MAP = null; GOLDEN = null; GOLDEN_PUB = null; rerender(); });
  }

  // ------------------------------------------------------------ 🟣 보라봉 (12/10 태욱 전략: 20봉 안 보라봉 종목에서 선점)
  // 보라봉 = 같은 날 ① 고가 ≥ 전일 종가 +15% ② 종가 ≥ 시가 +9% ③ 고가 ≥ 저가 +15% ④ 거래대금 ≥ 500억 (증권사 실제 값)
  // 편입 유지: 20봉 안 · 이탈: 21봉째. 매일 16:05 갱신 (최근 60거래일 저장 → 화면에서 기간·기준을 바꿔 봄)
  const PP_DEF = { win: 20, high: 15, body: 9, range: 15, amt: 500, sort: "recent", ver: 2 };
  // 예전 화면이 저장해 둔 기준(거래대금 1,000억 기본값)은 새 기본값 500억으로 한 번만 옮겨요 — 그 뒤로는 고른 값을 그대로 씀
  const ppOpt = () => {
    try {
      const s = JSON.parse(localStorage.getItem("km-purple2") || "{}");
      const o = { ...PP_DEF, ...s };
      if (s.ver !== PP_DEF.ver) { o.amt = PP_DEF.amt; o.ver = PP_DEF.ver; }
      return o;
    } catch { return { ...PP_DEF }; }
  };
  function pagePurple() {
    if (!CAN_SIGNAL()) return `<div class="card empty" style="padding:28px">보라봉은 <b>관리자가 열어 준 회원</b>만 볼 수 있어요.</div>`;
    if (PURPLE === null) { PURPLE = false; loadPurple().then(rerender); }
    const o = ppOpt();
    const head = `<div class="page-head"><div><h1>보라봉</h1><p class="lede">최근 ${o.win}봉 안에 보라봉이 나온 종목이에요. 이 안에서 선점할 종목을 고르세요. 참고용 정보이며 매수·매도 권유가 아니에요.</p></div>
      <button class="btn sm" id="pp-refresh">새로고침</button></div>`;
    if (!PURPLE) return head + `<div class="card empty">불러오는 중…</div>`;
    const ev = (PURPLE.events || []).filter((e) => e.ago !== null && e.ago !== undefined && e.ago < o.win && e.high_pct >= o.high && e.body_pct >= o.body && e.range_pct >= o.range && e.amt >= o.amt * 1e8);
    const by = {};
    for (const e of ev) (by[e.code] ||= []).push(e);
    const rows = Object.values(by).map((es) => {
      const e = es.reduce((a, b) => (b.date > a.date ? b : a)), q = ALL[e.code] || {}, now = isNum(q.close) ? q.close : e.last_close;
      return { e, n: es.length, now, vsC: now / e.c - 1, toH: e.h / now - 1, todayAmt: q.amount, chg: q.chg };
    });
    const sorters = { recent: (a, b) => a.e.ago - b.e.ago || b.e.amt - a.e.amt, near: (a, b) => Math.abs(a.vsC) - Math.abs(b.vsC), amt: (a, b) => b.e.amt - a.e.amt, count: (a, b) => b.n - a.n || a.e.ago - b.e.ago };
    rows.sort(sorters[o.sort] || sorters.recent);
    const fresh = rows.filter((r) => r.e.ago === 0).length, leaving = rows.filter((r) => r.e.ago >= o.win - 2).length;
    const num = (k, l, w = 56) => `<label class="pp-f">${l}<input data-pk="${k}" type="number" value="${o[k]}" style="width:${w}px"></label>`;
    const custom = o.high !== PP_DEF.high || o.body !== PP_DEF.body || o.range !== PP_DEF.range || o.amt !== PP_DEF.amt;
    const pill = (attr, val, label, on) => `<a class="chip ${on ? "on" : ""}" ${attr}="${val}" href="javascript:void 0">${label}</a>`;
    const list = rows.map(({ e, n, now, vsC, toH }) => sigRow({
      code: e.code, name: e.name, tf: "p",
      why: `${esc(e.date.slice(5).replace("-", "/"))} · 고가 <b>+${e.high_pct}%</b> · 몸통 <b>+${e.body_pct}%</b> · 거래대금 <b>${won(e.amt / 1e8)}억</b>`,
      price: won(now), chg: [pct(vsC, 1), cls(vsC)],
      tags: [e.ago === 0 ? "오늘" : `${e.ago}봉 전`, n > 1 ? `${n}회` : "", toH > 0 ? `고가까지 ${pct(toH, 1)}` : "고가 돌파"],
    })).join("");
    return head + `
      <div class="card section sig-sum">
        <div class="sig-cell"><span>편입 종목</span><b class="num">${rows.length}</b></div>
        <div class="sig-cell"><span>오늘 새로 편입</span><b class="num" style="color:var(--purple-ink)">${fresh}</b></div>
        <div class="sig-cell"><span>곧 이탈 (${o.win - 2}~${o.win - 1}봉)</span><b class="num">${leaving}</b></div>
        <div class="sig-cell"><span>기간</span><b class="num">${o.win}봉</b></div>
      </div>
      <div class="card section">
        <div class="sig-pills"><span class="sig-lab">기간</span>${[5, 10, 20, 60].map((w) => pill("data-pwin", w, `${w}봉`, o.win === w)).join("")}</div>
        <div class="sig-pills sm"><span class="sig-lab">거래대금</span>${[[500, "500억↑"], [1000, "1,000억↑"], [2000, "2,000억↑"], [3000, "3,000억↑"]].map(([v, l]) => pill("data-pamt", v, l, o.amt === v)).join("")}</div>
        <div class="sig-pills sm"><span class="sig-lab">정렬</span>${[["recent", "최근 발생"], ["near", "보라봉 종가 근처"], ["amt", "거래대금"], ["count", "횟수"]].map(([k, l]) => pill("data-psort", k, l, o.sort === k)).join("")}</div>
        <details ${custom ? "open" : ""} style="margin:8px 0 0"><summary class="muted" style="cursor:pointer;font-size:12.5px;font-weight:700">기준 바꾸기${custom ? " (바뀜)" : ""}</summary>
          <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px">${num("high", "고가(전일 종가 대비) %")} ${num("body", "시가→종가 %")} ${num("range", "저가→고가 %")} ${num("amt", "거래대금 억", 72)}
          <a class="chip" data-preset href="javascript:void 0">기본값</a></div></details>
      </div>
      <div class="card section">
        ${rows.length ? `<div class="sig-list">${list}</div>` : `<div class="empty">조건에 맞는 보라봉 종목이 없어요.</div>`}
        <details class="sig-detail"><summary>숫자로 보기 (시가·고가·저가·종가·오늘 거래대금)</summary>
          ${rows.length ? `<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>종목</th><th class="r">보라봉 횟수</th><th class="r">거래대금</th><th class="r">시가</th><th class="r">고가</th><th class="r">저가</th><th class="r">종가</th><th class="r">지금</th><th class="r">고가까지</th><th class="r">오늘 거래대금</th></tr></thead><tbody>
            ${rows.slice(0, 200).map(({ e, n, now, toH, todayAmt, chg }) => `<tr class="link" data-go="#/company/${e.code}"><td><span class="stock-name">${esc(e.name)}</span></td><td class="r num">${n}</td>
              <td class="r num">${won(e.amt / 1e8)}억</td><td class="r num">${won(e.o)}</td><td class="r num up">${won(e.h)}</td><td class="r num">${won(e.l)}</td><td class="r num">${won(e.c)}</td>
              <td class="r num">${won(now)} <span class="${cls(chg)}" style="font-size:11.5px">${isNum(chg) ? pct(chg, 1) : ""}</span></td>
              <td class="r num">${toH > 0 ? pct(toH, 1) : '<b class="up">돌파</b>'}</td><td class="r num">${isNum(todayAmt) && todayAmt ? won(todayAmt / 1e8) + "억" : ""}</td></tr>`).join("")}</tbody></table></div>`
            : `<div class="empty">표시할 종목이 없어요.</div>`}
        </details>
        <p class="muted sig-note">보라봉 = 같은 날 4가지 모두: 고가 ≥ 전일 종가 +${o.high}% · 종가 ≥ 시가 +${o.body}% · 고가 ≥ 저가 +${o.range}% · 거래대금 ≥ ${won(o.amt)}억(증권사 실제 값) · 편입 ${o.win}봉 유지, ${o.win + 1}봉째 이탈 · 오른쪽 숫자는 <b>보라봉 종가 대비 지금</b>이에요.
          ${esc(String(PURPLE.updated_at || "").replace("T", " ").slice(0, 16))} 기준${PURPLE.confirmed === false ? " (마지막 날은 장중 미완성 봉)" : ""} · 매일 16:05 갱신</p>
      </div>`;
  }
  function wirePP() {
    const save = (x) => { try { localStorage.setItem("km-purple2", JSON.stringify(x)); } catch { /* 이번 화면만 적용 */ } rerender(); };
    document.querySelectorAll("[data-pwin]").forEach((a) => a.addEventListener("click", () => save({ ...ppOpt(), win: +a.dataset.pwin })));
    document.querySelectorAll("[data-pamt]").forEach((a) => a.addEventListener("click", () => save({ ...ppOpt(), amt: +a.dataset.pamt })));
    document.querySelectorAll("[data-psort]").forEach((a) => a.addEventListener("click", () => save({ ...ppOpt(), sort: a.dataset.psort })));
    document.querySelectorAll("[data-pk]").forEach((i) => i.addEventListener("change", () => save({ ...ppOpt(), [i.dataset.pk]: +i.value || 0 })));
    document.querySelector("[data-preset]")?.addEventListener("click", () => save({ ...PP_DEF, win: ppOpt().win, sort: ppOpt().sort }));
    document.getElementById("pp-refresh")?.addEventListener("click", () => { PURPLE = null; rerender(); });
  }

  async function pageSignals(kind, day) {
    if (!CAN_SIGNAL()) return `<div class="card empty" style="padding:28px">실시간 신호는 <b>관리자가 열어 준 회원</b>만 볼 수 있어요.</div>`;
    await loadSignals();
    const K = SIG_KIND[kind] ? kind : "all";
    const days = [...new Set(SIGNALS.map((x) => x.date))].sort().reverse();
    const d = day && days.includes(day) ? day : days[0];
    const list = SIGNALS.filter((x) => x.date === d && (K === "all" || x.kind === K));
    const cnt = (k) => SIGNALS.filter((x) => x.date === d && (k === "all" || x.kind === k)).length;
    const tabs = [["all", "전체"], ...Object.entries(SIG_KIND).map(([k, [, l]]) => [k, l]), ["purple", "보라봉"], ["watch", "눌림목 관찰 후보"]];
    let body;
    if (kind === "purple") body = purpleBody();
    else if (kind === "watch") {
      if (SIGNAL_CAND === null) { SIGNAL_CAND = []; SB.from("signal_cand").select("code,name,base,trend,inside,alerted_date,last_price").order("name").then((r) => { if (!r.error) { SIGNAL_CAND = r.data; rerender(); } }); }
      body = SIGNAL_CAND.length ? `<div class="table-wrap"><table><thead><tr><th>종목</th><th class="r">현재가</th><th class="r">오늘</th><th>기준봉</th><th>추세</th><th>상태</th></tr></thead><tbody>
        ${SIGNAL_CAND.map((c) => { const q = ALL[c.code] || {}; return `<tr class="link" data-go="#/company/${c.code}"><td>${logoMark(c.code, c.name)}<span class="stock-name">${esc(c.name)}</span></td>
          <td class="r num">${isNum(q.close) ? won(q.close) : ""}</td><td class="r num ${cls(q.chg)}">${pct(q.chg, 2)}</td>
          <td class="num">${esc(String(c.base?.date || "").slice(5).replace("-", "/"))} 고가 +${c.base?.high_pct ?? ""}%</td><td>${esc(c.trend || "")}</td>
          <td>${c.alerted_date ? `<span class="badge acc">오늘 신호</span>` : c.inside ? `<span class="badge">구간 안</span>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
        <p class="muted" style="font-size:12px;margin-top:8px">매일 16:05 조건 검색으로 정해지고, 장중 1분마다 60분봉 5·10선 진입을 확인해요.</p>` : `<div class="empty">후보는 평일 16:05에 정해져요.</div>`;
    } else {
      body = list.length ? `<div class="table-wrap"><table><thead><tr><th>시각</th><th>신호</th><th>종목</th><th class="r">신호 가격</th><th class="r">지금</th><th class="r">신호 뒤</th><th>내용</th></tr></thead><tbody>
        ${list.map((x) => { const q = ALL[x.code] || {}, after = isNum(q.close) && x.price ? q.close / x.price - 1 : null, [ic, l] = SIG_KIND[x.kind] || ["", x.kind];
          return `<tr class="link" data-go="#/company/${x.code}"><td class="num muted">${x.kind === "golden" ? "장 마감" : esc(new Date(x.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false }))}</td>
          <td><span class="badge">${l}</span></td><td>${logoMark(x.code, x.name)}<span class="stock-name">${esc(x.name)}</span></td>
          <td class="r num">${won(x.price)}</td><td class="r num">${isNum(q.close) ? won(q.close) : ""} <span class="${cls(q.chg)}">${pct(q.chg, 2)}</span></td>
          <td class="r num ${cls(after)}"><b>${after === null ? "" : pct(after, 2)}</b></td><td style="font-size:12.5px">${sigDesc(x)}</td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">${d ? "이 날은 이 종류 신호가 없어요." : "아직 쌓인 신호가 없어요. 평일 장중에 조건이 맞으면 여기에 모여요."}</div>`;
    }
    return `<div class="page-head"><div><h1>신호</h1><p class="lede">조건에 맞은 종목이 종류별로 모여요. 휴대폰에는 "새 신호가 모였어요" 요약만 가요. 참고용 정보이며 매수·매도 권유가 아니에요.</p></div>
        <button class="btn sm" id="sig-refresh">새로고침</button></div>
      ${signalCard()}
      <div class="seg" style="display:flex;flex-wrap:wrap;gap:4px">${tabs.map(([k, l]) => `<a class="${(kind === "watch" || kind === "purple" ? kind : K) === k ? "on" : ""}" href="#/signals/${k}${k !== "watch" && k !== "purple" && d ? "/" + d : ""}" style="padding:6px 10px">${l}${k !== "watch" && k !== "purple" ? ` <b class="num">${cnt(k)}</b>` : ""}</a>`).join("")}</div>
      ${kind !== "watch" && kind !== "purple" && days.length ? `<div class="chips section" style="margin-top:10px">${days.slice(0, 10).map((x) => `<a class="chip ${x === d ? "on" : ""}" href="#/signals/${K}/${x}">${x.slice(5).replace("-", "/")}</a>`).join("")}</div>` : ""}
      <div class="card section">${body}</div>`;
  }

  // ------------------------------------------------------------ 관리자: 회원 관리
  let adminTab = "pending";
  async function pageAdmin() {
    const r = await SB.from("profiles").select("*").order("created_at", { ascending: false });
    if (r.error) return `<div class="empty">회원 정보를 불러오지 못했어요: ${esc(r.error.message)}</div>`;
    const all = r.data, by = (s) => all.filter((p) => p.status === s);
    PENDING_N = by("pending").length; renderAuthButton();
    const age = (b) => { if (!b) return ""; const d = new Date(b), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return `만 ${a}세`; };
    const list = by(adminTab);
    ADMIN_MEMBERS = all;
    const notice = `<details class="card section notice-box"><summary><b>알람 보내기</b> <span class="muted" style="font-size:12.5px">승인된 회원 ${by("approved").filter((p) => !p.is_admin).length}명</span></summary>
      <form id="nform" class="form" style="margin-top:12px">
        <label>받는 사람<select name="to"><option value="all">승인된 회원 전체</option>${by("approved").filter((p) => !p.is_admin).map((p) => `<option value="${p.id}">${esc(p.name || p.email)}</option>`).join("")}</select></label>
        <label>제목<input name="title" required maxlength="80" placeholder="예: 오늘 반도체 테마 주목"></label>
        <label>내용<textarea name="body" rows="3" maxlength="500"></textarea></label>
        <label>링크 (선택)<input name="link" placeholder="#/themes 또는 https://..."></label>
        <div class="form-msg"></div><button class="btn primary" type="submit">보내기</button></form></details>`;
    return `<div class="page-head"><div><h1>회원 관리</h1><p class="lede">가입 신청을 확인하고 승인하면 테마·뉴스·종목 점수가 열려요. 전화번호를 눌러 바로 전화·문자로 본인 확인할 수 있어요.</p></div></div>
      ${notice}
      <div class="seg" style="display:grid;grid-template-columns:repeat(3,1fr)">${[["pending", "승인 대기"], ["approved", "승인됨"], ["rejected", "거절"]].map(([k, l]) => `<button class="${adminTab === k ? "on" : ""}" data-atab="${k}">${l} <b class="num">${by(k).length}</b></button>`).join("")}</div>
      ${list.length ? `<div class="members">${list.map((p) => `<div class="card member">
        <div class="mhead"><b>${esc(p.name || "(이름 없음)")}</b>${p.is_admin ? `<span class="badge acc">관리자</span>` : ""}${p.provider === "kakao" ? `<span class="badge kakao-badge">카카오 인증</span>` : `<span class="badge">이메일</span>`}${!p.is_admin && (!p.phone || !p.agreed_at) ? `<span class="badge warn">정보 미입력</span>` : ""}<span class="muted num" style="margin-left:auto;font-size:12px">${esc((p.created_at || "").slice(0, 10))} 가입</span></div>
        <div class="minfo num">
          <span>${p.birth ? `${esc(p.birth)} (${age(p.birth)})` : "생년월일 없음"}</span><span>${esc(p.gender || "성별 없음")}</span>
          ${p.phone ? `<a href="tel:${esc(p.phone)}">전화 ${esc(p.phone)}</a><a href="sms:${esc(p.phone)}">문자</a>` : `<span class="muted">전화번호 없음</span>`}
          <span class="muted">${esc(p.email || "")}</span></div>
        ${p.is_admin ? "" : `<div class="mact">
          ${p.status !== "approved" ? `<button class="btn primary sm" data-set="approved" data-id="${p.id}">승인</button>` : `<button class="btn sm" data-set="pending" data-id="${p.id}">승인 취소</button>`}
          ${p.status !== "rejected" ? `<button class="btn sm" data-set="rejected" data-id="${p.id}">거절</button>` : `<button class="btn sm" data-set="pending" data-id="${p.id}">대기로 되돌리기</button>`}</div>
          ${p.status === "approved" ? `<label class="pos-toggle"><input type="checkbox" data-pos="${p.id}" ${p.can_positive ? "checked" : ""}> 긍정·악재 뉴스 · 관심 테마 점수 보기 허용</label>
            <label class="pos-toggle"><input type="checkbox" data-sig="${p.id}" ${p.can_signal ? "checked" : ""}> 보라봉 보기 허용</label>` : ""}`}
      </div>`).join("")}</div>` : `<div class="empty">${adminTab === "pending" ? "승인 대기 중인 회원이 없어요." : "없어요."}</div>`}
      <p class="muted" style="font-size:12px;margin-top:12px">회원을 완전히 삭제하려면 Supabase → Authentication → Users 에서 삭제하세요 (회원 정보도 함께 지워져요).</p>`;
  }
  let ADMIN_MEMBERS = [];
  function wireAdmin() {
    document.querySelectorAll("[data-sig]").forEach((c) => c.addEventListener("change", async () => {
      c.disabled = true;
      const r = await SB.from("profiles").update({ can_signal: c.checked }).eq("id", c.dataset.sig);
      if (r.error) { alertBox("변경하지 못했어요: " + r.error.message); c.checked = !c.checked; c.disabled = false; return; }
      if (c.checked) await sendNotif([c.dataset.sig], "perm", "보라봉이 열렸어요", "상단 보라봉 버튼에서 20봉 안 보라봉 종목을 볼 수 있어요.", "#/purple");
      alertBox(c.checked ? "보라봉을 열어줬어요" : "보라봉을 닫았어요"); c.disabled = false;
    }));
    document.querySelectorAll("[data-pos]").forEach((c) => c.addEventListener("change", async () => {
      c.disabled = true;
      const r = await SB.from("profiles").update({ can_positive: c.checked }).eq("id", c.dataset.pos);
      if (r.error) { alertBox("변경하지 못했어요: " + r.error.message); c.checked = !c.checked; c.disabled = false; return; }
      if (c.checked) await sendNotif([c.dataset.pos], "perm", "긍정·악재 뉴스와 관심 테마 점수가 열렸어요", "이제 긍정·악재 뉴스와 관심 테마의 점수·시장 수준을 볼 수 있어요.", "#/news");
      alertBox(c.checked ? "긍정·악재 뉴스를 열어줬어요" : "긍정·악재 뉴스를 닫았어요"); c.disabled = false;
    }));
    document.getElementById("nform")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), out = e.target.querySelector(".form-msg");
      const to = fd.get("to"), ids = to === "all" ? ADMIN_MEMBERS.filter((p) => p.status === "approved" && !p.is_admin).map((p) => p.id) : [to];
      if (!ids.length) { out.textContent = "보낼 승인 회원이 없어요."; return; }
      out.textContent = "보내는 중…";
      const r = await sendNotif(ids, "notice", fd.get("title").trim(), fd.get("body").trim(), fd.get("link").trim());
      out.textContent = r.error ? "보내지 못했어요: " + r.error.message : `${ids.length}명에게 보냈어요`;
      if (!r.error) e.target.reset();
    });
    document.querySelectorAll("[data-atab]").forEach((b) => b.addEventListener("click", () => { adminTab = b.dataset.atab; rerender(); }));
    document.querySelectorAll("[data-set]").forEach((b) => b.addEventListener("click", async () => {
      const st = b.dataset.set;
      if (st === "rejected" && !confirm("이 회원의 가입을 거절할까요?")) return;
      b.disabled = true;
      const r = await SB.from("profiles").update({ status: st, approved_at: st === "approved" ? new Date().toISOString() : null }).eq("id", b.dataset.id);
      if (r.error) { alertBox("변경하지 못했어요: " + r.error.message); b.disabled = false; return; }
      if (st === "approved") await sendNotif([b.dataset.id], "approval", "가입이 승인됐어요", "이제 테마·섹터·뉴스·종목 점수를 모두 볼 수 있어요.", "#/themes");
      alertBox(st === "approved" ? "승인했어요" : st === "rejected" ? "거절했어요" : "대기로 바꿨어요");
      rerender();
    }));
  }

  // ------------------------------------------------------------ 라우터
  let WARNS = {};
  // 투자주의·경고·위험, 거래정지, 단기과열, 관리종목 표시 (한국투자증권 시장경고 정보, 매일 갱신)
  const warnBadge = (code) => (WARNS[code] || []).map((w) => `<span class="wbadge ${/위험|정지|관리/.test(w) ? "hi" : /경고/.test(w) ? "mid" : "lo"}" title="한국거래소 지정">${esc(w)}</span>`).join("");
  let ALLMETA = {}, LIVE = null, IDX_AT = null, IDX = null, SERIES = null, FX = null, FLASH = {}, SERVER_TS = null, TICK_TS = null;
  // 장중 15분 시세(data/live.json)를 전 종목 표에 덮어쓰기. 1주·1개월·3개월 수익률과 52주 위치는 가격 변화만큼 보정.
  function liveFix(o, close, chg, amount) {
      if (!o || !isNum(o.close) || o.close <= 0 || !isNum(close)) return;
      const f = close / o.close;
      ["r1w", "r1m", "r3m"].forEach((k) => { if (isNum(o[k])) o[k] = (1 + o[k]) * f - 1; });
      if (isNum(o.marcap)) o.marcap *= f;
      if (isNum(o.hi52) && close > o.hi52) o.hi52 = close;
      if (isNum(o.lo52) && close < o.lo52) o.lo52 = close;
      if (isNum(o.hi52) && isNum(o.lo52) && o.hi52 > o.lo52) o.pos52 = (close - o.lo52) / (o.hi52 - o.lo52);
      o.close = close; o.chg = chg;
      if (isNum(amount)) o.amount = amount;
  }
  function applyLive(L) {
    if (!L?.rows || (ALLMETA.as_of && L.date < ALLMETA.as_of)) return;
    const fix = liveFix;
    for (const [c, v] of Object.entries(L.rows)) { fix(ALL[c], v[0], v[1], v[2]); fix(MK.stocks?.[c], v[0], v[1], v[2]); }
    for (const g of [...(GROUPS?.themes || []), ...(GROUPS?.industries || [])]) {
      const ch = (g.codes || []).map((c) => ALL[c]?.chg).filter(isNum);
      if (ch.length) { g.chg = ch.reduce((a, b) => a + b, 0) / ch.length; g.rise = ch.filter((x) => x > 0).length; g.fall = ch.filter((x) => x < 0).length; }
    }
    const vs = Object.values(ALL);
    MK.breadth = { ...(MK.breadth || {}), up: vs.filter((v) => v.chg > 0).length, down: vs.filter((v) => v.chg < 0).length,
      high52: vs.filter((v) => (v.pos52 || 0) >= 0.995).length, low52: vs.filter((v) => isNum(v.pos52) && v.pos52 <= 0.005).length };
    if (L.kospi && isNum(L.kospi.close)) MK.kospi = { ...(MK.kospi || {}), close: L.kospi.close, chg: L.kospi.chg };
    LIVE = L;
  }
  async function rerender() { window.__kmKeepScroll = true; await route(); window.__kmKeepScroll = false; applyFlash(); renderDock(); }
  // 값이 바뀐 칸: 오르면 빨강, 내리면 파랑으로 잠깐 반짝
  function applyFlash() {
    for (const [c, d] of Object.entries(FLASH)) {
      document.querySelectorAll(`[data-px="${c}"]`).forEach((el) => { el.classList.remove("flash-up", "flash-down"); void el.offsetWidth; el.classList.add(d > 0 ? "flash-up" : "flash-down"); });
    }
    FLASH = {};
  }
  // ---------------- 하루·주간·월간 정리 + 다음 주 흐름 + 일정 (#/brief/탭/날짜)
  let JOURNAL = null, REVIEW = null;
  // 회원 전용 데이터 (Supabase member_data — 승인된 회원만 읽힘). 로그인 정보가 준비될 때까지 잠깐 기다림
  async function memberData() {
    const c = window.KM_CONFIG?.supabase;
    if (!c?.url) return {};
    if (!USER) return {};   // v51: 로그인 전에는 5초를 기다리지 않고 빈 값으로 바로 그린다
    for (let i = 0; i < 25 && !TOKEN; i++) await new Promise((r) => setTimeout(r, 200));
    if (!TOKEN) return {};
    try {
      const r = await fetch(`${c.url}/rest/v1/member_data?id=in.(journal,review)&select=id,data`, { headers: { apikey: c.anonKey, Authorization: `Bearer ${TOKEN}` }, cache: "no-store" });
      if (!r.ok) return {};
      return Object.fromEntries((await r.json()).map((x) => [x.id, x.data]));
    } catch { return {}; }
  }
  const gname = (kind, no) => (GROUPS?.[kind] || []).find((g) => g.no === no)?.name || `#${no}`;
  const SLOT = { open: "장 초반 (9시 20분)", am: "오전장 (11시)", close: "장 마감", nxt: "NXT 마감" };
  function rankTable(title, kind, list, href) {
    if (!list?.length) return "";
    return `<div class="rk"><div class="rk-h">${title}</div>${list.map(([no, chg, rise, fall], i) => `<a class="rk-row" href="#/market/g/${href}/${no}"><span class="rk-n num">${i + 1}</span><span class="rk-name">${esc(gname(kind, no))}</span>${isNum(rise) ? `<span class="rk-sub num"><span class="up">${rise}</span>/<span class="down">${fall}</span></span>` : ""}<span class="rk-v num ${cls(chg)}">${pct(chg, 1)}</span></a>`).join("")}</div>`;
  }
  function moverTable(title, list, withAmt) {
    if (!list?.length) return "";
    return `<div class="rk"><div class="rk-h">${title}</div>${list.map(([c, chg, amt], i) => `<a class="rk-row" href="#/company/${c}"><span class="rk-n num">${i + 1}</span><span class="rk-name">${esc(nameOf(c))}${warnBadge(c)}</span>${withAmt ? `<span class="rk-sub num">${bigWon(amt)}</span>` : ""}<span class="rk-v num ${cls(chg)}">${pct(chg, 1)}</span></a>`).join("")}</div>`;
  }
  function lineChart(series, label) {
    if (!series || series.length < 2) return "";
    const W = 600, H = 150, v = series.map((x) => x[1]), lo = Math.min(...v), hi = Math.max(...v);
    const x = (i) => (i / (series.length - 1)) * W, y = (a) => H - 8 - ((a - lo) / (hi - lo || 1)) * (H - 24);
    const d = series.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
    const ch = v[v.length - 1] / v[0] - 1, tone = cls(ch);
    return `<div class="lc"><div class="lc-h"><b>${label}</b> <span class="num">${idxFmt(v[v.length - 1])}</span> <span class="num ${tone}">${pct(ch, 1)}</span><span class="muted"> · 최근 ${series.length}거래일</span></div>
      <svg class="spark ${tone}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:150px"><path class="area" d="${d}L${W},${H}L0,${H}Z"/><path class="line" d="${d}"/></svg>
      <div class="lc-x muted num"><span>${esc(series[0][0])}</span><span>${esc(series[Math.floor(series.length / 2)][0])}</span><span>${esc(series[series.length - 1][0])}</span></div></div>`;
  }
  function eventCard(e, open) {
    const dd = new Date(e.date + "T00:00:00+09:00"), wd = "일월화수목금토"[dd.getDay()];
    return `<details class="ev" ${open ? "open" : ""}><summary><span class="ev-d num">${e.date.slice(5).replace("-", "/")} (${wd})</span><span class="ev-t">${esc(e.title)}</span>${e.tags.map((t) => `<span class="badge">${esc(t)}</span>`).join("")}</summary>
      <ol class="ev-steps"><li><b>일정</b> ${esc(e.steps[0])}</li><li><b>수급·리밸런싱</b> ${esc(e.steps[1])}</li><li><b>과거 패턴</b> ${esc(e.steps[2])}</li></ol></details>`;
  }
  function pageBrief(tab = "today", day) {
    const J = JOURNAL?.days || {}, R = REVIEW || {};
    const tabs = [["today", "오늘"], ["week", "이번 주"], ["month", "이번 달"], ["flow", "흐름"], ["next", "다음 주"], ["events", "일정"]];
    const head = `<div class="page-head"><div><h1>시장 정리</h1><p class="lede">장 초반·오전장·장 마감·NXT 마감 기록과 주간·월간 흐름, 다음 주 주목할 점을 한곳에 모았어요. 참고용 정보이며 매수·매도 권유가 아니에요.</p></div></div>
      <div class="seg section">${tabs.map(([k, l]) => `<a class="seg-b ${k === tab ? "on" : ""}" href="#/brief/${k}">${l}</a>`).join("")}</div>`;
    let body = "";
    if (tab === "today") {
      const days = Object.keys(J).sort().reverse();
      const d = day && J[day] ? day : days[0];
      if (!d) body = `<div class="card empty">오늘 기록은 9시 20분 브리핑부터 쌓여요.</div>`;
      else {
        const slots = ["open", "am", "close", "nxt"].filter((k) => J[d][k]);
        body = `<div class="day-pick section">${days.slice(0, 10).map((x) => `<a class="chip ${x === d ? "on" : ""}" href="#/brief/today/${x}">${x.slice(5).replace("-", "/")}</a>`).join("")}</div>
          ${slots.slice().reverse().map((k) => {
            const S = J[d][k], b = S.breadth || {}, tot = (b.up || 0) + (b.down || 0);
            return `<div class="card section"><div class="card-head"><h2>${SLOT[k]}</h2><span class="muted num">${esc(S.at.slice(11, 16))}</span></div>
              <div class="temp num">${isNum(S.kospi?.close) ? `<span>코스피 <b>${idxFmt(S.kospi.close)}</b> <b class="${cls(S.kospi.chg)}">${pct(S.kospi.chg, 2)}</b></span>` : ""}
                ${tot ? `<span>상승 <b class="up">${b.up.toLocaleString()}</b> · 하락 <b class="down">${b.down.toLocaleString()}</b> (${Math.round((b.up / tot) * 100)}%)</span>` : ""}
                ${isNum(b.high52) ? `<span>52주 신고가 <b>${b.high52}</b> · 신저가 <b>${b.low52}</b></span>` : ""}</div>
              <div class="rk-grid">${rankTable("강세 테마 TOP 5", "themes", S.themes?.top, "theme")}${rankTable("약세 테마 TOP 5", "themes", S.themes?.bottom, "theme")}
                ${rankTable("강세 업종 TOP 5", "industries", S.industries?.top, "industry")}${rankTable("약세 업종 TOP 5", "industries", S.industries?.bottom, "industry")}
                ${moverTable("급등 종목 TOP 10", S.gainers)}${moverTable("급락 종목 TOP 10", S.losers)}${moverTable("거래대금 TOP 10", S.active, true)}</div></div>`;
          }).join("")}`;
      }
    } else if (tab === "week" || tab === "month") {
      const P = R.periods?.[tab];
      body = !P ? `<div class="card empty">장 마감 뒤 자동 갱신에서 만들어져요.</div>` : `<div class="card section"><div class="card-head"><h2>${tab === "week" ? "이번 주" : "이번 달"} 한 줄 총평</h2><span class="muted num">${esc(P.from)} ~ ${esc(P.to)} · ${P.days}거래일</span></div>
          <p class="verdict">${esc(P.comment || "")}</p></div>
        <div class="card section"><div class="rk-grid">${rankTable("강세 테마", "themes", P.themes.top, "theme")}${rankTable("약세 테마", "themes", P.themes.bottom, "theme")}
          ${rankTable("강세 업종", "industries", P.industries.top, "industry")}${rankTable("약세 업종", "industries", P.industries.bottom, "industry")}</div></div>
        <div class="card section">${lineChart(R.index?.kospi, "코스피")}${lineChart(R.index?.kosdaq, "코스닥")}</div>`;
    } else if (tab === "flow") {
      const W = R.rotation?.weeks || [], M = R.rotation?.months || [];
      const row = (r) => `<div class="flow-row"><span class="flow-l num">${esc(r.label)}</span>${r.top.map(([no, chg], i) => `<a class="flow-c ${i ? "" : "first"}" href="#/market/g/theme/${no}">${esc(gname("themes", no))} <em class="num ${cls(chg)}">${pct(chg, 1)}</em></a>`).join("")}</div>`;
      body = !W.length ? `<div class="card empty">장 마감 뒤 자동 갱신에서 만들어져요.</div>` : `<div class="card section"><div class="card-head"><h2>주도 테마가 바뀐 흐름 · 주별</h2><span class="muted">각 주 1~3위</span></div>${W.slice().reverse().map(row).join("")}</div>
        <div class="card section"><div class="card-head"><h2>월별</h2></div>${M.slice().reverse().map(row).join("")}</div>
        <div class="card section">${lineChart(R.index?.kospi, "코스피")}${lineChart(R.index?.kosdaq, "코스닥")}</div>`;
    } else if (tab === "next") {
      const now = new Date(Date.now() + 9 * 3600000), d0 = now.toISOString().slice(0, 10), d7 = new Date(now.getTime() + 9 * 86400000).toISOString().slice(0, 10);
      const ev = (R.events || []).filter((e) => e.date >= d0 && e.date <= d7);
      body = `<div class="card section"><div class="card-head"><h2>다음 주 주목할 흐름</h2><span class="muted">규칙 기반 자동 정리</span></div>
          ${(window.KM_CONFIG?.outlook === false ? [] : R.outlook || []).map((o) => `<div class="ol"><span class="badge ${o.kind === "과열" || o.kind === "식는 중" ? "warn" : o.kind === "지속" || o.kind === "부상" ? "pos" : ""}">${esc(o.kind)}</span><span>${esc(o.text)}</span></div>`).join("") || `<div class="empty">장 마감 뒤 자동 갱신에서 만들어져요.</div>`}
          <p class="muted" style="font-size:12px;margin-top:10px">과거 흐름과 일정을 정리한 참고 자료예요. 특정 종목의 매수·매도를 권하지 않아요.</p></div>
        <div class="card section"><div class="card-head"><h2>다음 7일 일정</h2><a class="more" href="#/brief/events">35일 전체 →</a></div>${ev.map((e) => eventCard(e, true)).join("") || `<div class="empty">큰 일정이 없어요.</div>`}</div>`;
    } else {
      const P = R.patterns || {}, m = String(new Date(Date.now() + 9 * 3600000).getUTCMonth() + 1), mp = P.months?.[m];
      body = `${mp ? `<div class="card section"><div class="card-head"><h2>${m}월의 계절성</h2><span class="muted">코스피 ${esc(P.years || "")}</span></div><p class="verdict">지난 ${mp.n}번의 ${m}월에 코스피는 평균 <b class="${cls(mp.avg)}">${pct(mp.avg, 1)}</b>, 오른 해는 ${Math.round(mp.up * 100)}%였어요.</p></div>` : ""}
        <div class="card section"><div class="card-head"><h2>앞으로 35일 일정</h2><span class="muted">눌러서 ① 일정 ② 수급·리밸런싱 ③ 과거 패턴 보기</span></div>${(R.events || []).map((e) => eventCard(e, false)).join("") || `<div class="empty">일정을 불러오는 중이에요.</div>`}</div>`;
    }
    return head + body;
  }
  // ------------------------------------------------------------ 매매 루틴 (#/routine, 2026-12-25 · v49 2026-12-26)
  // 수급 매매 전략 보고서 요약 + 「돈·수·자·손」·하루 시황 루틴(핸드레이크)·15:00~15:20 종가베팅(뉴하트) 체크리스트
  // + 한 줄 복기 (이 기기에 날짜별 저장 — 기존 km-routine-v1 의 c 에 키만 더한다)
  const RT_KEY = "km-routine-v1";
  const RT_DAYS = ["일", "월", "화", "수", "목", "금", "토"];
  const RT_STEPS = [
    { k: "don", s: "돈", t: "돈이 몰린 종목만 본다", d: "거래대금 1,000억↑ (또는 평소 2배↑) · 관리·경고·스팩·점상은 제외" },
    { k: "su", s: "수", t: "진짜 수급이 붙었는지 본다", d: "외국인 + 연기금·투신·사모펀드 · 금융투자 착시 제외 · 3~5일 연속 매집 1순위" },
    { k: "ja", s: "자", t: "자리가 아니면 안 산다", d: "급등 추격 금지 · 눌림목(5·10·20일선, 3선 B1~B3)에서 분할 진입" },
    { k: "son", s: "손", t: "들어가기 전에 나갈 선부터 긋는다", d: "기준봉 저가·지지선 이탈 손절 · 조건 없으면 쉬기" },
  ];
  // v49 — 핸드레이크 하루 시황 루틴 (07:00 → 마감)
  const RT_SIHWANG = [
    { k: "si1", when: "07:00", t: "해외 스캔 (1~2분)", d: "인베스팅닷컴·키움 해외주식 — 빅테크·반도체·원전·바이오 + 나스닥 흐름" },
    { k: "si2", when: "08:00", t: "전 시나리오", d: "장전뉴스(삼프로TV 등) 보고 오늘 주도 섹터 1~2개 시나리오 작성" },
    { k: "si3", when: "장중", t: "장중 모니터링", d: "연합뉴스·핵심 텔레그램 1~2곳 속보 + 수급·프로그램만 확인" },
    { k: "si4", when: "마감", t: "마감·주간 점검", d: "매매일지 핵심 1줄 + 마감 시황 교차검증 · 주간 테마 일정(CB·유상증자·정부 정책)" },
  ];
  // v49 — 뉴하트 15:00~15:20 종가베팅(종배) 체크
  const RT_JONGBAE = [
    { k: "jb1", t: "대장주 확인", d: "실시간 거래대금 1~2위 섹터 대장주인가? (2등주·신규주 배제)" },
    { k: "jb2", t: "2회 돈 유입", d: "오전 급등 후 버티고, 오후에 거래대금이 재유입됐는가?" },
    { k: "jb3", t: "신고가 · 비중 조절", d: "일봉 신고가 돌파면 비중↑, 아니면 비중↓ (미수·신용 금지)" },
    { k: "jb4", t: "데드라인 · 익절 계획", d: "15:00~15:20 진입 · 다음날 돌파 추격 구간 +2~4% 익절 기준 설정" },
  ];
  const RT_COUNTS = { don: RT_STEPS.map((s) => s.k), sihwang: RT_SIHWANG.map((s) => s.k), jongbae: RT_JONGBAE.map((s) => s.k) };
  const rtDay = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const rtFmtDay = (iso) => { const [y, m, d] = iso.split("-").map(Number); const w = RT_DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]; return `${m}/${d} (${w})`; };
  function rtLoad() { try { const o = JSON.parse(localStorage.getItem(RT_KEY) || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; } }
  function rtSave(all) {
    const keep = {}; Object.keys(all).sort().slice(-60).forEach((k) => (keep[k] = all[k]));
    try { localStorage.setItem(RT_KEY, JSON.stringify(keep)); return true; } catch { return false; }
  }
  function rtRecentList(all) {
    const days = Object.keys(all).filter((k) => String(all[k]?.memo || "").trim()).sort().reverse().slice(0, 8);
    if (!days.length) return `<div class="rt-empty muted">아직 남긴 복기가 없어요. 오늘 한 줄부터 적어 보세요.</div>`;
    return `<div class="rt-recent">${days.map((k) => `<div class="rt-recent-row${k === rtDay() ? " today" : ""}"><span class="rt-recent-d num">${rtFmtDay(k)}${k === rtDay() ? " · 오늘" : ""}</span><p>${esc(all[k].memo)}</p></div>`).join("")}</div>`;
  }
  // 체크 항목 한 줄 — don: 글자(돈·수·자·손) / when: 시간(07:00·08:00·장중·마감) / num: 번호(1~4)
  function rtChecklist(list, checks, kind) {
    return list.map((s, i) => {
      const badge = kind === "when" ? `<span class="rt-time">${esc(s.when)}</span>` : `<span class="rt-letter">${kind === "don" ? esc(s.s) : i + 1}</span>`;
      const title = kind === "don" ? `${i + 1}. ${esc(s.t)}` : esc(s.t);
      return `<label class="rt-item${kind === "when" ? " rt-when" : ""}${checks[s.k] ? " done" : ""}" data-rt-item="${s.k}">
        <input type="checkbox" data-rtc="${s.k}" ${checks[s.k] ? "checked" : ""} aria-label="${esc(s.t)} 확인">
        <span class="rt-box" aria-hidden="true"></span>
        ${badge}
        <span class="rt-txt"><b>${title}</b><span>${esc(s.d)}</span></span>
      </label>`;
    }).join("");
  }
  function pageRoutine() {
    const today = rtDay(), all = rtLoad(), rec = all[today] || { c: {}, memo: "" }, checks = rec.c || {};
    const doneOf = (sec) => RT_COUNTS[sec].filter((k) => checks[k]).length;
    const done = doneOf("don"), doneSi = doneOf("sihwang"), doneJb = doneOf("jongbae");
    const stepHtml = rtChecklist(RT_STEPS, checks, "don");
    const acc = (title, sub, body) => `<details class="rt-acc"><summary><span>${title}</span>${sub ? `<span class="rt-acc-sub">${sub}</span>` : ""}</summary><div class="rt-acc-b">${body}</div></details>`;
    const fields = ["일자", "종가", "등락(대비)", "거래대금", "외국인", "기관계", "연기금등", "투신", "사모펀드", "개인"];
    const dimFields = ["금융투자", "기타금융", "은행", "내외국인", "거래량"];
    const memo = String(rec.memo || "");
    return `<div class="page-head"><div><h1>복기 · 매매 체크</h1><p class="lede">「돈 · 수 · 자 · 손」 수급 판단에 하루 <b>시황 루틴</b>과 <b>15:00~15:20 종가베팅</b> 체크를 더했어요. 급할 때도 이 순서대로만 확인해요.</p></div><span class="rt-date">${rtFmtDay(today)} 기준</span></div>
    ${pageRoutineTop()}
    <div class="card section" id="rt-check">
      <div class="card-head"><div><h2>오늘의 「돈 · 수 · 자 · 손」 체크</h2><div class="muted" style="font-size:12.5px">장 시작 전·장중·마감 뒤에 한 번씩만 확인하고 체크하세요.</div></div><span class="rt-prog"><b class="num" data-rt-progress="don">${done} / 4</b></span></div>
      <div class="rt-list">${stepHtml}</div>
      <div class="rt-memo-row" style="margin-top:12px"><span class="muted" id="rt-prog-note">${done === 4 ? "오늘 네 가지 모두 확인했어요. 이제 알림 온 가격만 보면 돼요." : done === 0 ? "위에서부터 하나씩 확인해 보세요." : "남은 항목을 하나씩 확인해 보세요."}</span><button class="btn sm" id="rt-reset" type="button">오늘 체크 초기화</button></div>
      <div class="rt-steps3">
        <div class="rt-step"><b>장전 5분</b><span>전날 관심종목 3개, 살 자리·손절선 적기</span></div>
        <div class="rt-step"><b>장중</b><span>급해서 추격매수 금지, 알림 온 가격만 대응</span></div>
        <div class="rt-step"><b>마감 10분</b><span>오늘 수급 체크 + 한 줄 복기 (원칙 지켰나?)</span></div>
      </div>
      <div class="rt-chant"><small>한 줄 암기</small>돈 없는 건 안 보고, 가짜 수급 거르고, 급등은 보내주고, 선 깨지면 나온다.</div>
    </div>
    <div class="card section" id="rt-sihwang">
      <div class="card-head"><div><h2>시황 루틴</h2><div class="rt-sub">핸드레이크 · 07:00부터 마감까지 하루 네 번만 확인</div></div><span class="rt-prog"><b class="num" data-rt-progress="sihwang">${doneSi} / 4</b></span></div>
      <div class="rt-list">${rtChecklist(RT_SIHWANG, checks, "when")}</div>
      <div class="rt-foot"><p class="rt-src">영상 출처 · <a href="https://www.youtube.com/watch?v=rOkHKzJBdWE" target="_blank" rel="noopener noreferrer">핸드레이크 하루 시황 루틴</a></p><button class="btn sm" type="button" data-rt-reset="sihwang">오늘 초기화</button></div>
    </div>
    <div class="card section" id="rt-jongbae">
      <div class="card-head"><div><h2>15:00~15:20 종가베팅 체크</h2><div class="rt-sub">뉴하트 · 타점보다 어떤 종목인지가 먼저</div></div><span class="rt-prog"><b class="num" data-rt-progress="jongbae">${doneJb} / 4</b></span></div>
      <div class="rt-rule"><span class="rt-ban">3시 이전 금지</span><span>진입은 <b>15:00~15:20</b> · 특히 <b>15:19</b> 안에서만</span></div>
      <div class="rt-list">${rtChecklist(RT_JONGBAE, checks, "num")}</div>
      <div class="rt-foot"><p class="rt-src">영상 출처 · <a href="https://www.youtube.com/watch?v=k1LrbQq4kDE" target="_blank" rel="noopener noreferrer">뉴하트 종가베팅</a> · <a href="https://www.youtube.com/watch?v=VhXWiuRA87Q" target="_blank" rel="noopener noreferrer">파동 갈고리</a></p><button class="btn sm" type="button" data-rt-reset="jongbae">오늘 초기화</button></div>
    </div>
    <div class="card section" id="rt-memo-card">
      <div class="card-head"><div><h2>한 줄 복기</h2><div class="muted" style="font-size:12.5px">장 마감 뒤 오늘 원칙을 지켰는지 한 문장으로 남겨요. 날짜별로 이 기기에 저장돼요.</div></div></div>
      <div class="rt-memo-wrap">
        <textarea class="rt-memo" id="rt-memo" rows="2" maxlength="200" placeholder="예: 급해서 추격할 뻔했지만, 손절선 먼저 적고 참았다.">${esc(memo)}</textarea>
        <div class="rt-memo-row"><button class="btn primary sm" id="rt-memo-save" type="button">복기 저장</button><span class="muted"><span id="rt-memo-count">${memo.length}</span> / 200자</span><span class="muted" id="rt-memo-state">${memo ? "오늘 복기 저장됨" : "저장 전"}</span></div>
      </div>
      <div id="rt-recent">${rtRecentList(all)}</div>
    </div>
    <div class="card section" id="rt-strategy">
      <div class="card-head"><div><h2>수급 매매 전략 보고서</h2><div class="muted" style="font-size:12.5px">진짜 수급 = <b>외국인 · 연기금등 · 투신 · 사모펀드</b> (금융투자 단타·차익거래 착시 제외, 기타법인은 자사주·오너 방어 참고)</div></div></div>
      <div class="table-wrap rt-table"><table>
        <thead><tr><th>전략</th><th>핵심 조건</th><th>노리는 구간</th></tr></thead>
        <tbody>
          <tr><td><b>① 쌍끌이 눌림</b></td><td>외인+기관 동시 매수, 개인 매도, 거래대금 2배↑</td><td>1~5일 스윙</td></tr>
          <tr><td><b>② 연속 매집</b></td><td>연기금·투신·사모·외인 중 2곳 이상 3~5일 연속 순매수</td><td>1~4주 추세</td></tr>
          <tr><td><b>③ 기타법인 방어</b></td><td>바닥권 자사주·대주주 순매수 (+ 외인·기관 매수 동반)</td><td>하방 지지</td></tr>
          <tr><td><b>④ 수급 이탈 회피</b></td><td>외인·기관 매도 전환 + 개인 매수, 급등 추격</td><td>진입 금지·청산</td></tr>
        </tbody>
      </table></div>
      <div style="margin-top:14px">
        ${acc("① 쌍끌이 첫날 → 눌림 매매", "가장 무난", `<p>거래대금이 평소 2배 이상 터지며 <b>외국인과 기관계가 같이 사고 개인이 파는 날</b>을 '기준일'로 잡아요.</p><ul><li><b>필수 필터</b> — 기관계 합계가 아니라 <b>연기금·투신·사모펀드</b>가 실제 플러스인지 확인 (금융투자 혼자 산 날은 패스)</li><li><b>진입</b> — 당일 급등 추격 대신, 다음 1~3일 거래량이 줄며 <b>5일선·기준일 시가 부근</b>까지 눌릴 때 분할 진입</li><li><b>청산</b> — 기준일 <b>저가 이탈 시 손절</b>, 외인·기관 합산 매도 전환 시 분할 익절</li></ul>`)}
        ${acc("② 연속 매집", "조용한 매집 → 돌파", `<p>주가 등락은 <b>-2%~+3%로 조용한데</b>, 연기금등·투신·사모펀드·외국인 중 <b>2곳 이상이 3~5거래일 연속 순매수</b>하는 종목이에요.</p><ul><li><b>장점</b> — 단발성 이슈가 아니라 중기 포지션 구축이라 변동성이 덜해요</li><li><b>진입</b> — 횡보 상단 돌파 or <b>10·20일선 지지</b> 확인 시</li><li><b>청산</b> — 주가가 못 오르는데 매집 주체가 <b>2일 연속 순매도</b>로 바뀌면 정리</li></ul>`)}
        ${acc("③ 바닥권 기타법인 방어 체크", "자사주·대주주", `<p>하락 끝자락에서 <b>기타법인</b> 순매수가 며칠 연속 찍히면 회사나 오너가 <b>주가 하방을 방어</b>하는 신호로 봐요.</p><ul><li>단독 진입보다는 <b>외인·기관 매수가 붙기 시작할 때 함께</b> 봐요</li></ul>`)}
        ${acc("④ 수급 이탈·역배열 회피 및 함정", "절대 들어가면 안 되는 자리", `<ul><li><b>급등일 추격</b> — +15~20% 이상 뛴 날 들어온 수급은 단타 물량 넘기기일 수 있어요</li><li><b>개인 독식</b> — 외인·기관이 파는데 개인만 강하게 받는 날은 물타기 금지 구간</li><li><b>거래대금 부족</b> — 금액이 너무 작으면 몇 억만 움직여도 수급이 왜곡돼요 (시총 대비 0.5~1%↑ or 거래대금 1,000억↑ 우선)</li></ul>`)}
        ${acc("장 마감 뒤 30초 체크", "3가지만", `<ol style="margin:4px 0 0;padding-left:18px;display:grid;gap:4px"><li><b>누가 샀나</b> — 외인 + 연기금·투신·사모 동시 유입인가? (금융투자 제외)</li><li><b>얼마나 샀나</b> — 평소 거래대금 2배↑, 시총 대비 의미 있는 금액인가?</li><li><b>자리가 어디인가</b> — 급등 끝자락 말고, 횡보·눌림목 초입인가?</li></ol>`)}
        ${acc("영웅문S 「종목투자자」 17개 필드 추천 배치", "앞쪽만 한눈에", `<p>앞쪽만 스크롤 없이 보이도록 이 순서로 둬요.</p><div class="rt-fields">${fields.map((f, i) => `<span class="rt-field"><i>${i + 1}</i>${f}</span>`).join("")}</div><p style="margin:6px 0 4px"><b>뒤로 빼거나 ×로 숨김</b></p><div class="rt-fields">${dimFields.map((f) => `<span class="rt-field dim">${f}</span>`).join("")}</div><p class="muted" style="font-size:12.5px;margin:0">기타법인은 자사주·오너 매수 확인할 때만 봐요.</p>`)}
      </div>
      <p class="rt-note">수급은 '방향과 신뢰도'를 거르는 필터지, 단독 진입 버튼이 아니에요. 기존 K-Market의 황금봉·3선 타점(B1~B3)과 겹칠 때만 비중을 싣는 게 가장 안전해요. 참고용 정보이며 매수·매도 권유가 아니에요.</p>
    </div>
    <div class="card section" id="rt-ref">
      <div class="card-head"><div><h2>참고 노트</h2><div class="rt-sub">영상에서 메모한 두 가지 · 눌러서 펼치기</div></div></div>
      ${acc("혼마 · 종배 시간 확장", "NXT 19:50", `<ul><li><b>NXT(대체거래소) 19:50</b>과 <b>나스닥 선물</b>까지 확인하고 종배를 확정해요.</li><li>이유 없이 다음날 <b>동시호가 시장가 투매 금지</b> — 수익을 깎는 습관이에요.</li></ul><p class="rt-src">영상 출처 · <a href="https://www.youtube.com/watch?v=fNfdcKukETc" target="_blank" rel="noopener noreferrer">혼마 · 종가베팅 정형화</a></p>`)}
      ${acc("핸드레이크 · 반등·눌림 참고", "4등분선 · 20엔벨로프", `<ul><li>하락장 초입은 <b>1칸 반등</b>, 과대낙폭은 <b>2칸 반등</b>에서 정리해요 (4등분선).</li><li>첫 <b>20엔벨로프 지지선</b>에서 분할 매수.</li><li>계좌 손실은 항상 <b>-20% 이내</b>로 관리해요.</li></ul><p class="rt-src">영상 출처 · <a href="https://www.youtube.com/watch?v=V8V85M_Y6DY" target="_blank" rel="noopener noreferrer">핸드레이크 눌림매매</a> · <a href="https://www.youtube.com/watch?v=rOkHKzJBdWE" target="_blank" rel="noopener noreferrer">하루 시황 루틴</a></p>`)}
    </div>
    <div class="card section" id="rt-links">
      <div class="card-head"><h2>바로 가기</h2></div>
      <div class="rt-links">
        <a class="rt-link" href="#/watch"><b>관심종목</b><span>그룹·메모·신호 배지 보드</span><span class="rt-go">열기 →</span></a>
        <a class="rt-link" href="#/entry"><b>타점</b><span>3선(B1~B3) 존 포착 미니 게이지</span><span class="rt-go">열기 →</span></a>
        <a class="rt-link" href="#/history"><b>알림 내역</b><span>5분봉 황금봉 시간순 기록</span><span class="rt-go">열기 →</span></a>
        <a class="rt-link" href="#/golden"><b>황금봉</b><span>일봉·60분·5분봉 황금봉</span><span class="rt-go">열기 →</span></a>
        <a class="rt-link rt-link-wide" href="#/sim"><b>시뮬레이터</b><span>내일 3선·엔벨로프 가격 · 분할매수·손절·4등분선 손익 계산</span><span class="rt-go">열기 →</span></a>
      </div>
    </div>`;
  }
  function wireRoutine() {
    const noteFor = (done) => (done === 4 ? "오늘 네 가지 모두 확인했어요. 이제 알림 온 가격만 보면 돼요." : done === 0 ? "위에서부터 하나씩 확인해 보세요." : "남은 항목을 하나씩 확인해 보세요.");
    const paint = () => {
      const all = rtLoad(), rec = all[rtDay()] || {}, checks = rec.c || {};
      Object.keys(RT_COUNTS).forEach((sec) => {
        const keys = RT_COUNTS[sec], done = keys.filter((k) => checks[k]).length;
        const bar = document.querySelector(`[data-rt-progress="${sec}"]`);
        if (bar) { bar.textContent = `${done} / ${keys.length}`; bar.closest(".rt-prog")?.classList.toggle("all", done === keys.length); }
      });
      const note = document.getElementById("rt-prog-note");
      if (note) note.textContent = noteFor(RT_COUNTS.don.filter((k) => checks[k]).length);
    };
    document.querySelectorAll("[data-rtc]").forEach((el) => el.addEventListener("change", () => {
      const all = rtLoad(), day = rtDay(), rec = all[day] || { c: {}, memo: "" };
      rec.c = rec.c || {}; rec.c[el.dataset.rtc] = el.checked;
      all[day] = rec; rtSave(all);
      el.closest(".rt-item")?.classList.toggle("done", el.checked);
      paint();
    }));
    // 섹션별 초기화 — 그 섹션 키만 지운다 (다른 체크·복기 메모는 그대로)
    const resetSec = (sec) => {
      const keys = RT_COUNTS[sec]; if (!keys) return;
      const all = rtLoad(), day = rtDay(), rec = all[day] || { c: {}, memo: "" };
      rec.c = rec.c || {}; keys.forEach((k) => delete rec.c[k]);
      if (rec.memo || Object.values(rec.c).some(Boolean)) all[day] = rec; else delete all[day];
      rtSave(all);
      document.querySelectorAll("[data-rtc]").forEach((el) => { if (keys.includes(el.dataset.rtc)) { el.checked = false; el.closest(".rt-item")?.classList.remove("done"); } });
      paint();
      alertBox(sec === "don" ? "오늘 체크를 초기화했어요. 복기 메모는 그대로 남아 있어요." : sec === "sihwang" ? "시황 루틴 체크를 초기화했어요." : "종가베팅 체크를 초기화했어요.");
    };
    document.getElementById("rt-reset")?.addEventListener("click", () => resetSec("don"));
    document.querySelectorAll("[data-rt-reset]").forEach((b) => b.addEventListener("click", () => resetSec(b.dataset.rtReset)));
    const ta = document.getElementById("rt-memo"), st = document.getElementById("rt-memo-state"), cnt = document.getElementById("rt-memo-count");
    ta?.addEventListener("input", () => { if (cnt) cnt.textContent = String(ta.value.length); });
    const saveMemo = () => {
      const all = rtLoad(), day = rtDay(), rec = all[day] || { c: {} };
      rec.c = rec.c || {}; rec.memo = (ta?.value || "").trim().slice(0, 200);
      if (rec.memo || Object.values(rec.c).some(Boolean)) all[day] = rec; else delete all[day];
      const ok = rtSave(all);
      if (st) st.textContent = ok ? (rec.memo ? "저장됨 · 날짜별로 이 기기에 남아요" : "오늘 복기를 비웠어요") : "저장하지 못했어요 (브라우저 저장 공간 확인)";
      const box = document.getElementById("rt-recent"); if (box) box.innerHTML = rtRecentList(rtLoad());
      if (ta) ta.value = rec.memo; if (cnt) cnt.textContent = String(rec.memo.length);
    };
    document.getElementById("rt-memo-save")?.addEventListener("click", saveMemo);
    ta?.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveMemo(); } });
    paint();
  }
  // ------------------------------------------------------------ 시뮬레이터 (#/sim, v49 2026-12-26)
  // ① 내일 B1~B3·20 엔벨로프 가격(가정 종가) ② 분할매수 평단·손절·익절 ③ 4등분선 반등
  // data/*.json 에는 일봉 5·10·20 종가 원본이 없어, 내일 이평선은 (오늘 이평선 × (N-1) + 가정 종가) / N 근사로 계산한다.
  // 입력값은 이 기기에만 저장한다 (km-sim-v1 · km-routine-v1 과 분리).
  const SIM_KEY = "km-sim-v1";
  const SIM_W = { "3:3:4": [0.3, 0.3, 0.4], "5:5": [0.5, 0.5, 0], "100": [1, 0, 0] };
  const SIM_SCN = [-10, -5, -3, 0, 3, 5, 10];
  const SIM_DEF = { code: "", name: "", price: 0, ma5: 0, ma10: 0, ma20: 0, scn: 0, budget: 1000000, ratio: "3:3:4", b1: 0, b2: 0, b3: 0, high: 0, low: 0 };
  // 처음 열었을 때 빈 입력칸 대신 보여 주는 예시 값 — 종목을 고르면 실제 값으로 바뀐다
  const SIM_EX = { ...SIM_DEF, price: 10000, ma5: 9700, ma10: 9400, ma20: 9100, b1: 9700, b2: 9400, b3: 9100, high: 12000, low: 8000 };
  let SIM = null;
  const simN = (v) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/,/g, "")); return isFinite(n) ? n : 0; };
  function simLoad() {
    try { const o = JSON.parse(localStorage.getItem(SIM_KEY) || "null"); return o && typeof o === "object" && !Array.isArray(o) ? { ...SIM_EX, ...o } : { ...SIM_EX }; } catch { return { ...SIM_EX }; }
  }
  const simGet = () => (SIM || (SIM = simLoad()));
  const simSave = (s) => { try { localStorage.setItem(SIM_KEY, JSON.stringify(s)); } catch {} };
  const simVal = (v) => (simN(v) > 0 ? String(simN(v)) : "");
  const simAsOf = () => { const a = ENTRY && typeof ENTRY === "object" ? String(ENTRY.as_of || "") : ""; return a ? `${Number(a.slice(5, 7))}/${Number(a.slice(8, 10))} 기준` : ""; };

  // 종목을 고르면 현재가·5/10/20일선(entry.json 일봉 이평선)·52주 고저가로 채운다
  function simPickStock(code) {
    const r = LMAP[code] || LIST.find((x) => x[1] === code) || [code, code, "", ""];
    const p = priceOf(code), it = entryByCode()?.get(code) || null, m = it?.daily_ma || null;
    const price = isNum(p.close) ? p.close : 0;
    const s = simGet();
    Object.assign(s, {
      code, name: r[0], price,
      ma5: isNum(m?.ma5) ? m.ma5 : 0, ma10: isNum(m?.ma10) ? m.ma10 : 0, ma20: isNum(m?.ma20) ? m.ma20 : 0,
      b1: isNum(m?.ma5) ? m.ma5 : price, b2: isNum(m?.ma10) ? m.ma10 : Math.round(price * 0.97), b3: isNum(m?.ma20) ? m.ma20 : Math.round(price * 0.94),
      high: isNum(p.hi52) ? p.hi52 : 0, low: isNum(p.lo52) ? p.lo52 : 0,
    });
    simSave(s);
    return s;
  }

  function simCalc(s) {
    const price = simN(s.price), scn = simN(s.scn), close = price > 0 ? price * (1 + scn / 100) : 0;
    const ma = { b1: simN(s.ma5), b2: simN(s.ma10), b3: simN(s.ma20) };
    const nb = { b1: ma.b1 > 0 && close > 0 ? (ma.b1 * 4 + close) / 5 : 0, b2: ma.b2 > 0 && close > 0 ? (ma.b2 * 9 + close) / 10 : 0, b3: ma.b3 > 0 && close > 0 ? (ma.b3 * 19 + close) / 20 : 0 };
    nb.env = nb.b3 > 0 ? nb.b3 * 0.8 : 0;
    const W = SIM_W[s.ratio] || SIM_W["3:3:4"], bud = Math.max(0, simN(s.budget));
    let qty = 0, spend = 0;
    const legs = [simN(s.b1), simN(s.b2), simN(s.b3)].map((p, i) => {
      const q = W[i] > 0 && p > 0 ? Math.floor((bud * W[i]) / p) : 0, sp = q * p;
      qty += q; spend += sp;
      return { n: i + 1, w: W[i], p, q, sp };
    });
    return { price, scn, close, ma, nb, bud, W, legs, qty, spend, avg: qty > 0 ? spend / qty : 0, cash: bud - spend };
  }

  function simPriceHTML(c) {
    if (!(c.close > 0)) return `<div class="sim-empty">종목을 고르거나 ‘기준 값 직접 입력’에 현재가를 넣으면 바로 계산돼요.</div>`;
    const d = (v) => (v > 0 ? pct(v / c.price - 1, 1) : "–");
    const row = (label, v, extra = "") => `<tr${extra}><td>${label}</td><td class="num r">${v > 0 ? `<b>${won(v)}원</b>` : "–"}</td><td class="num r ${v > 0 ? cls(v / c.price - 1) : ""}">${d(v)}</td></tr>`;
    const missing = !(c.ma.b1 > 0 && c.ma.b2 > 0 && c.ma.b3 > 0);
    const asof = simAsOf();
    return `<table class="sim-t">
      <thead><tr><th>내일 기준</th><th class="r">내일 값</th><th class="r">현재가 대비</th></tr></thead>
      <tbody>
        <tr><td>가정 종가 <span class="sim-sub">${c.scn > 0 ? "+" : ""}${c.scn}%</span></td><td class="num r"><b>${won(c.close)}원</b></td><td class="num r ${cls(c.scn / 100)}">${pct(c.scn / 100, 1)}</td></tr>
        ${row("B1 · 5일선", c.nb.b1)}
        ${row("B2 · 10일선", c.nb.b2)}
        ${row("B3 · 20일선", c.nb.b3)}
        ${row(`20 엔벨로프 <span class="sim-sub">B3×0.8</span>`, c.nb.env, ` class="sim-env"`)}
      </tbody></table>
      <p class="sim-base">오늘 기준 · 현재가 <b class="num">${won(c.price)}원</b> · 5일선 <b class="num">${c.ma.b1 > 0 ? won(c.ma.b1) : "–"}</b> · 10일선 <b class="num">${c.ma.b2 > 0 ? won(c.ma.b2) : "–"}</b> · 20일선 <b class="num">${c.ma.b3 > 0 ? won(c.ma.b3) : "–"}</b>${asof ? ` · 이평선 ${asof}` : ""}</p>
      ${missing ? `<p class="sim-miss">이 종목은 5·10·20일선 자료가 없어요. 위 <b>기준 값 직접 입력</b>에 넣으면 3선·엔벨로프가 계산돼요.</p>` : ""}`;
  }

  function simResultHTML(c) {
    const ok = c.qty > 0;
    return `<div class="sim-stats">
      <div class="sim-stat"><span>평단가</span><b class="num" data-sim-out="avg">${ok ? `${won(c.avg)}원` : "–"}</b></div>
      <div class="sim-stat"><span>총 매수 수량</span><b class="num" data-sim-out="qty">${ok ? `${c.qty.toLocaleString("ko-KR")}주` : "–"}</b></div>
      <div class="sim-stat"><span>실투입금</span><b class="num" data-sim-out="spend">${ok ? `${won(c.spend)}원` : "–"}</b></div>
      <div class="sim-stat"><span>잔여 현금</span><b class="num" data-sim-out="cash">${ok ? `${won(c.cash)}원` : "–"}</b></div>
    </div>
    <div class="sim-legs">${c.legs.map((l) => `<span class="sim-leg${l.q > 0 ? "" : " off"}"><i>${l.n}차</i>${l.w > 0 ? `${Math.round(l.w * 100)}%` : "미사용"}${l.q > 0 ? ` · ${l.q}주` : " · 0주"}</span>`).join("")}</div>`;
  }

  function simExitHTML(c) {
    const ok = c.qty > 0;
    const tbl = (rows) => `<div class="table-wrap sim-tw"><table class="sim-t">
      <thead><tr><th>기준</th><th class="r">가격</th><th class="r">손익(원)</th></tr></thead>
      <tbody>${rows.map(([label, p]) => {
        const px = c.avg * (1 + p / 100), pl = c.spend * (p / 100);
        return `<tr><td>${label}</td><td class="num r">${ok ? `${won(px)}원` : "–"}</td><td class="num r ${ok ? (p < 0 ? "down" : "up") : ""}">${ok ? signWon(pl) : "–"}</td></tr>`;
      }).join("")}</tbody></table></div>`;
    return `<div class="sim-tables">
      <div><h3 class="sim-h3">손절 시뮬레이션</h3>${tbl([["−5%", -5], [`−7% <span class="sim-sub">버저비터 익일</span>`, -7], [`−20% <span class="sim-sub">핸드레이크 상한</span>`, -20]])}</div>
      <div><h3 class="sim-h3">목표 · 익절 시뮬레이션</h3>${tbl([[`+3% <span class="sim-sub">뉴하트 2~4%</span>`, 3], [`+10% <span class="sim-sub">버저비터 목표</span>`, 10], ["+20%", 20]])}</div>
    </div>`;
  }

  function sim4qHTML(s, c) {
    const hi = simN(s.high), lo = simN(s.low);
    if (!(hi > 0 && lo > 0 && hi > lo)) return `<div class="sim-empty">고점·저점을 넣으면 1칸(25%)·2칸(50%) 반등 가격이 나와요.</div>`;
    const rng = hi - lo, q1 = lo + rng * 0.25, q2 = lo + rng * 0.5, ok = c.qty > 0;
    const r1 = ok ? q1 / c.avg - 1 : null, r2 = ok ? q2 / c.avg - 1 : null;
    const p1 = ok ? q1 * c.qty - c.spend : null, p2 = ok ? q2 * c.qty - c.spend : null;
    const row = (label, q, r, p) => `<tr><td>${label}</td><td class="num r"><b>${won(q)}원</b></td><td class="num r ${ok ? cls(r) : ""}">${ok ? pct(r, 1) : "–"}</td><td class="num r ${ok ? (p < 0 ? "down" : "up") : ""}">${ok ? signWon(p) : "–"}</td></tr>`;
    return `<table class="sim-t sim-4qt">
      <thead><tr><th>구간</th><th class="r">가격</th><th class="r">평단 대비</th><th class="r">손익(원)</th></tr></thead>
      <tbody>
        ${row(`1칸 반등 <span class="sim-sub">하락장 초입</span>`, q1, r1, p1)}
        ${row(`2칸 중간 반등 <span class="sim-sub">과대낙폭</span>`, q2, r2, p2)}
      </tbody></table>
      <p class="sim-base">고점 ${won(hi)} − 저점 ${won(lo)} = ${won(rng)}원 · 4등분선은 저점에서 25%·50% 올라온 자리예요.</p>`;
  }

  function pageSim() {
    const s = simGet(), c = simCalc(s);
    const eitems = ENTRY && typeof ENTRY === "object" && Array.isArray(ENTRY.items) ? ENTRY.items : [];
    const entPicks = [...eitems.filter((x) => entryView(x).stat === "trigger"), ...eitems.filter((x) => entryView(x).stat === "near")].slice(0, 3).map((x) => x.code);
    const topPicks = Object.entries(ALL).filter(([, v]) => isNum(v.amount)).sort((a, b) => b[1].amount - a[1].amount).slice(0, 3).map(([code]) => code);
    const pickChips = (codes) => codes.map((code) => `<button type="button" class="chip${code === s.code ? " on" : ""}" data-sim-pick="${code}">${esc(nameOf(code))}</button>`).join("");
    const it = s.code ? entryByCode()?.get(s.code) || null : null;
    const hasMaData = !!(it && it.daily_ma && isNum(it.daily_ma.ma5));
    const p = s.code ? priceOf(s.code) : null;
    const th = s.code ? themeOfCode(s.code) : [];
    const selHtml = s.code ? `<div class="sim-selbar">
        ${logoMark(s.code, s.name)}
        <div class="sim-seln"><b>${esc(s.name)}</b><span class="num">${esc(s.code)}${LMAP[s.code]?.[2] ? ` · ${esc(LMAP[s.code][2])}` : ""}${th[0] ? ` · ${esc(th[0])}` : ""}</span></div>
        <div class="sim-selp"><b class="num">${isNum(p?.close) ? `${won(p.close)}원` : "–"}</b><span class="num ${cls(p?.chg)}">${isNum(p?.chg) ? pct(p.chg, 2) : ""}</span></div>
      </div>
      <div class="sim-tags"><span class="badge ${hasMaData ? "acc" : ""}">${hasMaData ? `5·10·20일선 자동 채움${it && EN_ST[entryView(it).stat] ? ` · ${EN_ST[entryView(it).stat]}` : ""}` : "3선 자료 없음 → 직접 입력"}</span>${isNum(p?.hi52) ? `<span class="badge">52주 최고 ${won(p.hi52)}원</span>` : ""}${isNum(p?.lo52) ? `<span class="badge">52주 최저 ${won(p.lo52)}원</span>` : ""}</div>`
      : `<div class="sim-hint">아직 고른 종목이 없어요. 아래 칩을 누르거나 검색해서 고르면 예시 값이 실제 종목 값으로 바뀌어요.</div>`;
    const manualOpen = !!s.code && !hasMaData;
    const ratioChips = [["3:3:4", "3:3:4 기본"], ["5:5", "5:5"], ["100", "100%"]].map(([v, l]) => `<button type="button" class="chip${s.ratio === v ? " on" : ""}" data-sim-ratio="${v}">${l}</button>`).join("");
    const budChips = [[500000, "50만"], [1000000, "100만"], [3000000, "300만"], [5000000, "500만"]].map(([v, l]) => `<button type="button" class="chip${simN(s.budget) === v ? " on" : ""}" data-sim-budget="${v}">${l}</button>`).join("");
    const scnChips = SIM_SCN.map((v) => `<button type="button" class="chip${simN(s.scn) === v ? " on" : ""}" data-sim-scn="${v}">${v > 0 ? "+" : ""}${v}%</button>`).join("");
    return `<div class="page-head"><div><h1>시뮬레이터</h1><p class="lede">내일 가정 종가로 <b>B1~B3·20 엔벨로프</b> 가격을 보고, <b>분할매수 평단·손절·익절</b>과 <b>4등분선 반등</b>을 미리 계산해요. 참고용 계산이며 매수·매도 권유가 아니에요.</p></div><div class="btn-row" style="margin-top:0"><a class="btn sm" href="#/routine">← 매매 루틴</a><a class="btn sm" href="#/entry">타점 →</a></div></div>
    <div class="card section" id="sim-stock">
      <div class="card-head"><div><h2>종목 선택</h2><div class="rt-sub">고르면 현재가·5/10/20일선·52주 고저가가 자동으로 채워져요. 자료가 없는 종목은 직접 입력.</div></div></div>
      <div class="sim-search">${searchBox("simq", s.name).replace('type="search"', 'type="search" data-pick="1"')}</div>
      <div class="sim-quick"><span class="sim-ql">타점 임박·발사</span>${pickChips(entPicks) || `<span class="muted" style="font-size:12px">불러오는 중…</span>`}</div>
      <div class="sim-quick"><span class="sim-ql">거래대금 상위</span>${pickChips(topPicks)}</div>
      <div id="sim-sel">${selHtml}</div>
      <details class="rt-acc sim-manual" id="sim-manual"${manualOpen ? " open" : ""}>
        <summary><span>기준 값 직접 입력</span><span class="rt-acc-sub">현재가 · 5일선 · 10일선 · 20일선</span></summary>
        <div class="rt-acc-b">
          <div class="sim-f4">
            <label>현재가<input id="sim-price" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.price)}"></label>
            <label>5일선<input id="sim-ma5" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.ma5)}"></label>
            <label>10일선<input id="sim-ma10" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.ma10)}"></label>
            <label>20일선<input id="sim-ma20" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.ma20)}"></label>
          </div>
          <p class="sim-base">다른 종목의 값도 여기에 넣으면 그 값으로 계산돼요. 입력하면 바로 저장돼요.</p>
        </div>
      </details>
    </div>
    <div class="card section" id="sim-next">
      <div class="card-head"><div><h2>내일 엔벨로프 · B1~B3 가격</h2><div class="rt-sub">내일 종가를 가정해 3선과 20엔벨로프(ma20×0.8) 가격을 계산해요.</div></div></div>
      <div class="sim-scn">
        <div class="sim-chips">${scnChips}</div>
        <label class="sim-scnin"><span>직접</span><input id="sim-scn-num" type="number" inputmode="decimal" step="0.5" value="${simN(s.scn)}" aria-label="내일 가정 등락률 (%)"><span>%</span></label>
      </div>
      <div class="sim-tw" id="sim-ptable">${simPriceHTML(c)}</div>
      <p class="sim-note">※ 현재가·이평선은 기준 데이터 값이며, 내일 값은 N일 전 종가 미제공 시 평균값 근사치입니다. <b>내일 실제 주가를 예측하는 값이 아니에요.</b></p>
    </div>
    <div class="card section" id="sim-plan">
      <div class="card-head"><div><h2>분할매수 · 손절 · 익절 계산기</h2><div class="rt-sub">금액이나 매수가를 바꾸면 평단·수량·손익이 바로 다시 계산돼요.</div></div></div>
      <div class="sim-bud">
        <label class="sim-budin"><span>총 투자금</span><span class="sim-wonin"><input id="sim-budget" type="number" inputmode="numeric" min="0" step="10000" value="${simN(s.budget)}"><em>원</em></span></label>
        <div class="sim-chips">${budChips}</div>
      </div>
      <div class="sim-ratio"><span class="sim-lab">분할 비율</span><div class="sim-chips">${ratioChips}</div></div>
      <div class="sim-f3">
        <label>1차 매수가<input id="sim-b1" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.b1)}"></label>
        <label>2차 매수가<input id="sim-b2" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.b2)}"></label>
        <label>3차 매수가<input id="sim-b3" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.b3)}"></label>
      </div>
      <div class="sim-syncrow"><span class="muted">고른 종목의 3선(B1~B3)이 1·2·3차 매수가에 자동으로 들어와요. 직접 고쳐도 돼요.</span><button type="button" class="btn sm" id="sim-sync">5·10·20일선 → 매수가</button></div>
      <div id="sim-result">${simResultHTML(c)}</div>
      <div id="sim-exits">${simExitHTML(c)}</div>
      <details class="rt-acc sim-4q" id="sim-4q">
        <summary><span>4등분선 반등폭 계산</span><span class="rt-acc-sub">1칸 25% · 2칸 50%</span></summary>
        <div class="rt-acc-b">
          <div class="sim-f2">
            <label>고점<input id="sim-high" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.high)}"></label>
            <label>저점<input id="sim-low" type="number" inputmode="numeric" min="0" step="1" value="${simVal(s.low)}"></label>
          </div>
          <div class="sim-tw" id="sim-4q-out">${sim4qHTML(s, c)}</div>
          <p class="sim-base">고점·저점은 종목을 고르면 52주 최고·최저로 채워져요. 직접 바꿔도 돼요.</p>
        </div>
      </details>
      <p class="sim-note">수수료·세금·호가 단위는 반영하지 않았어요. 참고용 계산이며 <b>매수·매도 권유가 아니에요.</b></p>
    </div>`;
  }
  function wireSim() {
    wireSearch("simq");
    const sq = document.getElementById("simq");
    sq?.addEventListener("picked", (e) => { simPickStock(e.detail); rerender(); });
    const s = simGet();
    const recalc = () => {
      const c = simCalc(s);
      const pt = document.getElementById("sim-ptable"); if (pt) pt.innerHTML = simPriceHTML(c);
      const rs = document.getElementById("sim-result"); if (rs) rs.innerHTML = simResultHTML(c);
      const ex = document.getElementById("sim-exits"); if (ex) ex.innerHTML = simExitHTML(c);
      const q4 = document.getElementById("sim-4q-out"); if (q4) q4.innerHTML = sim4qHTML(s, c);
    };
    const chips = () => {
      document.querySelectorAll("[data-sim-scn]").forEach((b) => b.classList.toggle("on", simN(b.dataset.simScn) === simN(s.scn)));
      document.querySelectorAll("[data-sim-budget]").forEach((b) => b.classList.toggle("on", simN(b.dataset.simBudget) === simN(s.budget)));
      document.querySelectorAll("[data-sim-ratio]").forEach((b) => b.classList.toggle("on", b.dataset.simRatio === s.ratio));
      document.querySelectorAll("[data-sim-pick]").forEach((b) => b.classList.toggle("on", b.dataset.simPick === s.code));
    };
    [["sim-price", "price"], ["sim-ma5", "ma5"], ["sim-ma10", "ma10"], ["sim-ma20", "ma20"], ["sim-b1", "b1"], ["sim-b2", "b2"], ["sim-b3", "b3"], ["sim-budget", "budget"], ["sim-high", "high"], ["sim-low", "low"], ["sim-scn-num", "scn"]].forEach(([id, key]) => {
      const el = document.getElementById(id); if (!el) return;
      el.addEventListener("input", () => { s[key] = simN(el.value); simSave(s); chips(); recalc(); });
    });
    document.querySelectorAll("[data-sim-scn]").forEach((b) => b.addEventListener("click", () => { s.scn = simN(b.dataset.simScn); const el = document.getElementById("sim-scn-num"); if (el) el.value = String(s.scn); simSave(s); chips(); recalc(); }));
    document.querySelectorAll("[data-sim-budget]").forEach((b) => b.addEventListener("click", () => { s.budget = simN(b.dataset.simBudget); const el = document.getElementById("sim-budget"); if (el) el.value = String(s.budget); simSave(s); chips(); recalc(); }));
    document.querySelectorAll("[data-sim-ratio]").forEach((b) => b.addEventListener("click", () => { s.ratio = b.dataset.simRatio; simSave(s); chips(); recalc(); }));
    document.querySelectorAll("[data-sim-pick]").forEach((b) => b.addEventListener("click", () => { simPickStock(b.dataset.simPick); rerender(); }));
    document.getElementById("sim-sync")?.addEventListener("click", () => {
      const ma = [s.ma5, s.ma10, s.ma20].map(simN);
      if (ma.some((v) => !(v > 0))) { alertBox("기준 값의 5·10·20일선을 먼저 입력해 주세요."); return; }
      s.b1 = ma[0]; s.b2 = ma[1]; s.b3 = ma[2];
      ["sim-b1", "sim-b2", "sim-b3"].forEach((id, i) => { const el = document.getElementById(id); if (el) el.value = String(ma[i]); });
      simSave(s); recalc(); alertBox("5·10·20일선을 1·2·3차 매수가에 넣었어요.");
    });
  }
  // 이용 안내 (면책·데이터 출처·개인정보) — 유사투자자문업 표시·광고 필수 기재사항 포함
  function pageTerms() {
    const no = window.KM_CONFIG?.advisorNo;
    return `<div class="page-head"><div><h1>이용 안내</h1><p class="lede">K-Market을 쓰기 전에 꼭 읽어 주세요.</p></div></div>
      <div class="card section terms">
        <h2>1. 서비스 성격</h2>
        <ul><li>K-Market은 시세·공시·뉴스를 자동으로 모아 정리해 보여 주는 정보 서비스입니다.</li>
          <li><b>금융투자업자(증권사·투자자문업자·투자일임업자)가 아니며</b>, 금융감독원의 감독을 받는 금융회사도 아닙니다.${no ? ` 유사투자자문업 신고 ${esc(no)}.` : ""}</li>
          <li><b>개별적인 투자상담, 1:1 종목 추천, 자금 운용(매매 대행)은 하지 않습니다.</b></li></ul>
        <h2>2. 투자 위험</h2>
        <ul><li>제공하는 모든 정보·점수·코멘트는 참고 자료이며 <b>특정 종목의 매수·매도 권유가 아닙니다.</b></li>
          <li>주식 투자에는 <b>원금 손실 가능성</b>이 있으며, 투자 판단과 그 결과의 책임은 투자자 본인에게 있습니다.</li>
          <li>K-Market은 <b>수익을 보장하거나 손실을 보전하지 않습니다.</b> 과거 흐름·패턴은 미래 수익을 보장하지 않습니다.</li></ul>
        <h2>3. 데이터</h2>
        <ul><li>시세: 한국투자증권 Open API · 공시: DART(금융감독원) · 뉴스: 한국투자증권, 네이버 금융(각 언론사) · 시장경고: 한국투자증권(한국거래소 지정 정보)</li>
          <li>자동 수집이라 지연·누락·오류가 있을 수 있습니다. 중요한 결정 전에는 증권사·DART 원문을 꼭 확인하세요.</li>
          <li>기사는 제목과 원문 링크만 보여 줍니다. 저작권은 각 언론사에 있습니다.</li></ul>
        <h2>4. 회원 정보</h2>
        <ul><li>가입 시 카카오 계정 정보(이름·이메일 등)와 입력한 정보는 회원 승인·관리와 관심 종목·알림 기능에만 씁니다.</li>
          <li>승인 대기 상태로 7일이 지나면 자동으로 삭제되며, 탈퇴를 원하면 관리자에게 알려 주세요.</li></ul>
      </div>`;
  }
  // ============================================================ v51 (2026-12-27): 딥 네이비 리뉴얼
  // 3탭(오늘·감시·복기) · 오늘의 후보 3 · 매매 체크 X/4(손절가 포함) · 매매 금지 N · 3선 레벨 구간 차트
  // - entry.json 에는 60분봉 전체 OHLC 배열이 없다(60분 황금봉 1봉의 시·고·저·종만 있음) → 있는 자료만으로 레벨/구간 차트를 그린다.
  // - 매매 체크 진행·선택 종목·손절가는 localStorage(km-tc-v51)에 저장해 오늘·감시·복기 화면이 함께 쓴다.
  const V51_IC = {
    shield: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.4-2.9 7.8-7 10-4.1-2.2-7-5.6-7-10V6z"/><path d="M9.3 12.2l1.9 1.9 3.6-3.8"/></svg>',
    chev: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
  };
  const PAGE_ALIAS = { sector: "sectors", digest: "brief", research: "company" };
  const NAV_GROUPS = {
    today: [["home", "요약", "#/"], ["market", "시장", "#/market"], ["themes", "테마", "#/themes"], ["sectors", "섹터", "#/sector"], ["news", "뉴스", "#/news"], ["research", "기업분석", "#/research"]],
    watch: [["watch", "관심", "#/watch"], ["entry", "타점", "#/entry"], ["jawsbar", "죠스바", "#/jawsbar"], ["golden", "황금봉", "#/golden"], ["purple", "보라봉", "#/purple"]],
    review: [["routine", "매매 체크", "#/routine"], ["formula", "검색식 복기", "#/formula"], ["sim", "시뮬레이터", "#/sim"], ["history", "알림 내역", "#/history"], ["digest", "하루 정리", "#/digest"]],
  };
  const PAGE_GROUP = {
    home: "today", market: "today", themes: "today", sectors: "today", news: "today", company: "today", brief: "today",
    watch: "watch", entry: "watch", jawsbar: "watch", golden: "watch", purple: "watch", signals: "watch",
    routine: "review", sim: "review", history: "review", formula: "review",
  };
  const PAGE_SUB = {
    home: "home", market: "market", themes: "themes", sectors: "sectors", news: "news", company: "research", brief: "digest",
    watch: "watch", entry: "entry", jawsbar: "jawsbar", golden: "golden", purple: "purple", signals: "purple",
    routine: "routine", sim: "sim", history: "history", formula: "formula",
  };
  const groupOf = (page) => PAGE_GROUP[page] || "";
  function subnavHtml(page) {
    const g = PAGE_GROUP[page];
    if (!g) return "";
    const cur = PAGE_SUB[page];
    const label = { today: "오늘", watch: "감시", review: "복기" }[g];
    return `<nav class="subnav" aria-label="${label} 하위 메뉴">${NAV_GROUPS[g].map(([k, t, href]) => `<a href="${href}" class="${k === cur ? "on" : ""}"${k === cur ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;
  }

  // ---- 오늘의 후보 선정 (v50 entryView 기준 · 실제 데이터만) ----
  const STAT_RANK = { trigger: 0, near: 1, watching: 2, observe: 3 };
  function topCandidates(limit = 3) {
    const items = ENTRY && typeof ENTRY === "object" && Array.isArray(ENTRY.items) ? ENTRY.items : [];
    const out = [];
    for (const it of items) {
      const v = entryView(it), z = zoneState(it);
      if (v.broken || z.state === "below") continue;              // A 이탈(하단 이탈·20일선 이탈) 제외
      const meta = entryMeta(it);
      if (meta.excl && meta.excl.length) continue;                 // 위험·금지(관리종목·투자경고·단기과열·투자위험·거래정지·스팩·점상) 제외
      const sr = STAT_RANK[v.stat];
      if (sr === undefined) continue;
      const zd = z.state === "reached" ? 0 : (isNum(z.gap) ? Math.max(0, z.gap) : 9);
      out.push({ it, v, z, meta, sr, zd, amt: meta.dayAmt ?? -1, rise: isNum(it.rise) ? it.rise : -999 });
    }
    out.sort((a, b) => a.sr - b.sr || a.zd - b.zd || b.amt - a.amt || b.rise - a.rise);
    return out.slice(0, limit);
  }
  function candStatus(it) {
    const v = entryView(it), z = zoneState(it);
    if (v.stat === "trigger" || z.state === "reached") return { t: "계획가 도달", k: "hot" };
    if (z.state === "near") return { t: "근접", k: "near" };
    if (v.stat === "observe") return { t: "과매도 관찰", k: "obs" };
    if (z.state === "wait") return { t: "눌림 대기", k: "wait" };
    if (z.state === "below") return { t: `하단 이탈 ${(z.gap * 100).toFixed(1)}%`, k: "out" };
    return { t: "관찰", k: "wait" };
  }
  function forbiddenList() {
    const items = ENTRY && typeof ENTRY === "object" && Array.isArray(ENTRY.items) ? ENTRY.items : [];
    const out = [];
    for (const it of items) {
      const v = entryView(it), z = zoneState(it);
      const w = WARNS[it.code] || [], excl = w.filter((x) => GOLD_WARN_EXCL.includes(x));
      if (GOLD_SPAC_RE.test(it.name || "")) excl.push("스팩");
      const isBroken = v.broken || z.state === "below";
      if (!excl.length && !isBroken) continue;
      let reason, rank;
      if (excl.length) { reason = excl.join("·"); rank = 0; }
      else if (z.state === "below") { reason = `하단 이탈 ${(z.gap * 100).toFixed(1)}%`; rank = 1; }
      else { reason = "A 이탈 · 20일선 아래"; rank = 2; }
      out.push({ it, v, z, reason, rank, gap: isNum(z.gap) ? z.gap : 0 });
    }
    out.sort((a, b) => a.rank - b.rank || a.gap - b.gap || String(a.it.name).localeCompare(String(b.it.name), "ko"));
    return out;
  }
  function banHighlights(ban, n = 3) {
    const warned = ban.filter((b) => b.rank === 0), below = ban.filter((b) => b.rank === 1), broken = ban.filter((b) => b.rank === 2);
    const out = [];
    if (warned[0]) out.push(warned[0]);
    for (const b of [...below, ...broken]) { if (out.length >= n) break; out.push(b); }
    for (const b of warned.slice(1)) { if (out.length >= n) break; out.push(b); }
    return out.slice(0, n);
  }

  // ---- 매매 체크 X/4 · 선택 종목 · 손절가 (km-tc-v51) — 오늘/감시/복기 공유 ----
  const TC_KEY = "km-tc-v51";
  const TC_ITEMS = [["amt", "거래대금"], ["supply", "수급"], ["entry", "진입 구간"], ["stop", "손절가"]];
  function tcToday() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }
  function tcLoad() {
    const empty = () => ({ day: tcToday(), sel: "", manual: {}, stops: {} });
    try {
      const o = JSON.parse(localStorage.getItem(TC_KEY) || "null");
      if (!o || typeof o !== "object") return empty();
      const base = { day: o.day || tcToday(), sel: o.sel || "", manual: o.manual && typeof o.manual === "object" ? o.manual : {}, stops: o.stops && typeof o.stops === "object" ? o.stops : {} };
      if (base.day !== tcToday()) { base.day = tcToday(); base.manual = {}; }   // 체크는 날마다 새로 — 선택 종목·손절가 기록은 유지
      return base;
    } catch { return empty(); }
  }
  function tcSave(s) { try { localStorage.setItem(TC_KEY, JSON.stringify(s)); } catch {} }
  function tcSelCode() {
    const st = tcLoad(), map = entryByCode();
    if (st.sel && map && map.has(st.sel)) return st.sel;
    const c = topCandidates(1)[0];
    if (c) return c.it.code;
    const items = ENTRY && typeof ENTRY === "object" && Array.isArray(ENTRY.items) ? ENTRY.items : [];
    return items[0] ? items[0].code : "";
  }
  function tcSetSel(code) { if (!code) return; const st = tcLoad(); st.sel = code; tcSave(st); }
  function tcEntryText(it, v, z) {
    if (!it || !z || z.state === "none") return "–";
    if (v && v.stat === "trigger") return "타점 발사";
    if (z.state === "reached") return "계획가 도달";
    if (z.state === "near") return `근접 +${(z.gap * 100).toFixed(1)}%`;
    if (z.state === "wait") return `대기 +${(z.gap * 100).toFixed(1)}%`;
    if (z.state === "below") return `하단 이탈 ${(z.gap * 100).toFixed(1)}%`;
    return "–";
  }
  function tcInfo(code) {
    const it = entryByCode()?.get(code) || null;
    const st = tcLoad(), man = st.manual[code] || {}, stop = st.stops[code] || null;
    const v = it ? entryView(it) : null, z = it ? zoneState(it) : null, meta = it ? entryMeta(it) : null;
    const dayAmt = meta ? meta.dayAmt : null;
    const amtAuto = isNum(dayAmt) && dayAmt >= 1000e8;
    const entryAuto = !!z && (z.state === "reached" || (v && v.stat === "trigger"));
    const items = {
      amt: { on: man.amt === undefined ? amtAuto : man.amt === true, auto: man.amt === undefined, value: isNum(dayAmt) ? bigWon(dayAmt) : "–", tip: `당일 거래대금 ${isNum(dayAmt) ? bigWon(dayAmt) : "–"} · 1,000억↑이면 자동 체크 (눌러서 직접 바꿀 수 있어요)` },
      supply: { on: man.supply === true, auto: false, value: man.supply === true ? "확인됨" : "미연동", tip: "수급(외국인·연기금·투신·사모)은 KIS API 미연동 — 증권사 HTS에서 확인한 뒤 눌러서 체크하세요" },
      entry: { on: man.entry === undefined ? entryAuto : man.entry === true, auto: man.entry === undefined, value: tcEntryText(it, v, z), tip: "진입 구간 = entryView 상태 · 3선 구간(도달)이거나 타점 발사면 자동 체크 (눌러서 직접 바꿀 수 있어요)" },
      stop: { on: !!stop, auto: false, value: stop ? `${won(stop.price)}원` : "미입력", amber: !stop, tip: stop ? `손절가 ${won(stop.price)}원${isNum(stop.loss) ? ` · 최대 손실 ${won(stop.loss)}원` : ""} — 눌러서 수정` : "손절가를 아직 정하지 않았어요 — 눌러서 설정" },
    };
    const count = TC_ITEMS.filter(([k]) => items[k].on).length;
    return { it, v, z, meta, stop, items, count };
  }
  function tcToggle(code, key) {
    if (key === "stop") return openStopModal(code);
    const st = tcLoad(), info = tcInfo(code), cur = info.items[key].on;
    const man = { ...(st.manual[code] || {}) };
    man[key] = !cur;
    st.manual[code] = man; tcSave(st);
  }
  function tcBars(count) {
    return `<div class="tcc-bars" role="img" aria-label="매매 체크 ${count}/4">${TC_ITEMS.map(([,], i) => `<i class="${i < count ? "on" : ""}"></i>`).join("")}</div>`;
  }
  function tcRing(count) {
    const R = 46, C = 2 * Math.PI * R, frac = count / 4, rem = 4 - count;
    return `<div class="tcc-ring" role="img" aria-label="매매 체크 ${count}/4 · ${rem}개 남음">
      <svg viewBox="0 0 120 120" width="120" height="120" aria-hidden="true">
        <circle cx="60" cy="60" r="${R}" class="tcc-ring-bg"/>
        <circle cx="60" cy="60" r="${R}" class="tcc-ring-fg" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${(C * (1 - frac)).toFixed(2)}" transform="rotate(-90 60 60)"/>
      </svg>
      <div class="tcc-ring-t"><b class="num">${count}/4</b><span>${rem > 0 ? `${rem}개 남음` : "모두 확인"}</span></div>
    </div>`;
  }
  function tcRowsHtml(info, kind) {
    const code = info.it ? info.it.code : "";
    return `<div class="tcc-rows ${kind}">${TC_ITEMS.map(([k, label]) => {
      const x = info.items[k];
      return `<button type="button" class="tcc-row${x.on ? " on" : ""}" data-tc-toggle="${esc(code)}:${k}" title="${esc(x.tip)}" aria-pressed="${x.on ? "true" : "false"}">
        <span class="tcc-box" aria-hidden="true"></span>
        <span class="tcc-lab">${label}</span>
        <span class="tcc-val${x.amber ? " amber" : ""}${x.value === "미연동" ? " dim" : ""}">${esc(x.value)}</span>
      </button>`;
    }).join("")}</div>`;
  }
  function tradeCheckCard(code, kind = "home") {
    const info = tcInfo(code);
    if (!info.it) return `<section class="card v51-card tcc tcc-${kind}"><div class="card-head"><h2>매매 체크 <b class="num acc">0</b><span class="tcc-den">/4</span></h2></div><div class="empty sm">타점 자료(entry.json)를 불러오면 표시돼요.</div></section>`;
    const it = info.it, c = info.count, stop = info.stop;
    const btn = `<button type="button" class="btn primary tcc-stop" data-tc-stop="${esc(it.code)}">${stop ? "손절가 수정" : "손절가 설정"}</button>`;
    const who = `<span class="tcc-who">${esc(it.name)} <span class="num muted">${esc(it.code)}</span></span>`;
    if (kind === "review") {
      const note = !stop ? `<div class="tcc-note"><b>손절가를 아직 정하지 않았습니다</b><span>기준 가격과 감당할 수 있는 손실 금액을 함께 확인하세요.</span></div>`
        : c === 4 ? `<div class="tcc-note ok"><b>오늘 네 가지를 모두 확인했습니다</b><span>알림 온 가격만 보고 대응하세요.</span></div>`
        : `<div class="tcc-note"><b>${4 - c}개 항목이 남아 있습니다</b><span>남은 항목을 누르면 바로 체크됩니다.</span></div>`;
      return `<section class="card v51-card tcc tcc-review" id="tcc-review">
        <div class="card-head"><h2>오늘의 매매 체크</h2>${who}</div>
        <div class="tcc-rev-body">${tcRing(c)}<div class="tcc-rev-rows">${tcRowsHtml(info, "review")}</div></div>
        ${note}
        ${btn}
      </section>`;
    }
    if (kind === "wide") {
      return `<section class="card v51-card tcc tcc-wide" id="tcc-wide">
        <div class="tcc-wide-h"><h2>매매 체크 <b class="num acc">${c}</b><span class="tcc-den">/4</span></h2>${tcBars(c)}<span class="tcc-wide-note">${stop ? `손절가 ${won(stop.price)}원` : "손절가를 입력해 주세요"}</span>${btn}</div>
        ${tcRowsHtml(info, "wide")}
      </section>`;
    }
    return `<section class="card v51-card tcc tcc-home" id="tcc-home">
      <div class="card-head"><h2>매매 체크 <b class="num acc">${c}</b><span class="tcc-den">/4</span></h2>${who}</div>
      ${tcBars(c)}
      ${tcRowsHtml(info, "home")}
      ${btn}
    </section>`;
  }
  function openStopModal(code) {
    closeModal();
    const it = entryByCode()?.get(code);
    if (!it) return;
    const st = tcLoad(), cur = st.stops[code] || null, z = zoneState(it), m = it.daily_ma || {};
    const ref = z.state !== "none" ? `참고 · B1(5일선) ${won(m.ma5)} · B2(10일선) ${won(m.ma10)} · B3(20일선) ${won(m.ma20)} · 3선 하단 ${won(z.bottom)}원` : "";
    const ph = z.state !== "none" ? Math.round(z.bottom * 0.98) : Math.round(it.price * 0.95);
    const el = document.createElement("div");
    el.className = "modal-bg";
    el.innerHTML = `<div class="modal tc-modal" role="dialog" aria-modal="true" aria-labelledby="tcstop-title">
      <button class="modal-x" aria-label="닫기">×</button>
      <h2 id="tcstop-title">손절가 설정</h2>
      <p class="tc-m-sub">${esc(it.name)} <span class="num">${esc(it.code)}</span> · 현재가 <b class="num">${won(it.price)}원</b> <span class="num ${cls((it.rise || 0) / 100)}">${pct((it.rise || 0) / 100, 2)}</span></p>
      <form id="tcstopform" class="form" novalidate>
        <label>손절가 (원)<input name="price" type="number" inputmode="numeric" min="1" step="1" required placeholder="현재가보다 낮게 · 예: ${ph}" value="${cur && isNum(cur.price) ? cur.price : ""}"></label>
        <label>최대 손실액 (원 · 선택)<input name="loss" type="number" inputmode="numeric" min="0" step="1" placeholder="예: 300000 · 비워 두어도 돼요" value="${cur && isNum(cur.loss) ? cur.loss : ""}"></label>
        <p class="tc-m-ref">${esc(ref)}</p>
        <div class="form-msg" id="tcstop-msg"></div>
        <button class="btn primary" type="submit" style="width:100%;justify-content:center">저장</button>
        ${cur ? `<button class="btn ghost" type="button" id="tcstop-del" style="width:100%;justify-content:center">손절가 지우기</button>` : ""}
      </form></div>`;
    document.body.appendChild(el);
    document.body.classList.add("no-scroll");
    el.addEventListener("click", (e) => { if (e.target === el || e.target.closest(".modal-x")) closeModal(); });
    el.querySelector("#tcstopform").addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const price = Number(String(fd.get("price") || "").replace(/,/g, ""));
      const lossRaw = String(fd.get("loss") || "").trim();
      const loss = lossRaw === "" ? null : Number(lossRaw.replace(/,/g, ""));
      const msg = el.querySelector("#tcstop-msg");
      if (!(price > 0) || !isFinite(price)) { msg.textContent = "손절가를 1원 이상 숫자로 입력해 주세요."; return; }
      if (price >= it.price) { msg.textContent = `손절가는 현재가(${won(it.price)}원)보다 낮게 잡아야 해요.`; return; }
      if (loss !== null && (!(loss >= 0) || !isFinite(loss))) { msg.textContent = "최대 손실액은 0원 이상 숫자로 입력해 주세요."; return; }
      const st2 = tcLoad();
      st2.stops[code] = { price: Math.round(price), loss: loss === null ? null : Math.round(loss), at: new Date().toISOString() };
      tcSave(st2);
      closeModal();
      alertBox(`${it.name} 손절가를 저장했어요`);
      rerender();
    });
    el.querySelector("#tcstop-del")?.addEventListener("click", () => {
      const st2 = tcLoad(); delete st2.stops[code]; tcSave(st2);
      closeModal(); alertBox("손절가를 지웠어요"); rerender();
    });
    el.querySelector('input[name="price"]')?.focus();
  }

  // ---- 미니 스파크라인 (실제 시계열 companies/*.json history·history_w → 없으면 3선 대비 위치) ----
  const CO = {};   // code → companies/{code}.json (시계열만 사용)
  function candSeries(code) {
    const c = CO[code];
    if (!c) return null;
    if (Array.isArray(c.history) && c.history.length >= 8) { const pts = c.history.slice(-20).map((x) => x[1]).filter(isNum); if (pts.length >= 8) return { pts, label: "일봉 20일" }; }
    if (Array.isArray(c.history_w) && c.history_w.length >= 8) { const pts = c.history_w.slice(-12).map((x) => x[1]).filter(isNum); if (pts.length >= 8) return { pts, label: "주봉 12주" }; }
    return null;
  }
  function candSpark(it) {
    const s = candSeries(it.code);
    if (!s) {
      const z = zoneState(it);
      if (z.state === "none") return `<span class="spk none"><em>3선 자료 없음</em></span>`;
      const W = 132, H = 32, p = it.price;
      const vals = [p, ...z.lines.map((l) => l.v)];
      let lo = Math.min(...vals), hi = Math.max(...vals);
      const pad = (hi - lo) * 0.14 || hi * 0.02 || 1; lo -= pad; hi += pad;
      const x = (v) => (6 + ((v - lo) / (hi - lo)) * (W - 12)).toFixed(1);
      return `<span class="spk zone"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><rect x="${x(z.bottom)}" y="8" width="${Math.max(2, x(z.top) - x(z.bottom)).toFixed(1)}" height="16" rx="3" fill="currentColor" opacity=".2"/>${z.lines.map((l) => `<line x1="${x(l.v)}" x2="${x(l.v)}" y1="5" y2="27" stroke="currentColor" stroke-width="1.3" opacity=".75"/>`).join("")}<circle cx="${x(p)}" cy="16" r="3.2" fill="currentColor"/></svg><em>3선 대비</em></span>`;
    }
    const W = 132, H = 32, pad = 3, vals = s.pts;
    let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) hi = lo + 1;
    const x = (i) => pad + (i / (vals.length - 1)) * (W - pad * 2);
    const y = (v) => H - pad - ((v - lo) / (hi - lo)) * (H - pad * 2);
    const d = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    const up = vals[vals.length - 1] >= vals[0];
    return `<span class="spk ${up ? "up" : "down"}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(s.label)} 종가 추이"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="${d}L${x(vals.length - 1).toFixed(1)},${H}L${x(0).toFixed(1)},${H}Z" fill="currentColor" opacity=".12"/></svg><em>${esc(s.label)}</em></span>`;
  }

  // ---- 3선 레벨/구간 차트 (60분봉 캔들 배열이 없어 실제 데이터만으로 그린다) ----
  function zoneChartSvg(it, opt = {}) {
    const W = opt.W || 720, H = opt.H || 250, compact = !!opt.compact;
    const z = zoneState(it), p = it.price, g = it.gold_bar;
    if (z.state === "none" || !isNum(p)) return `<div class="zc-empty">3선(B1~B3) 레벨 자료가 없어 차트를 그릴 수 없어요.</div>`;
    const P = { l: compact ? 8 : 10, r: 66, t: 22, b: compact ? 10 : 14 };
    const inbox = (v) => isNum(v) && v <= p * 1.35 && v >= p * 0.65;
    const vals = [p, z.top, z.bottom];
    if (g) { if (inbox(g.high)) vals.push(g.high); if (inbox(g.low)) vals.push(g.low); }
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.1 || hi * 0.03 || 1; lo -= pad; hi += pad;
    const y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
    const x0 = P.l, x1 = W - P.r;
    const n = compact ? 3 : 4;
    const ticks = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
    const grid = ticks.map((t) => `<line x1="${x0}" x2="${x1}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" class="zc-grid"/><text x="${x1 + 7}" y="${(y(t) + 3.5).toFixed(1)}" class="zc-ax">${won(t)}</text>`).join("");
    const yTop = y(z.top), yBot = y(z.bottom);
    const band = `<rect x="${x0}" y="${yTop.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${Math.max(2, yBot - yTop).toFixed(1)}" class="zc-band"/><line x1="${x0}" x2="${x1}" y1="${yTop.toFixed(1)}" y2="${yTop.toFixed(1)}" class="zc-band-l"/><line x1="${x0}" x2="${x1}" y1="${yBot.toFixed(1)}" y2="${yBot.toFixed(1)}" class="zc-band-l"/>`;
    const COL = { B1: "var(--b1)", B2: "var(--b2)", B3: "var(--b3)" };
    const placed = [];
    const mas = z.lines.map((l) => {
      const yl = y(l.v);
      let dy = l.k === "B2" ? 11 : -4;
      if (!compact) {
        for (const cand of [dy, -4, 11, -15, 22]) { if (!placed.some((p) => Math.abs(p - (yl + cand)) < 11)) { dy = cand; break; } }
        placed.push(yl + dy);
      }
      return `<line x1="${x0}" x2="${x1}" y1="${yl.toFixed(1)}" y2="${yl.toFixed(1)}" stroke="${COL[l.k]}" stroke-width="1.6" ${l.k === "B1" ? "" : 'stroke-dasharray="6 4"'} class="zc-ma"/>${compact ? "" : `<text x="${x0 + 4}" y="${(yl + dy).toFixed(1)}" fill="${COL[l.k]}" class="zc-mal">${l.k} ${l.mk.toUpperCase()} ${won(l.v)}</text>`}`;
    }).join("");
    const res = zoneResistance(it, z);
    const resLine = !compact && res && /황금봉/.test(res.label) && res.v <= hi && res.v >= lo ? `<line x1="${x0}" x2="${x1}" y1="${y(res.v).toFixed(1)}" y2="${y(res.v).toFixed(1)}" class="zc-res"/>` : "";
    const yP = y(p);
    const priceLine = `<line x1="${x0}" x2="${x1}" y1="${yP.toFixed(1)}" y2="${yP.toFixed(1)}" class="zc-pl"/><circle cx="${x1 - 3}" cy="${yP.toFixed(1)}" r="4" class="zc-dot"/><g class="zc-tag"><rect x="${x1 + 3}" y="${(yP - 10).toFixed(1)}" width="60" height="20" rx="6"/><text x="${x1 + 33}" y="${(yP + 3.8).toFixed(1)}" text-anchor="middle">${won(p)}</text></g>`;
    let candle = "";
    const gx = x0 + (x1 - x0) * 0.58;
    if (g && isNum(g.high) && isNum(g.low) && isNum(g.open) && isNum(g.close) && g.high <= hi && g.low >= lo) {
      const upBar = g.close >= g.open, bw = compact ? 7 : 11;
      const yH = y(g.high), yL = y(g.low), yO = y(g.open), yC = y(g.close);
      candle = `<g class="zc-candle ${upBar ? "up" : "down"}"><line x1="${gx}" x2="${gx}" y1="${yH.toFixed(1)}" y2="${yL.toFixed(1)}" class="zc-wick"/><rect x="${(gx - bw / 2).toFixed(1)}" y="${Math.min(yO, yC).toFixed(1)}" width="${bw}" height="${Math.max(2, Math.abs(yC - yO)).toFixed(1)}" rx="1.5" class="zc-body"/>${compact ? "" : `<text x="${gx}" y="${P.t - 8}" text-anchor="middle" class="zc-cap">60분 황금봉 ${Number(g.date.slice(5, 7))}/${Number(g.date.slice(8, 10))} ${esc(g.time)} · ${Number(g.vx).toFixed(1)}배</text>`}</g>`;
    }
    return `<div class="zc-wrap${compact ? " compact" : ""}"><svg class="zc" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(it.name)} 3선 지지 구간 레벨 차트">
      ${grid}${band}${resLine}${mas}${candle}${priceLine}
    </svg></div>`;
  }
  function zcInd(it) {
    const r = it.rsi || {}, s = it.stoch || {}, mc = it.macd || {}, g = it.gold_bar;
    const ago = (a) => (a === 0 ? "이번 봉" : `${a}봉 전`);
    const sTxt = isNum(s.cross_ago) ? `${s.recent ? "골든" : "교차"} ${ago(s.cross_ago)}` : "–";
    const mTxt = isNum(mc.cross_ago) ? `${mc.recent ? "골든" : "교차"} ${ago(mc.cross_ago)}` : "–";
    const nf = (v) => (isNum(v) ? v.toLocaleString("ko-KR", { maximumFractionDigits: 2 }) : "–");
    const th = r.strict_threshold ?? ENTRY?.params?.rsi_strict ?? 14;
    return `<div class="zc-ind">
      <div class="zc-i"><span>60분 RSI</span><b class="num">${isNum(r.value) ? r.value.toFixed(1) : "–"}</b><em>최저 ${isNum(r.rsi_min) ? r.rsi_min.toFixed(1) : "–"} · ${r.strict_hit ? `엄격(≤${th}) 터치` : r.touch ? "과매도 터치" : "과매도 전"}</em></div>
      <div class="zc-i"><span>스토캐스틱</span><b class="num">K ${s.k ?? "–"} · D ${s.d ?? "–"}</b><em>${sTxt}</em></div>
      <div class="zc-i"><span>MACD</span><b class="num">${nf(mc.macd)} · ${nf(mc.signal)}</b><em>${mTxt}</em></div>
      <div class="zc-i"><span>60분 황금봉</span><b>${g ? `${Number(g.date.slice(5, 7))}/${Number(g.date.slice(8, 10))} ${esc(g.time)}` : "없음 (패턴 B)"}</b><em>${g ? `${times(g.vx)} · ${esc(g.band)} · ${bigWon(g.amt)}` : "60분봉 황금봉 없음"}</em></div>
    </div>`;
  }
  function zcLegend(it, compact) {
    const z = zoneState(it);
    if (z.state === "none") return "";
    const res = zoneResistance(it, z);
    const lines = compact ? "" : z.lines.map((l) => `<span class="lg ${l.k.toLowerCase()}"><i></i>${l.k} ${l.mk.toUpperCase()} ${won(l.v)}</span>`).join("") + `<span class="lg cur"><i></i>현재가 ${won(it.price)}</span>`;
    const r = res ? `<span class="lg res"><i></i>저항 ${esc(res.label)} ${won(res.v)}</span>` : "";
    return lines || r ? `<div class="zc-legend">${lines}${r}</div>` : "";
  }

  // ---- 공통 조각: 후보 행 · 매매 금지 카드 · 차트 프리뷰 ----
  function candRow(c) {
    const it = c.it, st = candStatus(it), theme = entryTheme(it.code), sel = tcSelCode() === it.code;
    return `<div class="hc-row${sel ? " sel" : ""}" data-tc-sel="${esc(it.code)}" data-code="${esc(it.code)}" role="button" tabindex="0" aria-pressed="${sel ? "true" : "false"}" aria-label="${esc(it.name)} 선택">
      <div class="hc-nm">${logoMark(it.code, it.name)}<div class="hc-nmt"><b>${esc(it.name)}</b><span class="hc-sub">${esc(theme)}</span><span class="hc-sub-m">${esc(theme)} · ${esc(st.t)}</span></div></div>
      <div class="hc-sp">${candSpark(it)}</div>
      <div class="hc-px num"><b>${won(it.price)}</b><span class="${cls((it.rise || 0) / 100)}">${pct((it.rise || 0) / 100, 2)}</span></div>
      <div class="hc-st"><span class="hc-b ${st.k}">${esc(st.t)}</span><button type="button" class="hc-go" data-cand-sheet="${esc(it.code)}" aria-label="${esc(it.name)} 종목 요약" title="종목 상세 요약">${V51_IC.chev}</button></div>
    </div>`;
  }
  function banCard() {
    const ban = forbiddenList(), hi = banHighlights(ban, 3);
    return `<section class="card v51-card ban-card" id="ban-card">
      <a class="ban-head" href="#/entry/ban"><h2><span class="ban-shield">${V51_IC.shield}</span>매매 금지 <b class="num">${ban.length}</b></h2><span class="ban-more" aria-hidden="true">${V51_IC.chev}</span></a>
      ${ban.length ? `<div class="ban-list">${hi.map((b) => `<a class="ban-row" href="#/entry/ban" title="${esc(b.it.name)} · ${esc(b.reason)} — 전체 목록 보기">${logoMark(b.it.code, b.it.name)}<span class="ban-nm"><b>${esc(b.it.name)}</b><span class="num">${esc(b.it.code)}</span></span><span class="ban-rs">${esc(b.reason)}</span></a>`).join("")}</div>`
        : `<div class="empty sm">지금 매매 금지 종목이 없어요.</div>`}
    </section>`;
  }
  function banDetailHtml(open) {
    const ban = forbiddenList();
    if (!ban.length) return "";
    return `<details class="card section en-ban-card" id="en-ban"${open ? " open" : ""}>
      <summary><span class="en-ban-h"><span class="ban-shield">${V51_IC.shield}</span>매매 금지·제외 <b class="num">${ban.length}</b></span><span class="en-ban-sub">A 이탈(하단 이탈·20일선 이탈)과 warnings.json 위험·금지(관리종목·투자경고·단기과열·투자위험·스팩·점상) — 주 후보에서 빠져요</span></summary>
      <div class="en-ban-list">${ban.map((b) => `<div class="en-ban-row" data-go="#/company/${esc(b.it.code)}">${logoMark(b.it.code, b.it.name)}
        <div class="en-ban-nm"><b>${esc(b.it.name)}</b><span class="code num">${esc(b.it.code)}</span><em>${esc(entryTheme(b.it.code))}</em></div>
        <div class="en-ban-px num">${won(b.it.price)}원 <span class="${cls((b.it.rise || 0) / 100)}">${pct((b.it.rise || 0) / 100, 2)}</span></div>
        <span class="en-ban-rs">${esc(b.reason)}</span></div>`).join("")}</div>
    </details>`;
  }
  function chartPreviewCard(it) {
    if (!it) return "";
    const st = candStatus(it);
    return `<section class="card v51-card cp-card" id="cp-card" data-code="${esc(it.code)}">
      <div class="cp-head">
        <div class="cp-t">${logoMark(it.code, it.name)}<div><b>${esc(it.name)}</b><span>${esc(entryTheme(it.code))} · 60분봉 레벨 차트</span></div></div>
        <span class="hc-b ${st.k}">${esc(st.t)}</span>
        <div class="cp-px num"><b>${won(it.price)}</b><span class="${cls((it.rise || 0) / 100)}">${pct((it.rise || 0) / 100, 2)}</span></div>
        <a class="cp-open" href="#/watch">차트 열기 ›</a>
      </div>
      ${zoneChartSvg(it, { H: 210, compact: true })}
      <div class="cp-foot"><span class="lg b1"><i></i>B1 5일선</span><span class="lg b2"><i></i>B2 10일선</span><span class="lg b3"><i></i>B3 20일선</span><span class="lg cur"><i></i>현재가</span><span class="cp-note">일봉 MA5·10·20 기준 · 60분봉 캔들 원본 없음(레벨·구간)</span></div>
    </section>`;
  }

  // ---- v55 (2026-12-28): 주도주 근사 필터 (유추 기반) — data/leaders.json ----
  // 음봉의달인 「오늘의 주도주 검색식」 5일치 캡처 흐름에서 유추한 4가지 근사 조건과 동시 충족 점수(0~4)를 보여 준다.
  // 공식 수식이 아니라 근사치다 — 계산은 scripts/screen_leaders.py 가 장 마감 뒤 data/leaders.json 으로 만든다.
  //   슈팅(등락률 +12%↑ & 거래대금 500억↑) · 1,000억↑(당일 거래대금) · 보이벤토(최근 일봉 황금봉 흔적 + 볼린저 20일·2배 상단 돌파/근접)
  //   · 초입 눌림(등락률 +5~15% & 거래대금 500억↑ 또는 60분봉 타점 도달/근접)
  // 기본 보기(v55.1, 18:53 선택): 「추천 · 1,000억↑ 2+」 — 1,000억↑ 이면서 2개+ 충족 종목. 다른 칩으로 자유롭게 바꿔 볼 수 있다.
  let LEADERS = null, leaderLimit = 30;
  const LD_FILTERS = [["rec", "추천 (1,000억↑·2+)"], ["all", "전체"], ["two", "2개+ 동시"], ["shoot", "슈팅"], ["big", "1,000억↑"], ["buyvent", "보이벤토"], ["early", "초입 눌림"]];
  const LD_TAG = {
    shoot: { t: "슈팅", tip: "당일 등락률 +12%↑ & 당일 거래대금 500억↑" },
    big: { t: "1,000억↑", tip: "당일 거래대금 1,000억↑" },
    buyvent: { t: "보이벤토", tip: "최근 20거래일 일봉 황금봉 흔적 + 볼린저밴드(20일·2배) 상단 돌파 또는 3% 안 근접" },
    early: { t: "초입 눌림", tip: "등락률 +5~15% & 거래대금 500억↑ 또는 60분봉 타점(3선 구간) 도달/근접" },
  };
  const LD_DEF = { f: "rec", excl: true };
  const leaderOpt = () => { try { return { ...LD_DEF, ...JSON.parse(localStorage.getItem("km-leaders-v1") || "{}") }; } catch { return { ...LD_DEF }; } };
  const leaderSet = (patch) => { try { localStorage.setItem("km-leaders-v1", JSON.stringify({ ...leaderOpt(), ...patch })); } catch {} leaderLimit = 30; rerender(); };
  function leaderMatch(r, f) {
    if (f === "all") return true;
    if (f === "two") return r.score >= 2;
    if (f === "rec") return (r.c || []).includes("big") && r.score >= 2;
    return (r.c || []).includes(f);
  }
  function leaderWhy(r) {
    const bits = [];
    const chg = isNum(r.chg) ? `${r.chg > 0 ? "+" : ""}${r.chg.toFixed(2)}%` : "–";
    bits.push(`등락률 ${chg} · 거래대금 ${bigWon(r.amt)}`);
    if (r.gd) bits.push(`일봉 황금봉 ${r.gd.days === 0 ? "오늘" : `${r.gd.days}일 전`} ${Number(r.gd.vx).toFixed(1)}배`);
    if (r.bb) bits.push(r.bb.gap >= 0 ? `볼린저 상단 +${(r.bb.gap * 100).toFixed(1)}% 돌파` : `볼린저 상단 ${(r.bb.gap * 100).toFixed(1)}% 근접`);
    if ((r.early_src || []).includes("entry:reached")) bits.push("60분봉 타점 구간 도달");
    else if ((r.early_src || []).includes("entry:near")) bits.push("60분봉 타점 근접");
    return bits.join(" · ");
  }
  function leaderApproxCard() {
    const head = `<div class="card-head"><div><h2>주도주 근사 필터 <span class="ld-basis">유추 기반</span></h2>
      <div class="ld-sub">캡처 흐름을 바탕으로 만든 근사 기준이며 실제 외부 수식과는 다를 수 있습니다.</div></div>
      ${LEADERS && typeof LEADERS === "object" && LEADERS.as_of ? `<span class="ld-date num">${esc(LEADERS.as_of)} 기준</span>` : ""}</div>`;
    const L = LEADERS;
    const pbBanner = pullbackBanner();
    if (!L || L === false) return `<section class="card section ld-card" id="leader-card">${head}${pbBanner}<div class="empty sm">불러오는 중…</div></section>`;
    if (L === "none" || !Array.isArray(L.rows)) return `<section class="card section ld-card" id="leader-card">${head}${pbBanner}<div class="empty sm">주도주 근사 필터 자료를 불러오지 못했어요. 장 마감 뒤 자동 갱신돼요.</div></section>`;
    const o = leaderOpt(), rows = L.rows;
    const kept = rows.filter((r) => o.excl === false || !(r.excl || []).length);
    const nExcl = rows.length - kept.length;
    const cnt = {}; LD_FILTERS.forEach(([k]) => { cnt[k] = kept.filter((r) => leaderMatch(r, k)).length; });
    const hit = kept.filter((r) => leaderMatch(r, o.f));
    const shown = hit.slice(0, leaderLimit);
    const chip = (k, label, n, on) => `<a class="chip ${on ? "on" : ""}" data-ldf="${k}" href="javascript:void 0">${label} <b class="num">${n}</b></a>`;
    const list = shown.map((r) => {
      const q = ALL[r.code] || {}, px = isNum(q.close) ? q.close : r.close;
      const chg = isNum(r.chg) ? r.chg : null;
      const exclTags = (r.excl || []).map((x) => `<span class="ld-tag excl">제외 ${esc(x)}</span>`).join("");
      return `<a class="ld-row${(r.excl || []).length ? " is-excl" : ""}" href="#/company/${esc(r.code)}" data-code="${esc(r.code)}">
        ${logoMark(r.code, r.name)}
        <div class="ld-b">
          <div class="ld-t"><b>${esc(r.name)}</b><span class="ld-code num">${esc(r.code)}</span><span class="ld-score s${Math.max(0, Math.min(4, r.score))}" title="4가지 근사 조건 중 ${r.score}개 동시 충족">${r.score}/4</span>${(r.c || []).map((k) => `<span class="ld-tag ${esc(k)}" title="${esc(LD_TAG[k]?.tip || "")}">${esc(LD_TAG[k]?.t || k)}</span>`).join("")}${exclTags}</div>
          <div class="ld-why">${esc(leaderWhy(r))}</div>
        </div>
        <div class="ld-r"><b class="num">${won(px)}</b><span class="num ${cls(isNum(chg) ? chg / 100 : null)}">${isNum(chg) ? `${chg > 0 ? "+" : ""}${chg.toFixed(2)}%` : "–"}</span></div>
      </a>`;
    }).join("");
    const note = L.disclaimer ? esc(L.disclaimer) : "캡처 흐름을 바탕으로 만든 근사 기준이며 실제 외부 수식과는 다를 수 있습니다.";
    return `<section class="card section ld-card" id="leader-card">
      ${head}
      ${pbBanner}
      <div class="sig-pills ld-pills"><span class="sig-lab">보기</span>${LD_FILTERS.map(([k, l]) => chip(k, l, cnt[k], o.f === k)).join("")}</div>
      <div class="sig-pills sm ld-pills2"><span class="sig-lab">1순위 필터</span>
        <a class="chip ${o.excl !== false ? "on" : ""}" data-ldexcl="1" href="javascript:void 0">경고·스팩·점상 제외 <b class="num">${nExcl}</b></a>
      </div>
      ${hit.length ? `<div class="ld-list">${list}</div>` : `<div class="empty sm">지금 이 기준에 맞는 종목이 없어요. 다른 칩을 눌러 보세요.</div>`}
      ${hit.length > shown.length ? `<button type="button" class="btn sm ld-more" data-ldmore="1">더 보기 (남은 ${hit.length - shown.length}종목)</button>` : ""}
      <p class="ld-note"><b>근사 기준</b> 슈팅 = 등락률 +12%↑ & 거래대금 500억↑ · 1,000억↑ = 당일 거래대금 1,000억↑ · 보이벤토 = 최근 20거래일 일봉 황금봉 흔적 + 볼린저밴드(20일·2배) 상단 돌파/3% 근접(일봉 시계열이 있는 종목만) · 초입 눌림 = 등락률 +5~15% & 거래대금 500억↑ 또는 60분봉 타점 구간 도달/근접.
        점수는 4가지 조건 중 동시 충족 수(0~4)이고 <b>점수 높은 순 → 1,000억↑ 우선 → 거래대금 큰 순</b>으로 정렬해요. ${note} 참고용 정보이며 매수·매도 권유가 아니에요.</p>
    </section>`;
  }
  function wireLeaders() {
    document.querySelectorAll("[data-ldf]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); leaderSet({ f: a.dataset.ldf }); }));
    document.querySelectorAll("[data-ldexcl]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); leaderSet({ excl: leaderOpt().excl === false }); }));
    document.querySelector("[data-ldmore]")?.addEventListener("click", () => { leaderLimit += 30; rerender(); });
  }

  // ---- v56 (2026-12-29): 「5·10일선 눌림 | K-Market 모의」 — data/pullback.json ----
  // scripts/pullback510.py 가 장 마감 뒤 D 후보(소수)를 고정하고, D+1 정규장 60분봉 P→Q→R 을 실제 OHLC 로 판정한다.
  // 보이벤토·주봉 핫핑크·128 원식 미확인 · 수익성 미검증 · 실제 주문/추가매수/신용/자동주문 미지원.
  const PB_STLABEL = { waiting: "대기", confirm: "반등 확인", excluded: "제외", insufficient: "자료 부족", review: "과거 복기" };
  const PB_RECCLS = { "미체결": "miss", "보유": "hold", "목표": "target", "손실": "loss", "기간 종료": "period", "미결": "pending" };
  const pbHm = (iso) => { const m = String(iso || "").match(/T(\d{2}:\d{2})/); return m ? m[1] : "–"; };
  function pullbackBanner() {
    const PB = PULLBACK;
    const title = `<div class="pb-b-title"><b>5·10일선 눌림 | K-Market 모의</b></div>`;
    if (PB === null || PB === false) return `<a class="card pb-banner" id="pb-banner" href="#/entry">${title}<span class="pb-b-go">불러오는 중…</span></a>`;
    if (PB === "none" || !PB.counts) return `<a class="card pb-banner" id="pb-banner" href="#/entry">${title}<span class="pb-b-go">자료 없음 · 감시 → 타점 →</span></a>`;
    const c = PB.counts || {};
    return `<a class="card pb-banner" id="pb-banner" href="#/entry">
      ${title}
      <div class="pb-b-nums">
        <span>통과 후보 <b class="num">${c.candidates ?? 0}개</b></span>
        <span>근접 보류 <b class="num">${c.near ?? 0}개</b></span>
        <span class="pb-b-d num">D ${esc(PB.d_date || "–")} → D+1 ${esc(PB.d_next || "–")}</span>
      </div>
      <span class="pb-b-go">감시 → 타점에서 보기 →</span>
      <span class="pb-b-note">수익성 미검증 · 실제 주문/추가매수/신용 미지원</span>
    </a>`;
  }
  function pullbackCard() {
    const PB = PULLBACK;
    const head = `<div class="card-head pb-head"><div><h2>5·10일선 눌림 | K-Market 모의</h2>
      <p class="pb-lede">전날 강했던 종목이 쉬었다가 다시 힘을 내는지 봅니다. <b>보이벤토·주봉 핫핑크·128 원식 미확인 · 수익성 미검증 · 실제 주문/추가매수/신용/자동주문 미지원</b></p></div>
      ${PB && typeof PB === "object" && PB.d_date ? `<span class="pb-date num">D ${esc(PB.d_date)} → D+1 ${esc(PB.d_next || "–")}</span>` : ""}</div>`;
    if (PB === null || PB === false) return `<section class="card section pb-card" id="pb-card">${head}<div class="empty sm">불러오는 중…</div></section>`;
    if (PB === "none" || !Array.isArray(PB.candidates)) return `<section class="card section pb-card" id="pb-card">${head}<div class="empty sm">5·10일선 눌림 모의 자료를 불러오지 못했어요. 장 마감 뒤 자동으로 채워져요.</div></section>`;
    const cands = PB.candidates, rej = PB.rejected || [], near = PB.near || { count: 0, rows: [] };
    const recs = PB.records || [], recByKey = {};
    recs.forEach((r) => { recByKey[r.key] = r; });
    const tile = (label, val, main) => `<div class="pb-tile${main ? " main" : ""}"><span>${label}</span><b class="num">${val}</b></div>`;
    const item = (c) => {
      const st = c.status || "waiting";
      const lv = c.levels;
      const rec = c.record_key ? (c.record || recByKey[c.record_key]) : null;
      const P = (c.phase || {}).P, Q = (c.phase || {}).Q, R = (c.phase || {}).R;
      const rr = c.risk_recheck || {};
      const riskTxt = rr.ok === false || rr.ok == null ? "확인 불가" : ((rr.excl || []).length ? `제외 ${esc(rr.excl.join("·"))}` : "통과 (경고·스팩·점상 없음)");
      const q = (b) => `O ${won(b.o)} / H ${won(b.h)} / L ${won(b.l)} / C ${won(b.c)}`;
      return `<div class="pb-item st-${esc(st)}" data-pb-code="${esc(c.code)}">
        <div class="pb-top">
          ${logoMark(c.code, c.name)}
          <div class="pb-nm"><b>${esc(c.name)}</b><span class="code num">${esc(c.code)}</span></div>
          <span class="pb-status s-${esc(st)}">${esc(c.status_label || PB_STLABEL[st] || st)}</span>
          ${rec ? `<span class="pb-rec rec-${esc(PB_RECCLS[rec.status] || "pending")}">모의 기록 · ${esc(rec.status)}</span>` : ""}
          <a class="pb-co" href="#/company/${esc(c.code)}">차트 ›</a>
        </div>
        <p class="pb-reason">${esc(c.status_text || "")}</p>
        ${c.detail ? `<p class="pb-detail">${esc(c.detail)}</p>` : ""}
        <div class="pb-tiles">
          ${tile("손절선 S", lv && isNum(lv.S) ? won(lv.S) : "–")}
          ${tile("모의 진입가 E", lv && isNum(lv.E) ? won(lv.E) : "–", true)}
          ${tile("전날 종가 · 목표 T", won(c.T))}
        </div>
        <div class="pb-rr">${lv && isNum(lv.E) && isNum(lv.S) ? `예상 이익폭 <b class="num">${won(lv.gain)}원</b> ÷ 예상 손실폭 <b class="num">${won(lv.loss)}원</b> = <b class="num">${Number(lv.rr).toFixed(2)}배</b> <span class="muted">· 비용 차감 전</span>` : `다음 확인 구간 <b class="num">${won(c.B2)}원</b>(10일선) ~ <b class="num">${won(c.B1)}원</b>(5일선) 사이에서 마감한 음봉을 기다립니다.`}</div>
        <details class="pb-ev"><summary>근거 보기 · B1/B2/B3 · 5주선 · 거래대금 · 데이터 품질</summary>
          <dl class="pb-dl">
            <div><dt>D 날짜</dt><dd class="num">${esc(c.d_date || "–")} → D+1 ${esc(c.d_next || PB.d_next || "–")}</dd></div>
            <div><dt>정규장 종가 T</dt><dd class="num">${won(c.T)}원</dd></div>
            <div><dt>5일선 B1</dt><dd class="num">${won(c.B1)}원</dd></div>
            <div><dt>10일선 B2</dt><dd class="num">${won(c.B2)}원</dd></div>
            <div><dt>20일선 B3</dt><dd class="num">${won(c.B3)}원</dd></div>
            <div><dt>5주선</dt><dd class="num">${won(c.w5_prev)} → ${won(c.w5_curr)}원 <span class="muted">(${esc(c.w5_prev_date || "–")} → ${esc(c.w5_curr_date || "–")} 완료 주)</span></dd></div>
            <div><dt>거래대금</dt><dd class="num">${esc(bigWon(c.amt))} <span class="muted">(500억 원 이상)</span></dd></div>
            <div><dt>일봉 기준</dt><dd>일봉 종가 SMA 5·10·20 고정 (60분봉 이평 아님)</dd></div>
            <div><dt>위험 재확인</dt><dd>${riskTxt} <span class="muted">${esc(rr.source || "")}</span></dd></div>
            <div><dt>데이터 품질</dt><dd>${c.data_quality === "actual" ? "실제 OHLC (네이버 1분봉 시·고·저)" : c.data_quality === "approx" ? "근사 데이터 (1분 종가)" : "–"}</dd></div>
            <div><dt>원천 시각</dt><dd class="num">${esc(String(c.source_ts || "–").replace("T", " ").slice(0, 16))} <span class="muted">· ${esc(c.bars_source || "data/leaders.json · 정규장 종가")}</span></dd></div>
            ${P ? `<div><dt>P 눌림 봉</dt><dd class="num">${esc(pbHm(P.ts))} · ${q(P)}</dd></div>` : ""}
            ${Q ? `<div><dt>Q 반등 봉</dt><dd class="num">${esc(pbHm(Q.ts))} · ${q(Q)}</dd></div>` : ""}
            ${R ? `<div><dt>R 되돌림 봉</dt><dd class="num">${esc(pbHm(R.ts))} · ${q(R)}</dd></div>` : ""}
            ${rec ? `<div><dt>모의 기록</dt><dd>${esc(rec.status)}${rec.exit_reason ? " — " + esc(rec.exit_reason) : ""} · ${esc(rec.fees || "비용 미반영")}${isNum(rec.pnl_pct) ? ` · 수익률 ${rec.pnl_pct > 0 ? "+" : ""}${rec.pnl_pct}%` : ""}</dd></div>` : ""}
          </dl>
        </details>
      </div>`;
    };
    const rejFold = (rej.length || near.count) ? `<details class="pb-fold" id="pb-rejected"><summary>탈락 사유 보기 <b class="num">${rej.length}</b> · 근접 보류(near) <b class="num">${near.count}</b></summary>
      ${rej.length ? `<div class="pb-rejlist">${rej.map((r) => `<div class="pb-rejrow"><div class="pb-rejh"><b>${esc(r.name)}</b><span class="code num">${esc(r.code)}</span><span class="pb-rejrs">${esc(r.reason || "")}</span></div><div class="pb-rejd">${esc(r.detail || "")}</div><div class="pb-rejm num">T ${won(r.T)} · 5일선 ${won(r.B1)} · 10일선 ${won(r.B2)} · 20일선 ${won(r.B3)} · 5주선 ${won(r.w5_prev)} → ${won(r.w5_curr)} · 거래대금 ${esc(bigWon(r.amt))}</div></div>`).join("")}</div>` : ""}
      ${near.count ? `<div class="pb-near"><div class="pb-near-h">상단 근접(near) 보류 <b class="num">${near.count}</b> — 볼린저 상단 3% 안에서 마감해 예비로 분리</div><div class="pb-nearlist">${(near.rows || []).map((r) => `<span class="pb-nearchip">${esc(r.name)} <span class="muted num">${esc(r.code)}</span></span>`).join("")}</div></div>` : ""}
    </details>` : "";
    const recFold = recs.length ? `<details class="pb-fold" id="pb-records"><summary>모의 기록 <b class="num">${recs.length}</b>건 · 미체결·보유·목표·손실·기간 종료·미결</summary>
      <div class="pb-reclist">${recs.slice().reverse().map((r) => `<div class="pb-recrow"><b>${esc(r.name)}</b> <span class="code num">${esc(r.code)}</span> <span class="pb-rec rec-${esc(PB_RECCLS[r.status] || "pending")}">${esc(r.status)}</span> <span>${esc(r.exit_reason || "체결 후 보유")}</span> <span class="muted num">E ${won(r.E)} · S ${won(r.S)} · T ${won(r.T)} · ${esc(r.entry_date || "")}${isNum(r.pnl_pct) ? ` · ${r.pnl_pct > 0 ? "+" : ""}${r.pnl_pct}%` : ""} · ${esc(r.fees || "비용 미반영")}</span></div>`).join("")}</div>
      <p class="muted pb-recnote">${esc((PB.stats || {}).note || "모의값 — 비용 미반영 · 수익성 미검증")}</p>
    </details>` : "";
    return `<section class="card section pb-card" id="pb-card">
      ${head}
      <div class="pb-sum"><span>통과 후보 <b class="num">${cands.length}개</b></span><span>탈락 <b class="num">${rej.length}</b></span><span>근접 보류 <b class="num">${near.count}</b></span><span class="muted num">${esc(PB.updated_at || "").replace("T", " ").slice(5, 16)} 갱신</span></div>
      ${cands.length ? cands.map(item).join("") : `<div class="empty sm">통과 후보 <b>0개</b> — 다음 거래일 명단이 나오면 여기에 표시됩니다.</div>`}
      ${rejFold}
      ${recFold}
      <p class="pb-note">상태와 별도로 <b>모의 기록</b>은 미체결 · 보유 · 목표 · 손실 · 기간 종료 · 미결로 구분해요. 실제 체결가·손실은 모의값과 다를 수 있고, 매수·매도 비용·세금 근거값이 없어 <b>비용 미반영</b>으로 표시합니다. 추가매수·신용·자동주문은 없습니다. 참고용 정보이며 매수·매도 권유가 아니에요.</p>
    </section>` + pullbackCompareCard(PB);
  }

  // ---- v57 (2026-12-29): 비교군(+12% · 500억↑ · 근사) · 장중 포착 이력 / 현재 조건 유지 ----
  // 메인 5·10일선 눌림 후보군과 완전히 분리된 data/pullback.json compare_group · capture_log 를 그린다.
  const pcHm = (iso) => { const s = String(iso || ""); const m = s.match(/T(\d{2}:\d{2})/); return m ? `${s.slice(5, 10).replace("-", "/")} ${m[1]}` : "–"; };
  function pullbackCompareCard(PB) {
    const C = PB && typeof PB === "object" ? PB.compare_group : null;
    if (!C || typeof C !== "object") return "";
    const cc = C.counts || {}, cands = C.candidates || [], excl = C.excluded || [], miss = C.missing || [];
    const recs = C.records || [], recByKey = {};
    recs.forEach((r) => { recByKey[r.key] = r; });
    const item = (c) => {
      const st = c.status || "waiting";
      const lv = c.levels;
      const rec = c.record_key ? (c.record || recByKey[c.record_key]) : null;
      const P = (c.phase || {}).P, Q = (c.phase || {}).Q, R = (c.phase || {}).R;
      const rr = c.risk_recheck || {};
      const riskTxt = rr.ok === false || rr.ok == null ? "확인 불가" : ((rr.excl || []).length ? `제외 ${esc(rr.excl.join("·"))}` : "통과 (경고·스팩·점상 없음)");
      const q = (b) => `O ${won(b.o)} / H ${won(b.h)} / L ${won(b.l)} / C ${won(b.c)}`;
      return `<div class="pb-item pc-item st-${esc(st)}" data-pb-code="${esc(c.code)}" data-group="compare">
        <div class="pb-top">
          ${logoMark(c.code, c.name)}
          <div class="pb-nm"><b>${esc(c.name)}</b><span class="code num">${esc(c.code)}</span><span class="pc-tag">${esc(c.label || "근사")}</span></div>
          <span class="pb-status s-${esc(st)}">${esc(c.status_label || PB_STLABEL[st] || st)}</span>
          ${rec ? `<span class="pb-rec rec-${esc(PB_RECCLS[rec.status] || "pending")}">모의 기록 · ${esc(rec.status)}</span>` : ""}
          <a class="pb-co" href="#/company/${esc(c.code)}">차트 ›</a>
        </div>
        <p class="pc-cond num">등락률 <b>${isNum(c.chg) ? (c.chg > 0 ? "+" : "") + c.chg.toFixed(2) + "%" : "–"}</b> · 거래대금 <b>${esc(bigWon(c.amt))}</b> <span class="muted">· ${esc(c.exchange || "KRX")} 정규장 · 시세 기준 ${esc(pcHm(c.quote_ts))}</span></p>
        <p class="pb-reason">${esc(c.status_text || "")}</p>
        ${c.detail ? `<p class="pb-detail">${esc(c.detail)}</p>` : ""}
        <div class="pb-tiles">
          <div class="pb-tile"><span>손절선 S</span><b class="num">${lv && isNum(lv.S) ? won(lv.S) : "–"}</b></div>
          <div class="pb-tile main"><span>모의 진입가 E</span><b class="num">${lv && isNum(lv.E) ? won(lv.E) : "–"}</b></div>
          <div class="pb-tile"><span>전날 종가 · 목표 T</span><b class="num">${won(c.T)}</b></div>
        </div>
        <details class="pb-ev"><summary>근거 보기 · B1/B2/B3 · 시세 기준 시각 · 데이터 상태</summary>
          <dl class="pb-dl">
            <div><dt>비교 조건</dt><dd>${esc(c.wide_reason || "")}</dd></div>
            <div><dt>정규장 종가 T</dt><dd class="num">${won(c.T)}원</dd></div>
            <div><dt>5일선 B1</dt><dd class="num">${won(c.B1)}원</dd></div>
            <div><dt>10일선 B2</dt><dd class="num">${won(c.B2)}원</dd></div>
            <div><dt>20일선 B3</dt><dd class="num">${won(c.B3)}원</dd></div>
            <div><dt>위험 재확인</dt><dd>${riskTxt}</dd></div>
            <div><dt>시세 기준 시각</dt><dd class="num">${esc(String(c.quote_ts || "–").replace("T", " ").slice(0, 16))} <span class="muted">· ${esc(c.source || "")}</span></dd></div>
            <div><dt>조회 시각</dt><dd class="num">${esc(String(c.polled_at || "–").replace("T", " ").slice(0, 16))} <span class="muted">(주기적 조회 — 시세 기준 시각과 구분)</span></dd></div>
            <div><dt>데이터 상태</dt><dd>${c.data_status === "missing_data" ? "자료 부족 (missing_data) — 조건 미달과 구분" : "정상 (ok)"}</dd></div>
            ${P ? `<div><dt>P 눌림 봉</dt><dd class="num">${esc(pbHm(P.ts))} · ${q(P)}</dd></div>` : ""}
            ${Q ? `<div><dt>Q 반등 봉</dt><dd class="num">${esc(pbHm(Q.ts))} · ${q(Q)}</dd></div>` : ""}
            ${R ? `<div><dt>R 되돌림 봉</dt><dd class="num">${esc(pbHm(R.ts))} · ${q(R)}</dd></div>` : ""}
            ${rec ? `<div><dt>모의 기록</dt><dd>${esc(rec.status)}${rec.exit_reason ? " — " + esc(rec.exit_reason) : ""} · ${esc(rec.fees || "비용 미반영")}${isNum(rec.pnl_pct) ? ` · 수익률 ${rec.pnl_pct > 0 ? "+" : ""}${rec.pnl_pct}%` : ""}</dd></div>` : ""}
          </dl>
        </details>
      </div>`;
    };
    const exclFold = excl.length ? `<details class="pb-fold" id="pc-excluded"><summary>위험 지정 제외 <b class="num">${excl.length}</b></summary>
      <div class="pb-rejlist">${excl.map((r) => `<div class="pb-rejrow"><div class="pb-rejh"><b>${esc(r.name)}</b><span class="code num">${esc(r.code)}</span><span class="pb-rejrs">${esc(r.reason || "")}</span></div><div class="pb-rejd">${esc(r.detail || "")}</div><div class="pb-rejm num">등락률 ${isNum(r.chg) ? (r.chg > 0 ? "+" : "") + r.chg.toFixed(2) + "%" : "–"} · 거래대금 ${esc(bigWon(r.amt))}</div></div>`).join("")}</div></details>` : "";
    const missFold = miss.length ? `<details class="pb-fold" id="pc-missing"><summary>자료 부족 <b class="num">${miss.length}</b> <span class="muted">(조건 미달과 구분)</span></summary>
      <div class="pb-rejlist">${miss.map((r) => `<div class="pb-rejrow"><div class="pb-rejh"><b>${esc(r.name)}</b><span class="code num">${esc(r.code)}</span><span class="pb-rejrs">${esc(r.reason || "자료 부족")}</span></div><div class="pb-rejd">${esc(r.detail || "")}</div></div>`).join("")}</div></details>` : "";
    const cmpRecFold = recs.length ? `<details class="pb-fold" id="pc-records"><summary>비교군 모의 기록 <b class="num">${recs.length}</b>건 · 미체결·보유·목표·손실·기간 종료·미결 (별도 기록)</summary>
      <div class="pb-reclist">${recs.slice().reverse().map((r) => `<div class="pb-recrow"><b>${esc(r.name)}</b> <span class="code num">${esc(r.code)}</span> <span class="pb-rec rec-${esc(PB_RECCLS[r.status] || "pending")}">${esc(r.status)}</span> <span>${esc(r.exit_reason || "체결 후 보유")}</span> <span class="muted num">E ${won(r.E)} · S ${won(r.S)} · T ${won(r.T)} · ${esc(r.entry_date || "")}${isNum(r.pnl_pct) ? ` · ${r.pnl_pct > 0 ? "+" : ""}${r.pnl_pct}%` : ""} · ${esc(r.fees || "비용 미반영")}</span></div>`).join("")}</div>
      <p class="muted pb-recnote">${esc((C.stats || {}).note || "모의값 — 비용 미반영 · 수익성 미검증")}</p></details>` : "";
    const cmpHtml = `<section class="card section pb-card pc-card" id="pb-compare">
      <div class="card-head pb-head"><div><h2>비교군: +12% · 500억↑ <span class="pc-approx">근사</span></h2>
        <p class="pb-lede">기존 <b>5·10일선 눌림</b> 메인 후보군과 <b>완전히 분리</b>된 넓은 비교군입니다. 위험 필터(경고·스팩·점상)와 다음 거래일 확정 60분봉 P→Q→R 규칙은 메인과 같습니다. <b>근사 · 복기 우선순위용 — 매수 신호 아님</b></p></div>
        ${C.d_date ? `<span class="pb-date num">D ${esc(C.d_date)} → D+1 ${esc(C.d_next || "–")}</span>` : ""}</div>
      <div class="pb-sum"><span>후보 <b class="num">${cands.length}개</b></span><span>위험 제외 <b class="num">${excl.length}</b></span><span>조건 미달 <b class="num">${cc.below ?? 0}</b></span><span>자료 부족 <b class="num">${(cc.candidates_missing_data || 0) + (cc.missing_quote || 0)}</b></span><span class="muted num">${esc(pcHm(C.quote_ts))} 시세 기준 (${esc(C.exchange || "KRX")}) · ${esc(pcHm(C.polled_at))} 조회</span></div>
      ${cands.length ? cands.map(item).join("") : `<div class="empty sm">비교군 조건(등락률 +12%↑ · 거래대금 500억↑)을 채운 후보 <b>0개</b></div>`}
      ${exclFold}
      ${missFold}
      ${cmpRecFold}
      <p class="pb-note">${esc(C.note || "")}</p>
    </section>`;
    // ---- 장중 포착 이력 / 현재 조건 유지 ----
    const cap = PB.capture_log || {};
    const capAll = Array.isArray(cap.entries) ? cap.entries : [];
    const entries = capAll.filter((e) => e.d_date === C.d_date);
    const activeN = entries.filter((e) => e.active).length;
    const dayMeta = (cap.days || {})[C.d_date] || {};
    const capRows = entries.slice().sort((a, b) => (Number(b.active) - Number(a.active)) || String(b.first_seen_at).localeCompare(String(a.first_seen_at))).map((e) => `<div class="cap-row ${e.active ? "is-active" : "is-left"}${e.data_status === "missing_data" ? " is-md" : ""}" data-pb-code="${esc(e.code)}">
        <span class="cap-badge ${e.data_status === "missing_data" ? "md" : (e.active ? "on" : "off")}">${e.data_status === "missing_data" ? "자료 부족" : (e.active ? "현재 유지" : "포착 이력")}</span>
        <b>${esc(e.name)}</b><span class="code num">${esc(e.code)}</span>
        <span class="cap-meta num">시세 기준 ${esc(pcHm(e.first_seen_at))}${e.last_reentered_at ? ` · 재진입 ${esc(pcHm(e.last_reentered_at))}` : ""}${e.left_at ? ` · 이탈 ${esc(pcHm(e.left_at))}` : ""} · 조회 ${esc(pcHm(e.first_polled_at))}${e.data_status === "missing_data" ? " · 자료 부족" : ""}</span>
      </div>`).join("");
    const otherDays = Object.keys(cap.days || {}).filter((d) => d !== C.d_date).sort().reverse();
    const otherLine = otherDays.length ? `<p class="muted cap-other">다른 날짜 장중 포착 기록: ${otherDays.slice(0, 3).map((d) => { const n = capAll.filter((e) => e.d_date === d); const a = n.filter((e) => e.active).length; return `${esc(d.slice(5).replace("-", "/"))} ${n.length}건 (유지 ${a})`; }).join(" · ")}</p>` : "";
    const capHtml = `<section class="card section pb-card cap-card" id="pb-capture">
      <div class="card-head pb-head"><div><h2>포착 이력 / 현재 유지</h2>
        <p class="pb-lede"><b>현재 유지</b> = 지금도 +12% · 500억↑ 조건을 채우는 종목 · <b>포착 이력</b> = 조건을 채웠다가 이탈한 종목(키움 0156 자동삭제를 꺼 둔 창처럼 이력은 남김). <b>시세 기준 시각</b>(조건 충족·시세가 기준)과 <b>조회 시각</b>(주기적 확인)을 구분합니다.</p></div>
        <span class="pb-date num">D ${esc(C.d_date)} · 현재 유지 ${activeN} / ${entries.length}</span></div>
      <div class="pb-sum"><span>포착 항목 <b class="num">${entries.length}</b></span><span>현재 유지 <b class="num">${activeN}</b></span><span>이탈 <b class="num">${entries.length - activeN}</b></span><span class="muted num">시세 기준 ${esc(pcHm(dayMeta.quote_ts || C.quote_ts))} · 마지막 조회 ${esc(pcHm(dayMeta.polled_at || cap.polled_at))}</span></div>
      ${capRows || `<div class="empty sm">포착 이력이 아직 없습니다 — 장중에 +12% · 500억↑ 조건을 채운 종목이 생기면 기록됩니다.</div>`}
      ${otherLine}
      <p class="pb-note">같은 시세 기준 시각으로 다시 조회하면 아무것도 바뀌지 않으며, 이탈 뒤 재진입하면 <b>최초 포착 시각(first_seen_at)</b>은 그대로 두고 <b>최근 재진입 시각(last_reentered_at)</b>만 갱신합니다. 자료가 없으면 이탈이 아니라 <b>자료 부족(data_status=missing_data)</b>으로 남깁니다. 기준 거래소는 ${esc(C.exchange || "KRX")} 정규장입니다.</p>
    </section>`;
    return cmpHtml + capHtml;
  }
  function wirePullback() {
    // 접힘 아코디언(details)은 브라우저 기본 동작 — 추가 이벤트 없음. (새로고침 버튼만 연결)
    document.getElementById("pb-refresh")?.addEventListener("click", () => { delete cache["pullback.json"]; PULLBACK = null; rerender(); });
  }

  // ============================================================ v59 (2026-12-30): 「내 조건으로 좁히기」
  // 오늘의 후보(최대 3종목)에 사용자 조건 체크박스(AND) · 종목 비교표 · 탈락 이유 분석을 붙인다.
  // 판정 로직·조건 스키마·localStorage 는 assets/conditions.js(KM_COND).
  // 모듈을 못 불러오면(mcMod() == null) 기존 오늘의 후보 카드 그대로 보여 준다.
  //   조건 4개: gold3(황금봉 3선 위) · pull510(5·10일선 사이 눌림) · orange(주황땡땡이 RSI≤14) · yellow(노란신호 근사)
  //   노란신호는 음봉의달인 원본 수식이 확인되지 않았으므로 K-Market 자체 근사 기준이다.
  function mcMod() { return (typeof window !== "undefined" && window.KM_COND) || null; }
  function mcFmtAsOf(iso) { return String(iso || "").replace("T", " ").slice(5, 16) || "–"; }
  function mcCtxOf(E, st) { return { asOf: (E && E.as_of) || "", closed: !!(E && E.closed), params: st && st.params }; }
  const MC_K = { pass: "ok", provisional: "prov", unknown: "na", fail: "no", danger: "danger" };
  function mcStats(E) {
    const c = (E && E.counts) || {};
    const items = E && Array.isArray(E.items) ? E.items : [];
    const total = isNum(E && E.scanned) ? E.scanned : items.length;
    return [
      { k: "total", label: "전체 검색", v: total, note: `후보 풀 ${E && E.pool ? E.pool.total : "–"}종목 중 스캔 성공 — 전체 검색 종목 수` },
      { k: "trigger", label: "타점 충족", v: c.trigger ?? 0, note: "실제 매매 타점 발사(trigger) 종목 수" },
      { k: "near", label: "타점 근접", v: c.near ?? 0, note: "타점 임박(near) 종목 수" },
      { k: "watch", label: "눌림 대기", v: c.watching ?? 0, note: "눌림 대기(watching) 종목 수" },
      { k: "broken", label: "추세 이탈", v: c.broken ?? 0, note: "A 이탈(broken) — 60분 확정 종가가 20일선 아래로 이탈해 제외" },
    ];
  }
  function mcStatsHtml(E) {
    return `<div class="mc-stats" id="mc-stats" role="group" aria-label="오늘 검색 요약">${mcStats(E).map((r) => `<div class="mc-stat k-${r.k}" title="${esc(r.note)}"><span>${r.label}</span><b class="num">${r.v ?? "–"}<em>종목</em></b></div>`).join("")}</div>`;
  }
  function mcEvalList(cands, st, E) {
    const C = mcMod(), ctx = mcCtxOf(E, st);
    return cands.map((c) => ({ c, ev: C.evaluateItem(c.it, st, ctx), ctx }));
  }
  function mcVerdictOf(ev) {
    if (ev.matched) return { k: "ok", t: "충족" };
    if (ev.provisionalOnly) return { k: "prov", t: "잠정" };
    if (ev.failed.some((id) => ev.checks[id].state === "unknown")) return { k: "na", t: "미확인" };
    return { k: "no", t: "탈락" };
  }
  function mcTd(state, text, sub, title) {
    return `<td class="mc-td ${MC_K[state] || "no"}"${title ? ` title="${esc(title)}"` : ""}><b>${esc(text)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</td>`;
  }
  function mcCompareRows(rows) {
    return rows.map(({ c, ev }) => {
      const it = c.it, ck = ev.checks;
      const g = ck.gold3, p = ck.pull510, o = ck.orange, y = ck.yellow, vd = mcVerdictOf(ev);
      const goldState = g.state === "unknown" ? "unknown" : g.occurred ? "pass" : "fail";
      const threeState = g.state === "unknown" ? "unknown" : g.above ? "pass" : "fail";
      const threeText = threeState === "unknown" ? "미확인" : g.above ? "O" : "X";
      const pullState = p.state === "unknown" ? "unknown" : p.danger ? "danger" : p.between ? "pass" : "fail";
      const pullText = p.state === "unknown" ? "미확인" : p.between ? "O" : "X";
      const oState = o.state === "unknown" ? "unknown" : o.state;
      const oText = oState === "unknown" ? "미확인" : o.hit ? (o.provisional ? "잠정" : "O") : "X";
      const stoState = y.state === "unknown" ? "unknown" : y.stochCross ? (y.sProv ? "provisional" : "pass") : "fail";
      const stoText = stoState === "unknown" ? "미확인" : y.stochCross ? (y.sProv ? "O 잠정" : "O") : "X";
      const macState = y.state === "unknown" ? "unknown" : y.macdCross ? (y.mProv ? "provisional" : "pass") : "fail";
      const macText = macState === "unknown" ? "미확인" : y.macdCross ? (y.mProv ? "O 잠정" : "O") : "X";
      const yState = y.state === "unknown" ? "unknown" : y.state;
      const yText = y.state === "unknown" ? "미확인" : y.state === "provisional" ? "잠정" : y.mode === "sync" ? "동시" : y.mode === "seq" ? "순차" : "X";
      const ago = (a) => (a === 0 ? "이번 봉" : `${a}봉 전`);
      return `<tr class="mc-tr ${ev.matched ? "is-pass" : "is-fail"}" data-code="${esc(it.code)}">
        <th scope="row" class="mc-stk">${logoMark(it.code, it.name)}<div><b>${esc(it.name)}</b><span class="num">${esc(it.code)}</span><em class="num">${won(it.price)}원 · ${pct((it.rise || 0) / 100, 2)}</em></div></th>
        ${mcTd(goldState, g.value, g.occurred ? g.when : "", g.occurred ? `고가 ${won(g.high)} · 저가 ${won(g.low)} · 시가대비 +${isNum(g.rise) ? g.rise.toFixed(2) : "–"}%` : "")}
        ${mcTd(threeState, threeText, g.occurred && !g.above ? g.band : "")}
        ${mcTd(pullState, pullText, p.danger ? "20일선 이탈" : "")}
        <td class="mc-td num rsi${(o.state === "pass" || o.state === "provisional") ? " ok" : ""}"><b>${isNum(o.min5) ? o.min5.toFixed(1) : "–"}</b>${isNum(o.current) ? `<small>현재 ${o.current.toFixed(1)}</small>` : ""}</td>
        ${mcTd(oState, oText, "")}
        ${mcTd(stoState, stoText, y.stochCross && isNum(y.stochAgo) ? ago(y.stochAgo) : "")}
        ${mcTd(macState, macText, y.macdCross && isNum(y.macdAgo) ? ago(y.macdAgo) : "")}
        ${mcTd(yState, yText, y.mode === "sync" ? "같은 봉" : y.mode === "seq" ? `${Math.abs((y.stochAgo ?? 0) - (y.macdAgo ?? 0))}봉 차이` : "")}
        <td class="mc-td verdict"><span class="mc-verdict ${vd.k}">${vd.t}</span></td>
      </tr>`;
    }).join("");
  }
  function mcCheckLi(state, label, text, selected, extra) {
    const mark = state === "pass" ? "✓" : state === "provisional" ? "✓ 잠정" : state === "unknown" ? "미확인" : "✗";
    return `<li class="mc-li ${MC_K[state] || "no"}${selected ? " sel" : ""}"><i class="mc-li-m" aria-hidden="true">${mark}</i><b>${esc(label)}</b>${selected ? `<span class="mc-sel-tag">선택</span>` : ""}<span class="mc-li-t">${esc(text)}</span>${extra ? `<span class="mc-li-x">${extra}</span>` : ""}</li>`;
  }
  function mcWhyCard({ c, ev }) {
    const C = mcMod(), it = c.it, ck = ev.checks, v = entryView(it);
    const g = ck.gold3, p = ck.pull510, o = ck.orange, y = ck.yellow;
    const vd = mcVerdictOf(ev), an = C.analyze(it, ev, v);
    const sel = (id) => ev.selected.includes(id);
    const goldOccState = g.state === "unknown" ? "unknown" : g.occurred ? "pass" : "fail";
    const threeState = g.state === "unknown" ? "unknown" : g.above ? "pass" : "fail";
    const pullState = p.state === "unknown" ? "unknown" : p.between ? "pass" : "fail";
    const stoState = y.state === "unknown" ? "unknown" : y.stochCross ? (y.sProv ? "provisional" : "pass") : "fail";
    const macState = y.state === "unknown" ? "unknown" : y.macdCross ? (y.mProv ? "provisional" : "pass") : "fail";
    const yellowState = y.state;
    const tradeK = v.stat === "trigger" ? "ok" : v.stat === "broken" ? "danger" : "wait";
    const goldOccTxt = g.occurred ? `60분봉 황금봉 ${g.when} · 거래량 ${g.value} · 고가 ${won(g.high)} / 저가 ${won(g.low)}${isNum(g.rise) ? ` · 시가대비 +${g.rise.toFixed(2)}%` : ""}` : g.detail;
    const threeTxt = g.occurred ? (g.above ? `당시 일봉 5·10·20선 위 (종가 ${won(g.close)})` : `당시 ${g.band} — 3선 위 아님 (종가 ${won(g.close)}${g.ma_at_gold ? ` · 3선 ${won(g.ma_at_gold.ma_min)}~${won(g.ma_at_gold.ma_max)}` : ""})`) : "황금봉이 없어 3선 위 여부를 볼 수 없음";
    const stoTxt = y.state === "unknown" ? y.detail : (y.stochCross ? y.stochText : "최근 " + ((ev.params || {}).cross_within ?? 2) + "봉 안 상향 교차 없음");
    const macTxt = y.state === "unknown" ? y.detail : (y.macdCross ? y.macdText : "최근 " + ((ev.params || {}).cross_within ?? 2) + "봉 안 상향 교차 없음");
    return `<article class="mc-why ${ev.matched ? "is-pass" : "is-fail"}" data-code="${esc(it.code)}">
      <header class="mc-why-h">
        <div class="mc-why-nm">${logoMark(it.code, it.name)}<div><b>${esc(it.name)}</b><span class="num">${esc(it.code)}</span></div></div>
        <div class="mc-why-px num"><b>${won(it.price)}원</b><span class="${cls((it.rise || 0) / 100)}">${pct((it.rise || 0) / 100, 2)}</span></div>
      </header>
      <div class="mc-verdicts">
        <span class="mc-v ${vd.k}">선택 검색 조건: ${vd.t}</span>
        <span class="mc-v ${tradeK}">실제 매매 타점: ${esc(C.tradeLabel(v.stat))}</span>
      </div>
      <ul class="mc-checks">
        ${mcCheckLi(goldOccState, "황금봉 발생", goldOccTxt, sel("gold3"))}
        ${mcCheckLi(threeState, "3선 위 발생", threeTxt, sel("gold3"))}
        ${mcCheckLi(pullState, "5·10일선 사이 진입", p.detail, sel("pull510"), p.danger ? `<span class="mc-danger-in">⚠ ${esc(p.dangerText)}</span>` : "")}
        ${mcCheckLi(o.state, "RSI 14 이하 (주황땡땡이)", o.detail, sel("orange"))}
        ${mcCheckLi(stoState, "스토캐스틱 상향 교차", stoTxt, sel("yellow"))}
        ${mcCheckLi(macState, "MACD 상향 교차", macTxt, sel("yellow"))}
        ${mcCheckLi(yellowState, "노란신호 (자체 근사)", y.detail, sel("yellow"))}
      </ul>
      ${p.danger ? `<p class="mc-danger">⚠ ${esc(p.dangerText)}</p>` : ""}
      <dl class="mc-judge">
        <div><dt>현재 판단</dt><dd>${esc(an.judgment)}</dd></div>
        <div><dt>다음 확인 조건</dt><dd>${an.nextChecks.length ? an.nextChecks.map((x) => "· " + esc(x)).join("<br>") : "선택한 조건은 모두 충족 — 실제 매매 타점 발사 여부만 확인"}</dd></div>
        <div><dt>관찰 종료 조건</dt><dd>${esc(an.stopCondition)}</dd></div>
      </dl>
    </article>`;
  }
  function mcTodoHtml() {
    const C = mcMod();
    if (!C) return "";
    const todo = C.todoDefs || [];
    return `<details class="mc-todo" id="mc-todo"><summary>추가 예정 조건 ${todo.length}개 — 미구현 스텁 (원본 수식 확인 뒤 추가)</summary>
      <p class="mc-todo-note">판정 모듈(<b>assets/conditions.js</b>)에 자리만 만들어 두었어요. <b>확인되지 않은 원본 수식은 임의로 만들어 넣지 않습니다.</b> 조건마다 독립 함수로 분리돼 있어 하나씩 추가할 수 있어요.</p>
      <div class="mc-todo-grid">${todo.map((t) => `<span class="mc-todo-i"><b>${esc(t.label)}</b><span>미구현 · ${esc(t.note)}</span></span>`).join("")}</div>
    </details>`;
  }
  function myCondCardHtml() {
    const C = mcMod();
    if (!C) return "";
    const E = ENTRY;
    if (E === null || E === false) return `<section class="card section mc-card" id="mc-card"><div class="card-head"><div><h2>내 조건 비교 · 탈락 이유</h2></div></div><div class="empty sm">불러오는 중…</div></section>`;
    if (!E || E === "none" || !Array.isArray(E.items)) return "";
    const st = C.load();
    const cands = topCandidates(3);
    const head = `<div class="card-head"><div><h2>내 조건 비교 · 탈락 이유 <span class="mc-n">오늘의 후보 ${cands.length}종목</span></h2>
      <p class="mc-lede">오늘의 후보 ${cands.length}종목을 같은 기준으로 나란히 비교해요. <b>선택한 검색 조건의 충족</b>과 <b>실제 매매 타점 충족</b>은 따로 표시합니다. ① <b>노란신호는 음봉의달인 원본 수식이 확인되지 않았으므로 K-Market 자체 근사 기준</b>입니다.</p></div>
      <span class="mc-asof num">${esc(mcFmtAsOf(E.as_of))} 기준 · ${E.closed ? "장 마감 확정" : "장중(마지막 봉 미완성 가능)"}</span></div>`;
    if (!cands.length) return `<section class="card section mc-card" id="mc-card">${head}<div class="empty sm">오늘의 후보가 없어 비교할 종목이 없어요.</div></section>`;
    const rows = mcEvalList(cands, st, E);
    const legend = `<div class="mc-legend"><span class="lg ok"><i></i>충족</span><span class="lg no"><i></i>미충족</span><span class="lg danger"><i></i>위험(20일선 이탈)</span><span class="lg na"><i></i>미확인</span><span class="lg prov"><i></i>잠정(미완성 봉)</span><span class="muted">기준: 일봉 종가 SMA 5·10·20 · 60분봉 지표(RSI 14 · 스토캐스틱 12,5,5 · MACD 12,26,9)</span></div>`;
    return `<section class="card section mc-card" id="mc-card">
      ${head}
      <h3 class="mc-sub-h">종목 비교표 <small>항목: 황금봉(배수) · 3선 위 · 5·10 눌림 · 최저 RSI · 주땡이 · 스토캐스틱 · MACD · 노란신호 · 선택 조건</small></h3>
      ${legend}
      <div class="mc-tblwrap" id="mc-compare" role="region" aria-label="종목 비교표 (가로로 넘겨 보세요)" tabindex="0">
        <table class="mc-tbl">
          <thead><tr><th scope="col">종목</th><th scope="col">황금봉<br>(배수)</th><th scope="col">3선 위</th><th scope="col">5·10<br>눌림</th><th scope="col">최저<br>RSI</th><th scope="col">주땡이<br>(≤14)</th><th scope="col">스토캐스틱</th><th scope="col">MACD</th><th scope="col">노란신호<br>(근사)</th><th scope="col">선택 조건</th></tr></thead>
          <tbody>${mcCompareRows(rows)}</tbody>
        </table>
      </div>
      <p class="mc-tbl-note">색: <b class="ok">초록 = 충족</b> · <b class="no">회색 = 미충족</b> · <b class="danger">빨강 = 위험(20일선 이탈)</b> · <b class="na">미확인 = 데이터 없음</b> · <b class="prov">잠정 = 미완성 봉에서 발생</b>. <b>노란신호는 음봉의달인 원본 수식이 확인되지 않았으므로 K-Market 자체 근사 기준</b>(스토캐스틱·MACD 상향 교차)입니다. 참고용 정보이며 매수·매도 권유가 아니에요.</p>
      <h3 class="mc-sub-h">탈락 이유 분석 <small>종목별 ✓/✗ · 현재 판단 · 다음 확인 조건 · 관찰 종료 조건</small></h3>
      <div class="mc-whylist" id="mc-why">${rows.map(mcWhyCard).join("")}</div>
      ${mcTodoHtml()}
    </section>`;
  }
  function mcHomeCandCard(cands) {
    const E = ENTRY, C = mcMod();
    const oldCard = `<section class="card v51-card hc-card" id="home-cands">
      <div class="card-head"><h2>오늘의 후보 <b class="num acc" id="cand-count">${cands.length}</b></h2><a class="more" href="#/entry">타점 전체 보기 ›</a></div>
      ${cands.length ? `<div class="hc-head"><span>종목 · 테마</span><span>추이</span><span>현재가</span><span>상태</span></div><div class="hc-rows">${cands.map(candRow).join("")}</div>`
        : `<div class="empty sm">조건 충족 종목 없음<br><a class="v51-link" href="#/entry">타점 전체 보기 ›</a></div>`}
      <p class="hc-note">entry.json 후보 중 <b>A 이탈·위험 경고</b>를 뺀 뒤 <b>타점 → 근접 → 대기</b> 순, 같으면 3선 근접도 · 거래대금 순 · <b>최대 3종목</b>${E && typeof E === "object" ? ` · ${esc(String(E.as_of || "").replace("T", " ").slice(0, 16))} 기준` : ""}</p>
    </section>`;
    if (!C || !E || typeof E !== "object" || !Array.isArray(E.items)) return oldCard;
    const st = C.load();
    const rows = mcEvalList(cands, st, E);
    const shown = rows.filter((r) => r.ev.matched);
    const prov = rows.filter((r) => r.ev.provisionalOnly);
    const selLabels = C.activeDefs.filter((d) => st.active[d.id]).map((d) => d.label);
    const selTxt = selLabels.length ? selLabels.join(" + ") + " (AND)" : "선택한 조건 없음 — 오늘의 후보 전체";
    const conds = C.activeDefs.map((d) => `<label class="mc-chk${st.active[d.id] ? " on" : ""}" title="${esc(d.desc)}"><input type="checkbox" data-mc-cond="${esc(d.id)}" id="mc-${esc(d.id)}"${st.active[d.id] ? " checked" : ""}><span>${esc(d.label)}</span></label>`).join("");
    return `<section class="card v51-card hc-card" id="home-cands">
      <div class="card-head"><h2>오늘의 후보 <b class="num acc" id="cand-count">${shown.length}</b><span class="mc-of">/ ${cands.length}종목</span></h2><a class="more" href="#/entry">타점 전체 보기 ›</a></div>
      ${mcStatsHtml(E)}
      <div class="mc-box" id="mc-box">
        <div class="mc-conds" role="group" aria-label="내 검색 조건">
          <span class="mc-conds-h">내 조건으로 좁히기 <small>체크한 조건을 모두 만족(AND)하는 종목만 남겨요</small></span>
          ${conds}
          <button type="button" class="btn sm mc-reset" id="mc-reset" title="기본값: 황금봉 3선 위 + 5·10일선 눌림">기본값</button>
        </div>
        <div class="mc-resline" id="mc-resline">
          <span class="mc-match">조건 충족 <b class="num${shown.length ? "" : " zero"}" id="mc-match-count">${shown.length}종목</b></span>
          <span class="mc-of2">오늘의 후보 ${cands.length}종목 중</span>
          ${prov.length ? `<span class="mc-prov-n">잠정 ${prov.length}종목 (미완성 봉 — 확정 대기)</span>` : ""}
          <span class="mc-sel">선택: ${esc(selTxt)}</span>
        </div>
      </div>
      ${frHomeHtml(cands, st, E)}
      ${shown.length
        ? `<div class="hc-head"><span>종목 · 테마</span><span>추이</span><span>현재가</span><span>상태</span></div><div class="hc-rows">${shown.map((r) => candRow(r.c)).join("")}</div>`
        : `<div class="empty sm mc-zero" id="mc-zero"><b>조건 충족 0종목</b><span>선택한 조건을 모두 만족하는 오늘의 후보가 없어요. 체크를 풀거나 <a class="v51-link" href="#/entry">타점 전체 보기 ›</a>에서 넓혀 보세요.</span></div>`}
      <p class="hc-note">오늘의 후보 = entry.json 후보 중 <b>A 이탈·위험 경고</b>를 뺀 뒤 <b>타점 → 근접 → 대기</b> 순 · 같으면 3선 근접도 · 거래대금 순 · <b>최대 3종목</b>${E.as_of ? ` · <b>${esc(mcFmtAsOf(E.as_of))} 기준</b>${E.closed ? " (장 마감 확정)" : " (장중 · 마지막 봉 미완성 가능)"}` : ""}. 위 체크박스 조건은 <b>AND</b>로 적용되고 브라우저(localStorage)에 저장돼요. 아래 「내 조건 비교 · 탈락 이유」에 종목별 비교표와 이유가 있어요.</p>
    </section>`;
  }
  function wireMyCond() {
    const C = mcMod(), F = frMod();
    if (F && document.querySelector("[data-fr-home]")) { try { F.bind($app, rerender); } catch { /* 이번 화면만 저장 상자 없이 */ } }
    if (!C) return;
    document.querySelectorAll("[data-mc-cond]").forEach((el) => {
      el.addEventListener("change", () => { C.setActive(el.dataset.mcCond, el.checked); rerender(); });
    });
    document.getElementById("mc-reset")?.addEventListener("click", () => { C.resetActive(); rerender(); });
  }

  // ============================================================ v60 (2026-12-30): 「내 검색식과 자동 복기」
  //  - 개인 검색식(A/B/C 기본식 + 직접 저장 최대 20개)과 설정은 이 브라우저 localStorage(km-mycond-v1)에만 둔다.
  //  - 공통 포착·종가 기록은 공개 자료 data/formula_review.json (scripts/formula_journal.py) — 개인 검색식 이름은 들어가지 않는다.
  //  - 화면 조각과 복기 계산은 assets/formula-review.js(KM_FORMULAS) · 판정은 assets/conditions.js(KM_COND).
  function frMod() { return (typeof window !== "undefined" && window.KM_FORMULAS) || null; }
  function frHomeHtml(cands, st, E) {
    const F = frMod();
    if (!F || !E || typeof E !== "object") return "";
    try { return F.home(cands.map((c) => c.it), E.as_of, st); } catch { return ""; }
  }
  function frModel() {
    const F = frMod();
    if (!F || !FORMULA || FORMULA === "none") return null;
    try { return F.evaluate(FORMULA); } catch { return null; }
  }
  function pageFormula() {
    const F = frMod(), L = lbMod();
    if (!F) return `<div id="formula-view"><section class="card section fr"><div class="fr-empty">복기 모듈을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.</div></section></div>`;
    if (FORMULA === null || FORMULA === false) return `<div id="formula-view"><section class="card section fr fr-review"><div class="empty sm">불러오는 중…</div></section></div>`;
    const lab = L ? L.formulaPageHtml(v62Model("formula")) : "";
    return `<div id="formula-view">${lab}${F.review(frModel())}</div>`;
  }
  function wireFormula() {
    const F = frMod();
    if (!F) return;
    try { F.bind($app, rerender, frModel()); } catch { /* 버튼 연결 실패해도 화면은 그대로 */ }
  }

  // ============================================================ v62 (2027-01-02): 시안 1단계 이식 — 「수식 연구실」
  //  - assets/formula-lab.js(KM_LAB): 안전한 수식 파서 · 홈 보드형 · 복기 노트 · 워치 알림 미리보기(체험용)
  //  - 개인 데이터는 브라우저 localStorage(km-formula-v62 · km-home-view-v62 · km-review-notes-v62 · km-watch-preview-v62)에만 둔다.
  //  - 모듈을 못 불러오면(lbMod() == null) 기존 화면 그대로 — v61 기능은 바뀌지 않는다.
  function lbMod() { return (typeof window !== "undefined" && window.KM_LAB) || null; }
  function v62Model(page) {
    const E = ENTRY && typeof ENTRY === "object" && Array.isArray(ENTRY.items) ? ENTRY : null;
    let cands = [];
    try { cands = topCandidates(3).map((c) => c.it); } catch { cands = []; }
    return { page, entry: E, candidates: cands, formula: FORMULA && typeof FORMULA === "object" ? FORMULA : null };
  }
  function wireV62(page) {
    const L = lbMod();
    if (!L) return;
    try { L.bind($app, { page, redraw: rerender, model: () => v62Model(page) }); } catch { /* 연결 실패해도 화면은 그대로 */ }
  }
  let WP_PENDING = false;
  // 헤더 워치 버튼 → 워치 알림 미리보기 모달(체험용). entry.json 이 아직 없으면 한 번 불러온 뒤 연다.
  function openWatchPreview() {
    const L = lbMod();
    if (!L) return;
    if (ENTRY === null || ENTRY === false) {
      if (WP_PENDING) return;
      WP_PENDING = true;
      getJSON("entry.json").then((j) => { if (ENTRY === null || ENTRY === false) ENTRY = j || "none"; WP_PENDING = false; L.openWatchModal(v62Model(location.hash.startsWith("#/formula") ? "formula" : "watch-preview")); }).catch(() => { WP_PENDING = false; });
      return;
    }
    L.openWatchModal(v62Model("watch-preview"));
  }
  // ---- v61: 홈 후보 기업분석 자동 수집 대상 (data/home_analysis.json) ----
  function haWhen(iso) {
    const hm = String(iso || "").slice(11, 16);
    if (!hm) return "";
    return parseInt(hm.slice(0, 2), 10) < 12 ? `오전 ${hm}` : `저녁 ${hm}`;
  }
  function homeAnaCard() {
    if (HOME_ANA === null || HOME_ANA === false) return "";
    if (!HOME_ANA || HOME_ANA === "none" || !Array.isArray(HOME_ANA.targets) || !HOME_ANA.targets.length) return "";
    const H = (Array.isArray(HOME_ANA.history) ? HOME_ANA.history : []).filter((h) => h && Array.isArray(h.targets) && h.targets.length).slice(-2);
    if (!H.length) return "";
    const day = String(H[H.length - 1].at || HOME_ANA.updated_at || "").slice(0, 10).replace(/-/g, ".");
    const blocks = H.map((h) => `<div class="ha-block"><div class="ha-time"><span>${esc(haWhen(h.at))}</span><b>${h.targets.length}종목</b></div><div class="ha-list">${h.targets.map((t) => `<a class="ha-pick" href="#/company/${esc(t.code)}"><b>${esc(t.name)}</b><small class="num">${esc(t.code)}</small></a>`).join("")}</div></div>`).join("");
    return `<section class="card section ha-card" id="home-analysis" data-count="${HOME_ANA.targets.length}">
      <div class="card-head"><h2>기업분석 자동 수집 대상</h2><span class="muted num" style="font-size:12.5px">${esc(day)} · 한국 시간</span></div>
      <div class="ha-grid">${blocks}</div>
      <p class="ha-note">홈 후보가 바뀌면 수급·뉴스·공시 수집 대상도 자동으로 바뀝니다. 관심 종목에 추가하지 않아도 홈 후보 최대 3종목을 수집해요.</p>
    </section>`;
  }

  // ---- 화면 조합: 오늘(홈) · 감시 · 복기 상단 ----
  function homeTopHtml() {
    const cands = topCandidates(3), sel = tcSelCode(), info = tcInfo(sel);
    const candCard = mcHomeCandCard(cands);
    return `<div class="home-top">
      ${candCard}
      ${homeAnaCard()}
      ${tradeCheckCard(sel, "home")}
      ${chartPreviewCard(info.it)}
      ${banCard()}
    </div>`;
  }
  function watchTopHtml() {
    const cands = topCandidates(3), sel = tcSelCode(), info = tcInfo(sel), it = info.it;
    const ban = forbiddenList(), hi = banHighlights(ban, 2);
    const listCard = `<section class="card v51-card wl-card" id="watch-list">
      <div class="card-head"><h2>집중 감시 <b class="num acc">${cands.length}</b></h2><a class="more" href="#/entry">타점 전체 ›</a></div>
      <div class="wl-rows">${cands.length ? cands.map(candRow).join("") : `<div class="empty sm">조건 충족 종목 없음 · <a class="v51-link" href="#/entry">타점 전체 보기 ›</a></div>`}</div>
    </section>`;
    const chart = it ? `<section class="card v51-card wc-card" id="watch-chart" data-code="${esc(it.code)}">
      <div class="wc-head">
        <div class="wc-t">${logoMark(it.code, it.name)}<div><b>${esc(it.name)}</b><span>${esc(entryTheme(it.code))} · ${esc(tcEntryText(it, info.v, info.z))}</span></div></div>
        <div class="wc-px num"><b>${won(it.price)}</b><span class="${cls((it.rise || 0) / 100)}">${pct((it.rise || 0) / 100, 2)}</span></div>
      </div>
      <div class="wc-meta"><span class="wc-chip">60분봉 타점</span><span>일봉 MA5·10·20 기준</span><a class="wc-link" href="#/company/${esc(it.code)}">종목 상세 ›</a></div>
      ${zoneChartSvg(it, { H: 260 })}
      ${zcLegend(it)}
      ${zcInd(it)}
      <div class="wc-foot"><span>판정 기준 · 일봉 MA5·10·20 기준(B1·B2·B3) · 60분봉 캔들 원본 없음 — 레벨·구간 차트</span><span>${ENTRY && ENTRY.closed ? "장 마감 확정" : "장중 · 현재 봉 미완성"}${ENTRY && ENTRY.as_of ? ` · ${esc(String(ENTRY.as_of).replace("T", " ").slice(5, 16))} 기준` : ""}</span></div>
    </section>` : `<section class="card v51-card wc-card"><div class="empty sm">타점 자료(entry.json)를 불러오면 차트가 표시돼요.</div></section>`;
    const minis = `<div class="wl-minis">
      <a class="card wl-mini" href="#/entry/ban"><span class="wl-mini-l"><span class="ban-shield">${V51_IC.shield}</span>매매 금지 <b class="num">${ban.length}</b></span><span class="wl-mini-r">${hi.map((b) => esc(b.it.name)).join(" · ") || "없음"} ›</span></a>
      <a class="card wl-mini" href="#/routine"><span class="wl-mini-l">매매 체크 <b class="num acc">${info.count}/4</b></span><span class="wl-mini-r">${info.stop ? `손절가 ${won(info.stop.price)}원` : "손절가 미입력"} ›</span></a>
    </div>`;
    return `<div class="watch-top">
      <div class="wt-left">${listCard}${banCard()}</div>
      <div class="wt-right">${chart}${tradeCheckCard(sel, "wide")}</div>
      ${minis}
    </div>`;
  }
  function pageRoutineTop() {
    const cands = topCandidates(3), sel = tcSelCode();
    return `<div class="rt-top">
      ${tradeCheckCard(sel, "review")}
      <div class="rt-side">
        <section class="card v51-card wl-card" id="rt-watch">
          <div class="card-head"><h2>집중 감시 <b class="num acc">${cands.length}</b></h2><a class="more" href="#/entry">타점 전체 ›</a></div>
          <div class="wl-rows">${cands.length ? cands.map(candRow).join("") : `<div class="empty sm">조건 충족 종목 없음 · <a class="v51-link" href="#/entry">타점 전체 보기 ›</a></div>`}</div>
        </section>
        ${banCard()}
      </div>
    </div>`;
  }
  function wireV51() {
    document.querySelectorAll("[data-tc-sel]").forEach((row) => {
      const code = row.dataset.tcSel;
      const pick = () => { if (tcSelCode() !== code) { tcSetSel(code); rerender(); } };
      row.addEventListener("click", (e) => { if (!e.target.closest("button")) pick(); });
      row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
      row.addEventListener("dblclick", () => { location.hash = "#/watch"; });
    });
    document.querySelectorAll("[data-cand-sheet]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); openStockSheet(b.dataset.candSheet); }));
    document.querySelectorAll("[data-tc-toggle]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const [code, key] = b.dataset.tcToggle.split(":");
      if (key === "stop") openStopModal(code);
      else { tcToggle(code, key); rerender(); }
    }));
    document.querySelectorAll("[data-tc-stop]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); openStopModal(b.dataset.tcStop); }));
  }

  async function route() {
    const parts = (location.hash || "#/").slice(2).split("/").map(decodeURIComponent);
    let page = parts[0] || "home";
    if (page === "search") { if (parts[1]) { location.replace(`#/company/${normCode(parts[1])}`); return; } page = "market"; }
    page = PAGE_ALIAS[page] || page;   // v51 별칭: #/sector→sectors · #/research→company · #/digest→brief
    const grp = groupOf(page);
    document.querySelectorAll(".nav a[data-group], .tabbar a[data-group]").forEach((a) => a.classList.toggle("active", !!grp && a.dataset.group === grp));
    let html = "";
    const wireGate = () => {
      document.querySelectorAll("[data-auth]").forEach((b) => b.addEventListener("click", () => openAuth(b.dataset.auth)));
      document.getElementById("gate-refresh")?.addEventListener("click", async () => { await loadProfile(); renderAuthButton(); rerender(); });
      document.getElementById("gate-info")?.addEventListener("click", openProfileInfo);
    };
    if (LOCKED_PAGES.has(page) && !CAN_SEE()) {
      $app.innerHTML = subnavHtml(page) + gateCard({ themes: "테마", sectors: "섹터", news: "뉴스", my: "내 투자", admin: "회원 관리", brief: "하루·주간 정리" }[page]);
      wireGate(); if (!window.__kmKeepScroll) window.scrollTo(0, 0);
      return;
    }
    if (page === "admin" && !IS_ADMIN()) { location.replace("#/"); return; }
    // 종목 목록 화면(시장·테마·섹터)의 황금봉 거래대금 흔적은 golden.json(회원은 최신 member_data)로 그리므로 미리 불러 둔다
    if ((page === "market" || page === "themes" || page === "sectors") && GOLDEN === null) {
      GOLDEN = false;
      loadGolden().then(() => rerender()).catch(() => { GOLDEN = "none"; });
    }
    // 종목 목록의 「일봉 보라봉 며칠 전」 배지도 #/purple 과 같은 보라봉 자료(PURPLE)로 그린다
    if ((page === "market" || page === "themes" || page === "sectors") && PURPLE === null) {
      PURPLE = false;
      loadPurple().then(() => rerender()).catch(() => {});
    }
    if ((page === "sectors" || page === "themes") && !GNEWS) GNEWS = (await getJSON("group_news.json")) || { g: {} };
    // 관심종목 보드 · 알림 내역 · 존 보드도 황금봉(golden.json)과 타점(entry.json) 자료를 쓴다
    if ((page === "watch" || page === "history" || page === "entry") && GOLDEN === null) {
      GOLDEN = false;
      loadGolden().then(() => rerender()).catch(() => { GOLDEN = "none"; });
    }
    if ((page === "watch" || page === "entry" || page === "sim" || page === "home" || page === "routine" || page === "formula") && ENTRY === null) {
      ENTRY = false;
      getJSON("entry.json").then((j) => { ENTRY = j || "none"; rerender(); });
    }
    // v55: 주도주 근사 필터 자료(홈 화면) — scripts/screen_leaders.py 가 장 마감 뒤 만든다
    if (page === "home" && LEADERS === null) {
      LEADERS = false;
      getJSON("leaders.json").then((j) => { LEADERS = j || "none"; rerender(); });
    }
    // v61: 홈 후보 자동 수집 대상·이력 (data/home_analysis.json · scripts/home_analysis.py)
    if (page === "home" && HOME_ANA === null) {
      HOME_ANA = false;
      getJSON("home_analysis.json").then((j) => { HOME_ANA = j || "none"; rerender(); });
    }
    // v56: 「5·10일선 눌림 | K-Market 모의」 — 홈(주도주 근사 필터 요약 배너) · 감시→타점 섹션
    if ((page === "home" || page === "entry") && PULLBACK === null) {
      PULLBACK = false;
      getJSON("pullback.json").then((j) => { PULLBACK = j || "none"; rerender(); });
    }
    // v58: 죠스바 (60분봉 · 전일 상한가 되돌림) — scripts/screen_jawsbar.py 가 장 마감 뒤 만든다
    if (page === "jawsbar" && JAWS === null) {
      JAWS = false;
      getJSON("jawsbar.json").then((j) => { JAWS = j || "none"; rerender(); });
    }
    // v60: 검색식 자동 복기 자료 — scripts/formula_journal.py 가 screen_entry 저장 때 포착을 쌓고 장 마감에 종가를 채운다
    if (page === "formula" && FORMULA === null) {
      FORMULA = false;
      getJSON("formula_review.json").then((j) => { FORMULA = j || "none"; rerender(); });
    }
    // v51: 오늘의 후보·선택 종목의 실제 종가 시계열(companies/*.json history·history_w)을 미니 스파크라인용으로 미리 읽어 둔다 (코드당 1회)
    if (ENTRY && typeof ENTRY === "object" && (page === "home" || page === "watch" || page === "routine" || page === "entry")) {
      const codes = new Set(topCandidates(3).map((c) => c.it.code));
      const selCode = tcSelCode(); if (selCode) codes.add(selCode);
      const miss = [...codes].filter((c) => !(c in CO));
      if (miss.length) await Promise.all(miss.map(async (c) => { CO[c] = (await getJSON(`companies/${c}.json`)) || null; }));
    }
    if (page === "watch" && USER && CAN_SEE() && !MYCACHE) await loadMine().catch(() => {});
    if ((page === "themes" || page === "sectors" || page === "market") && USER && CAN_SEE() && !MYCACHE) await loadMine().catch(() => {});
    if (!window.__kmKeepScroll) FLASH = {};
    if (page === "themes") html = pageThemes(parts[1]);
    else if (page === "sectors") html = pageSectors(parts);
    else if (page === "market") html = pageMarket(parts);
    else if (page === "company") html = await pageCompany(parts[1]);
    else if (page === "news") html = pageNews();
    else if (page === "admin") html = await pageAdmin();
    else if (page === "alerts") html = USER ? pageAlerts() : gateCard("알람");
    else if (page === "golden") html = USER ? pageGolden() : gateCard("황금봉");
    else if (page === "entry") html = pageEntry(parts);
    else if (page === "jawsbar") html = pageJawsbar();
    else if (page === "routine") html = pageRoutine();
    else if (page === "formula") html = pageFormula();
    else if (page === "sim") html = pageSim();
    else if (page === "watch") html = pageWatch();
    else if (page === "history") html = pageHistory();
    else if (page === "purple" || page === "signals") html = USER ? pagePurple() : gateCard("보라봉");
    else if (page === "my") html = await pageMy(parts[1]);
    else if (page === "terms") html = pageTerms();
    else if (page === "brief") { if (!JOURNAL) { const m = await memberData(); if (m.journal || m.review) [JOURNAL, REVIEW] = [m.journal || { days: {} }, m.review || {}]; } html = pageBrief(parts[1], parts[2]); }
    else html = pageHome();
    $app.innerHTML = subnavHtml(page) + html;
    wireSearch("home-q"); wireSearch("q"); wireSearch("cq"); wireInstall(); wireGate();
    wireV51(); wireLeaders(); wirePullback(); wireMyCond(); wireV62(page);
    if (page === "formula") wireFormula();
    if (page === "admin") wireAdmin();
    if (page === "alerts" && USER) wireAlerts();
    document.getElementById("sig-refresh")?.addEventListener("click", async () => { await loadSignals(true); SIGNAL_CAND = null; PURPLE = null; rerender(); });
    if (page === "purple" || page === "signals") wirePP();
    if (page === "golden") wireGolden();
    if (page === "entry") wireEntry();
    if (page === "jawsbar") wireJawsbar();
    if (page === "routine") wireRoutine();
    if (page === "sim") wireSim();
    if (page === "watch") wireWatch();
    if (page === "history") wireHistory();
    if (page === "market") wireMarket();
    if (page === "sectors" && !parts[1]) wireSectors();
    document.getElementById("tstar")?.addEventListener("click", (e) => toggleTheme(e.currentTarget).then(rerender));
    document.querySelectorAll("[data-login]").forEach((b) => b.addEventListener("click", () => openAuth("login")));
    document.getElementById("rank-more")?.addEventListener("click", () => { rankLimit += 30; rerender(); });
    if (page === "themes") wireThemes();
    if (page === "my") wireMy();
    if (page === "company") {
      const code = normCode(parts[1]) || trackedCodes()[0];  // v57: 소문자 코드(#/company/0015s0)도 같은 종목으로
      if (parts[1]) pushRecent(code);
      const c = await getJSON(`companies/${code}.json`);
      wireChart(sliceHist(c, chartRange));
      document.getElementById("star")?.addEventListener("click", (e) => toggleStar(e.currentTarget));
      document.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => { chartRange = b.dataset.range; rerender(); }));
    }
    if (page === "news") {
      document.querySelectorAll("[data-ntab]").forEach((b) => b.addEventListener("click", () => { newsTab = b.dataset.ntab; rerender(); }));
      document.querySelectorAll("[data-ncat]").forEach((b) => b.addEventListener("click", () => { newsCat = b.dataset.ncat; newsLimitMain = 12; rerender(); }));
      document.querySelectorAll("[data-mtone]").forEach((b) => b.addEventListener("click", () => { newsToneMain = b.dataset.mtone; newsLimitMain = 12; rerender(); }));
      document.getElementById("mnews-more")?.addEventListener("click", () => { newsLimitMain += 12; rerender(); });
      document.querySelectorAll("[data-nf]").forEach((b) => b.addEventListener("click", () => { newsFilter = b.dataset.nf; newsLimit = 20; rerender(); }));
      document.querySelectorAll("[data-nt]").forEach((b) => b.addEventListener("click", () => { newsTone = b.dataset.nt; newsLimit = 20; rerender(); }));
      document.querySelectorAll("[data-nsub]").forEach((b) => b.addEventListener("click", () => { newsSub = b.dataset.nsub; rerender(); }));
      document.getElementById("news-more")?.addEventListener("click", () => { newsLimit += 20; rerender(); });
      document.querySelector(".chip.on[data-nf], .chip.on[data-ncat]")?.scrollIntoView({ block: "nearest", inline: "center" });
    }
    if (!window.__kmKeepScroll) window.scrollTo(0, 0);
    if (page === "entry" && parts[1] === "ban") setTimeout(() => document.getElementById("en-ban")?.scrollIntoView({ block: "start" }), 0);
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
      const i = document.querySelector(".search-box input");
      if (i) { e.preventDefault(); i.focus(); i.scrollIntoView({ block: "center", behavior: "smooth" }); }
    }
  });
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-go]");
    if (el && !e.target.closest("a, button")) location.hash = el.dataset.go;
  });

  async function init() {
    let all;
    let live;
    let warn;
    [MNEWS, CFG, MK, LIST, NEWS, all, GROUPS, live, warn, US] = await Promise.all([getJSON("market_news.json"), getJSON("config.json"), getJSON("market.json"), getJSON("stocks.json"), getJSON("theme_news.json"), getJSON("market_all.json"), getJSON("groups.json"), getJSON("live.json"), getJSON("warnings.json"), getJSON("us_market.json")]);
    WARNS = warn?.w || {};
    (GROUPS?.themes || []).forEach((g) => (g.codes || []).forEach((c) => (CODE2THEMES[c] ||= []).push(g)));
    Object.values(CODE2THEMES).forEach((l) => l.sort((a, b) => b.chg - a.chg));
    if (!CFG || !MK) {
      $app.innerHTML = `<div class="empty">데이터를 불러오지 못했습니다. data 폴더가 함께 배포됐는지 확인해 주세요.</div>`;
      return;
    }
    LIST = LIST || [];
    LIST.forEach((r) => (LMAP[r[1]] = r));
    if (all?.rows) {
      ALLMETA = { as_of: all.as_of };
      for (const [c, v] of Object.entries(all.rows)) { const o = {}; all.fields.forEach((f, i) => (o[f] = v[i])); ALL[c] = o; }
    }
    applyLive(live);
    if (live?.idx) { IDX = live.idx; IDX_AT = live.updated_at; }
    document.title = CFG.site_title || document.title;
    if (window.KM_CONFIG?.advisorNo) { const el = document.getElementById("advisor-no"); if (el) el.textContent = ` 유사투자자문업 신고 ${window.KM_CONFIG.advisorNo}.`; }
    renderStatus();
    const invited = /type=invite/.test(location.hash);
    // 비밀번호 재설정 메일 링크로 들어온 경우: 로그인 정보가 주소에 담겨 오고, 라이브러리가 화면 준비 전에 처리해 버려서
    // 'PASSWORD_RECOVERY' 신호를 놓침 → 주소를 먼저 보고 새 비밀번호 창을 직접 띄움
    const recovery = /type=recovery/.test(location.hash) || /type=recovery/.test(location.search);
    const linkErr = (location.hash.match(/error_description=([^&]+)/) || [])[1];
    if (sbReady()) {
      const c = window.KM_CONFIG.supabase;
      SB = window.supabase.createClient(c.url, c.anonKey);
      const { data } = await SB.auth.getSession();
      USER = data.session?.user || null; TOKEN = data.session?.access_token || null;
      await loadProfile();
      if (USER && !(await checkDevice())) { USER = null; PROFILE = null; }
      // 주의: 이 콜백 안에서 Supabase 요청을 바로 await 하면 멈출 수 있어(라이브러리 잠금) setTimeout 으로 한 박자 늦춰 실행
      SB.auth.onAuthStateChange((ev, session) => {
        TOKEN = session?.access_token || null;
        setTimeout(async () => {
          const was = USER?.id;
          USER = session?.user || null;
          if (was !== USER?.id) { MYCACHE = null; PURPLE = null; await loadProfile(); if (USER) await checkDevice(); }
          renderAuthButton();
          if (USER && NEEDS_INFO() && was !== USER.id) openProfileInfo();
          if (ev === "PASSWORD_RECOVERY" && !document.getElementById("pwform")) openNewPassword();
          if (was !== USER?.id) { if (USER) loadMine().catch(() => {}); rerender(); }
        }, 0);
      });
      if (USER) loadMine().catch(() => {});
      if (USER && invited) { history.replaceState(null, "", location.pathname + "#/"); openNewPassword(true); }
      else if (recovery) {
        history.replaceState(null, "", location.pathname + "#/");
        if (USER) openNewPassword();
        else alertBox("재설정 링크가 만료됐거나 이미 쓰였어요. 로그인 → '비밀번호 찾기'를 다시 눌러 새 메일을 받아 주세요.");
      }
      if (linkErr) {
        history.replaceState(null, "", location.pathname + "#/");
        alertBox(/expired|invalid/i.test(decodeURIComponent(linkErr)) ? "메일 링크가 만료됐어요. 다시 요청해 주세요. (링크는 한 번만, 1시간 안에 쓸 수 있어요)" : "링크 오류: " + decodeURIComponent(linkErr.replace(/\+/g, " ")));
      }
      if (USER && NEEDS_INFO()) openProfileInfo();
      // 다른 기기 로그인 확인 + 새 알람: 화면에 돌아올 때와 3분마다
      const recheck = async () => { if (!USER) return; if (await checkDevice()) { await loadNotif(); renderAuthButton(); } };
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") recheck(); });
      setInterval(recheck, 180000);
    }
    renderAuthButton();
    renderTabbar();
    document.getElementById("watch-preview")?.addEventListener("click", openWatchPreview);   // v62: 워치 알림 미리보기(체험용)
    if ("serviceWorker" in navigator && location.protocol === "https:") {
      // 새 버전이 배포되면 sw.js 가 바로 skipWaiting→clients.claim → 여기서 한 번 새로고침해 새 화면으로 바꾼다
      const hadCtrl = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
      }).catch(() => {});
      let swReloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadCtrl && !swReloaded) { swReloaded = true; location.reload(); } });
    }
    window.addEventListener("hashchange", route);
    route();
    startLivePolling();
  }
  // 새 시세 묶음(live.json 또는 서버 5분 저장분) 받아들이기 → 바뀐 게 있으면 true
  function takeLive(L, flash = true) {
    if (!L?.rows || !L.updated_at) return false;
    // 지수(코스피·코스닥)·환율은 시세 묶음이 더 오래돼도 지수만 더 새로우면 받아들임
    let idxNew = false;
    if (L.idx?.kosdaq && (!IDX_AT || L.updated_at > IDX_AT || !IDX?.kosdaq)) { IDX = { ...(IDX || {}), ...L.idx }; IDX_AT = L.updated_at; idxNew = true; }
    if (L.fx && !FX) FX = L.fx;
    if (LIVE?.updated_at && L.updated_at <= LIVE.updated_at) {
      // 시세는 더 오래됐지만 브리핑이 더 새로우면 브리핑만 바꿈 (11:00·장 마감·NXT 마감 브리핑은 live.json 에만 있음)
      if (L.brief && LIVE && (!LIVE.brief || (L.brief.at || "") > (LIVE.brief.at || ""))) { LIVE.brief = L.brief; return true; }
      return idxNew;
    }
    if (LIVE?.brief && (!L.brief || (L.brief.at || "") < (LIVE.brief.at || ""))) L = { ...L, brief: LIVE.brief };
    const before = {};
    if (flash) for (const c of Object.keys(L.rows)) before[c] = ALL[c]?.close;
    applyLive(L);
    if (LIVE !== L) return false; // 날짜가 지난 묶음
    if (L.idx) { IDX = { ...(IDX || {}), ...L.idx }; IDX_AT = L.updated_at; }
    if (L.series) SERIES = L.series;
    if (L.fx) FX = L.fx;
    if (flash) for (const [c, v] of Object.entries(L.rows)) if (isNum(before[c]) && isNum(v[0]) && v[0] !== before[c]) FLASH[c] = v[0] > before[c] ? 1 : -1;
    return true;
  }
  function afterLive() { renderStatus(); if (safeToRerender()) rerender(); else renderDock(); }
  // 전 종목 시세(가장 큰 묶음)는 그 숫자를 쓰는 화면에서만 받음 → Supabase 전송량 절약
  const ROWS_PAGES = new Set(["home", "market", "themes", "sectors", "brief", "my", "purple"]);
  async function pullServer(flash = true) {
    const c = window.KM_CONFIG?.supabase;
    if (!c?.url) return;
    if (flash && !ROWS_PAGES.has((location.hash.replace(/^#\/?/, "") || "home").split("/")[0])) return;
    try {
      const q = SERVER_TS ? `&updated_at=gt.${encodeURIComponent(SERVER_TS)}` : "";
      const r = await fetch(`${c.url}/rest/v1/live_cache?id=eq.1&select=data,updated_at${q}`, { headers: { apikey: c.anonKey }, cache: "no-store" });
      if (!r.ok) return;
      const [row] = await r.json();
      if (!row) return;
      SERVER_TS = row.updated_at;
      if (takeLive(row.data, flash)) afterLive();
    } catch {}
  }
  // 매분 지수·환율(작은 묶음). 홈·시장 화면이면 오늘 1분 흐름(미니 차트)까지
  async function pullTick() {
    const c = window.KM_CONFIG?.supabase;
    if (!c?.url) return;
    const page = (location.hash.replace(/^#\/?/, "") || "home").split("/")[0];
    const wantSeries = page === "home" || page === "market";
    try {
      const sel = wantSeries ? "data,updated_at" : "updated_at,idx:data->idx,fx:data->fx";
      const q = TICK_TS && !(wantSeries && !SERIES) ? `&updated_at=gt.${encodeURIComponent(TICK_TS)}` : "";
      const r = await fetch(`${c.url}/rest/v1/live_cache?id=eq.2&select=${sel}${q}`, { headers: { apikey: c.anonKey }, cache: "no-store" });
      if (!r.ok) return;
      const [row] = await r.json();
      if (!row) return;
      TICK_TS = row.updated_at;
      const d = row.data || row;
      if (d.idx) { IDX = d.idx; if (isNum(d.idx.kospi?.close)) MK.kospi = { ...(MK.kospi || {}), close: d.idx.kospi.close, chg: d.idx.kospi.chg }; }
      if (d.fx) FX = d.fx;
      if (d.series) SERIES = d.series;
      if (wantSeries && safeToRerender()) rerender(); else renderDock();
    } catch {}
  }
  // 화면을 켜 둔 동안: 1분마다 서버 5분 시세 확인(바뀌었을 때만 내려받음), 5분마다 live.json(브리핑) 확인,
  // 실시간 설정이면 보고 있는 종목·시장 탭에 보이는 종목·관심 종목 패널은 10초마다
  const safeToRerender = () => !document.querySelector(".modal-bg") && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  function startLivePolling() {
    setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`data/live.json?t=${Date.now()}`, { cache: "no-store" });
        if (r.ok && takeLive(await r.json())) afterLive();
      } catch {}
    }, 300000);
    pullServer(false).then(pullTick);
    setInterval(() => { if (document.visibilityState === "visible") pullServer().then(pullTick); }, 60000);
    window.addEventListener("hashchange", () => { const p = (location.hash.replace(/^#\/?/, "") || "home").split("/")[0]; if (ROWS_PAGES.has(p)) pullServer(); if ((p === "home" || p === "market") && !SERIES) pullTick(); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { pullServer().then(pullTick); setTimeout(realtimeTick, 500); } });
    window.addEventListener("resize", () => { clearTimeout(window.__kmRs); window.__kmRs = setTimeout(renderDock, 200); });
    renderDock();
    if (!window.KM_CONFIG?.realtime || !SB) return;
    setInterval(realtimeTick, 10000);
    window.addEventListener("hashchange", () => setTimeout(realtimeTick, 300));
    window.addEventListener("scroll", () => { clearTimeout(window.__kmSc); window.__kmSc = setTimeout(() => { if (location.hash.startsWith("#/market")) realtimeTick(); }, 1200); }, { passive: true });
    setTimeout(realtimeTick, 1500);
  }
  // 시장 탭에서 지금 화면에 보이는 종목 (최대 30)
  function visibleCodes() {
    const h = window.innerHeight;
    return [...document.querySelectorAll(".mk-table tbody tr[data-go]")]
      .filter((tr) => { const r = tr.getBoundingClientRect(); return r.bottom > 60 && r.top < h; })
      .map((tr) => tr.dataset.go.split("/").pop()).slice(0, 30);
  }
  const DOCK_ON = () => window.innerWidth >= 1400;
  // 오른쪽 패널(넓은 화면): 오늘 황금봉 TOP 5 + 맨 아래 지수 바
  function renderDock() {
    if (!$app) return;
    let p = document.getElementById("watch-dock");
    if (!p) { p = document.createElement("aside"); p.id = "watch-dock"; document.body.appendChild(p); }
    // 자료는 황금봉 화면과 같은 곳(loadGolden)에서 — 회원은 최신 member_data, 아니면 공개 data/golden.json
    if (GOLDEN === null && DOCK_ON()) {
      GOLDEN = false;
      loadGolden().then(() => { if (location.hash.startsWith("#/golden")) rerender(); else renderDock(); })
        .catch(() => { GOLDEN = "none"; renderDock(); });
    }
    let body;
    if (GOLDEN === null || GOLDEN === false) body = `<div class="dock-empty">불러오는 중…</div>`;
    else {
      const top = goldenTop5();
      if (!top.length) body = `<div class="dock-empty">오늘 포착된 황금봉이 아직 없어요</div>`;
      else body = top.map((h) => {
        const q = ALL[h.code] || MK.stocks?.[h.code] || {};
        const now = isNum(q.close) ? q.close : h.c;
        const chg = isNum(q.chg) ? q.chg : (isNum(h.vs) ? h.vs / 100 : null);
        return `<div class="dock-row gdock-row" data-go="#/company/${h.code}" title="${esc(`${h.name} (${h.code}) · ${goldBarLabel(h)} · 거래량 ${h.vx.toFixed(1)}배 · 시가→종가 +${h.rise.toFixed(1)}% · 거래대금 ${bigWon(h.amt)}`)}">
          ${logoMark(h.code, h.name)}
          <div class="dn"><div class="gdn-top"><span class="nm">${esc(h.name)}</span><span class="code num">${esc(h.code)}</span></div>
            <div class="gdn-sub"><b class="num vx">${h.vx >= 100 ? h.vx.toFixed(0) : h.vx.toFixed(1)}배</b><span class="bar">${esc(goldBarLabel(h))}</span></div></div>
          <div class="r"><div class="num dp" data-px="${h.code}">${won(now)}원</div><div class="num ${cls(chg)} dc">${isNum(chg) ? pct(chg, 2) : "–"}</div></div>
        </div>`;
      }).join("");
    }
    const stamp = GOLDEN && typeof GOLDEN === "object" ? String(GOLDEN.updated_at || "").slice(11, 16) : "";
    p.innerHTML = `<div class="dock-head"><b>오늘 황금봉 TOP 5</b>${stamp ? `<span class="muted num" style="font-size:11.5px">${esc(stamp)} 기준</span>` : ""}<a class="more" href="#/golden">전체 →</a></div><div class="dock-list">${body}</div>`;
    // 맨 아래 지수 바
    let t = document.getElementById("ticker");
    if (!t) { t = document.createElement("div"); t.id = "ticker"; document.body.appendChild(t); }
    const k = IDX?.kospi || MK.kospi, q = IDX?.kosdaq, b = MK.breadth;
    const item = (n, v) => (v && isNum(v.close) ? `<span class="tk"><b>${n}</b> <span class="num">${idxFmt(v.close)}</span> <span class="num ${cls(v.chg)}">${pct(v.chg, 2)}</span></span>` : "");
    const fxItem = FX && isNum(FX.rate) ? `<span class="tk"><b>달러 환율</b> <span class="num">${FX.rate.toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>${isNum(FX.chg) ? ` <span class="num ${cls(FX.chg)}">${pct(FX.chg, 2)}</span>` : ""}</span>` : "";
    t.innerHTML = `${item("코스피", k)}${item("코스닥", q)}${fxItem}${b ? `<span class="tk"><b>상승</b> <span class="num up">${(b.up || 0).toLocaleString()}</span> <b>하락</b> <span class="num down">${(b.down || 0).toLocaleString()}</span></span>` : ""}
      <span class="tk muted">${LIVE ? `${LIVE.session === "nxt" ? "NXT · " : ""}시세 ${esc(LIVE.updated_at.slice(11, 16))}` : esc(MK.as_of || "")}${RT_AT ? " · 실시간" : ""}</span>`;
    document.body.classList.add("has-ticker");
  }
  // 한국투자증권 실시간 시세 (Supabase Edge Function 'kis-quote'를 거쳐서, 승인 회원만)
  function rtPill(text, bad) {
    let el = document.getElementById("rt-pill");
    if (!el) { el = document.createElement("div"); el.id = "rt-pill"; document.body.appendChild(el); }
    el.textContent = text || ""; el.style.display = text ? "block" : "none"; el.className = bad ? "bad" : "";
  }
  let RT_LAST = 0;

  async function realtimeTick() {
    const [page, a1] = (location.hash.replace(/^#\/?/, "") || "home").split("/");
    const loud = page === "company" || page === "my";
    const quiet = (msg, bad) => rtPill(loud ? msg : "", bad);
    if (document.visibilityState !== "visible") return;
    if (!USER) return quiet("실시간: 로그인 필요", true);
    if (!CAN_SEE()) return quiet("실시간: 승인 회원 전용", true);
    const kst = new Date(Date.now() + 9 * 3600000), d = kst.getUTCDay(), hm = kst.getUTCHours() * 60 + kst.getUTCMinutes();
    if (d === 0 || d === 6 || hm < 480 || hm > 1200) return quiet("실시간: 장 시간 아님(평일 08~20시)"); // 평일 08:00~20:00 만
    if (Date.now() - RT_LAST < 3000) return; // 너무 잦은 호출 막기
    const nxt = hm < 540 || hm > 940; // 장 전(08:00~09:00)·장 후(15:40~20:00)는 NXT 가격
    let codes = [];
    if (page === "company" && isStockCode(a1 || "")) codes = [normCode(a1)];
    else if (page === "my" && MYCACHE) codes = [...MYCACHE.watch.map((w) => w.code), ...MYCACHE.trades.map((t) => t.code)];
    else if (page === "market") codes = visibleCodes();
    if (DOCK_ON() && MYCACHE) codes = codes.concat(MYCACHE.watch.map((w) => w.code));
    codes = [...new Set(codes)].slice(0, 30);
    if (!codes.length) return rtPill(page === "company" ? "실시간: 종목을 골라 주세요" : "");
    if (!TOKEN) return quiet("실시간: 로그인 정보 확인 중…");
    if (!RT_AT && !RT_ERR) quiet("실시간 연결 중…");
    RT_LAST = Date.now();
    try {
      // supabase-js 의 invoke 대신 직접 호출 (라이브러리 잠금으로 멈추는 일 방지) + 8초 넘으면 포기
      const c = window.KM_CONFIG.supabase, ac = new AbortController(), to = setTimeout(() => ac.abort(), 8000);
      const res = await fetch(`${c.url}/functions/v1/kis-quote`, { method: "POST", signal: ac.signal, headers: { "content-type": "application/json", apikey: c.anonKey, Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ codes, market: nxt ? "NX" : "J" }) });
      clearTimeout(to);
      const data = await res.json().catch(() => null), error = res.ok ? null : { message: `${res.status}` };
      if (error || !data?.quotes) {
        const msg = data?.error ? `${res.status} ${data.error}` : error?.message || "응답 없음";
        RT_ERR = String(msg).slice(0, 200); console.warn("[kis-quote]", RT_ERR); renderStatus(); rtPill("실시간 오류: " + RT_ERR.slice(0, 60), true); return;
      }
      let changed = false;
      for (const [c, q] of Object.entries(data.quotes)) {
        const before = ALL[c]?.close ?? MK.stocks?.[c]?.close;
        liveFix(ALL[c], q.close, q.chg, q.amount); liveFix(MK.stocks?.[c], q.close, q.chg, q.amount);
        if (isNum(before) && before !== q.close) { changed = true; FLASH[c] = q.close > before ? 1 : -1; }
      }
      RT_AT = data.at; RT_ERR = null; renderStatus();
      rtPill(`${nxt ? "NXT " : ""}실시간 ${new Date(Date.now() + 9 * 3600000).toISOString().slice(11, 19)}`);
      if (changed && safeToRerender()) rerender(); else { FLASH = {}; renderDock(); }
    } catch (e) { RT_ERR = e?.name === "AbortError" ? "응답이 8초 넘게 없음" : String(e?.message || e).slice(0, 200); renderStatus(); rtPill("실시간 오류: " + RT_ERR.slice(0, 60), true); }
  }
  let RT_AT = null, RT_ERR = null, TOKEN = null;

  // ------------------------------------------------------------ v52 스플래시(대문): 세션 첫 진입 1회 2초 업데이트 바 (v53: 정중앙 3단 flex + 화면 크기 보정)
  function initSplash() {
    const el = document.getElementById("km-splash");
    if (!el) return;
    let seen = false;
    try { seen = sessionStorage.getItem("km-splash-seen") === "1"; } catch (e) {}
    if (seen) { el.remove(); return; }
    const bar = el.querySelector(".km-sp-bar");
    const fill = el.querySelector(".km-sp-bar i");
    const status = document.getElementById("km-sp-status");
    const DUR = 2000;
    let start = null, raf = 0, done = false;
    // v53: 일부 Android 인앱 브라우저에서 position:fixed 상자가 문서 폭·높이로 늘어나 스플래시가 오른쪽·아래로
    // 밀리는 문제 방어 — 실제로 보이는 창 크기(innerWidth/innerHeight)로 스플래시 상자를 맞춘다.
    const fit = () => {
      if (done) return;
      const w = Math.round(window.innerWidth || 0), h = Math.round(window.innerHeight || 0);
      if (w > 0) el.style.width = w + "px";
      if (h > 0) el.style.height = h + "px";
    };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    const markSeen = () => { try { sessionStorage.setItem("km-splash-seen", "1"); } catch (e) {} };
    const finish = () => {
      if (done) return;
      done = true; markSeen();
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
      if (raf) cancelAnimationFrame(raf);
      if (fill) fill.style.width = "100%";
      if (bar) bar.setAttribute("aria-valuenow", "100");
      el.classList.add("is-out");
      setTimeout(() => el.remove(), 380);
    };
    const tick = (now) => {
      if (done) return;
      if (start === null) start = now;
      const p = Math.min(1, (now - start) / DUR);
      const pct = Math.round(p * 100);
      if (fill) fill.style.width = pct + "%";
      if (bar) bar.setAttribute("aria-valuenow", String(pct));
      if (status && p >= 0.8) status.textContent = "거의 다 됐어요!";
      if (p >= 1) { finish(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    el.addEventListener("click", finish);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " " || e.key === "Escape") { e.preventDefault(); finish(); } });
  }
  initSplash();
  init();
})();
