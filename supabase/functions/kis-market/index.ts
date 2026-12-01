// 시세 저장 (Supabase 예약 작업이 1분마다 부름)
// - 회원 화면은 이 표를 읽기만 함 → 회원이 늘어도 한국투자증권 호출 수는 그대로
// - 평일 08:00~20:05(한국시간)만 일함. 09:00 전·15:40 뒤는 넥스트레이드(NX) 가격
// - 매분: 코스피·코스닥 지수 + 원·달러 환율 + 오늘 1분 흐름(미니 차트용) → live_cache id=2
// - 5분마다(정각 기준 0·5·10…분): 전 종목 시세 → live_cache id=1
// 비밀 값: KIS_APP_KEY, KIS_APP_SECRET (kis-quote 와 같음). 예약 작업 확인용 열쇠는 DB 의 app_secret 표에만 있음
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const KIS = "https://openapi.koreainvestment.com:9443";
const STOCKS_URL = "https://kingtaewook.github.io/k-market/data/stocks.json";
const num = (v: unknown) => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : null; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

async function kisToken(admin: ReturnType<typeof createClient>) {
  const { data } = await admin.from("kis_token").select("token, expires_at").eq("id", 1).maybeSingle();
  if (data && new Date(data.expires_at).getTime() - 600_000 > Date.now()) return data.token as string;
  const r = await fetch(`${KIS}/oauth2/tokenP`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", appkey: Deno.env.get("KIS_APP_KEY"), appsecret: Deno.env.get("KIS_APP_SECRET") }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("KIS 토큰 발급 실패: " + (j.error_description || j.msg1 || r.status));
  const exp = Date.now() + (Number(j.expires_in) || 86400) * 1000;
  await admin.from("kis_token").upsert({ id: 1, token: j.access_token, expires_at: new Date(exp).toISOString() });
  return j.access_token as string;
}

async function kisGet(token: string, path: string, trId: string, params: Record<string, string>) {
  const h = { authorization: `Bearer ${token}`, appkey: Deno.env.get("KIS_APP_KEY")!, appsecret: Deno.env.get("KIS_APP_SECRET")!, tr_id: trId, custtype: "P", "content-type": "application/json; charset=utf-8" };
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${KIS}${path}?${new URLSearchParams(params)}`, { headers: h });
    const j = await r.json().catch(() => ({}));
    if (j.rt_cd === "0") return j;
    if (String(j.msg_cd || "").includes("EGW00201")) { await sleep(600 * (i + 1)); continue; } // 초당 한도 → 쉬었다 다시
    throw new Error(`${trId} ${j.msg_cd} ${j.msg1}`);
  }
  throw new Error(`${trId} 호출 한도 초과`);
}

// 원·달러 환율 (네이버 증권 공개 시세, 실패하면 null)
async function usdkrw(): Promise<{ rate: number; chg: number | null } | null> {
  const urls = [
    "https://m.stock.naver.com/front-api/marketIndex/productDetail?category=exchange&reutersCode=FX_USDKRW",
    "https://api.stock.naver.com/marketindex/exchange/FX_USDKRW",
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } });
      if (!r.ok) continue;
      const j = await r.json();
      const o = j?.result || j?.exchangeInfo || j;
      const rate = num(o?.closePrice ?? o?.calcPrice ?? o?.nowValue);
      if (rate) return { rate, chg: (num(o?.fluctuationsRatio) ?? null) !== null ? num(o.fluctuationsRatio)! / 100 : null };
    } catch (e) { console.log("fx", u, String(e)); }
  }
  return null;
}

// ---------------------------------------------------------------- 눌림목 실시간 알림
// 후보(signal_cand: 매일 16:05 GitHub 작업이 저장) 의 현재가를 1분마다 받아
// 60분봉 5·10 이동평균(확정 봉 + 지금 만들어지는 봉) 사이로 "들어오는 순간" 알림 → 사이트 알람 + 휴대폰 푸시
// 받는 사람: 승인 회원 중 관리자가 '눌림목 알림'을 켜 준 회원 (+ 관리자). 한 종목은 하루 한 번만
async function vapidKeys(admin: ReturnType<typeof createClient>) {
  const { data } = await admin.from("app_secret").select("val").eq("id", "vapid_private").maybeSingle();
  const { data: pub } = await admin.from("app_public").select("val").eq("id", "vapid_public").maybeSingle();
  if (data?.val && pub?.val) return { publicKey: pub.val as string, privateKey: data.val as string };
  const k = webpush.generateVAPIDKeys(); // 처음 한 번만 서버 안에서 만들고 보관 (사람이 볼 필요 없음)
  await admin.from("app_secret").upsert({ id: "vapid_private", val: k.privateKey });
  await admin.from("app_public").upsert({ id: "vapid_public", val: k.publicKey });
  return k;
}

async function sendPush(admin: ReturnType<typeof createClient>, userIds: string[], payload: Record<string, string>) {
  if (!userIds.length) return 0;
  const keys = await vapidKeys(admin);
  webpush.setVapidDetails("https://kingtaewook.github.io/k-market/", keys.publicKey, keys.privateKey);
  const { data: subs } = await admin.from("push_subs").select("endpoint, p256dh, auth").in("user_id", userIds);
  let ok = 0;
  for (const s of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 900 });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint); // 해지된 기기
      else console.log("push 실패", code, String(e).slice(0, 120));
    }
  }
  return ok;
}

async function signalStep(admin: ReturnType<typeof createClient>, token: string, hm: number, date: string) {
  const { data: cands } = await admin.from("signal_cand").select("*");
  if (!cands?.length) return { signal: 0 };
  const price: Record<string, number> = {};
  for (let i = 0; i < cands.length; i += 30) {
    const p: Record<string, string> = {};
    cands.slice(i, i + 30).forEach((c, n) => { p[`FID_COND_MRKT_DIV_CODE_${n + 1}`] = "J"; p[`FID_INPUT_ISCD_${n + 1}`] = c.code; });
    const j = await kisGet(token, "/uapi/domestic-stock/v1/quotations/intstock-multprice", "FHKST11300006", p);
    for (const o of j.output || []) { const px = num(o.inter2_prpr); if (o.inter_shrn_iscd && px) price[o.inter_shrn_iscd] = px; }
  }
  const slot = Math.min(6, Math.max(0, Math.floor((hm - 540) / 60)));   // 0=9시봉 … 6=15시봉
  const hits: { c: Record<string, any>; px: number; lo: number; hi: number }[] = [];
  for (const c of cands) {
    const px = price[c.code];
    if (!px) continue;
    let closes: number[] = Array.isArray(c.closes60) ? c.closes60.map(Number) : [];
    if (c.slot !== null && c.slot !== slot && c.last_price && slot > c.slot) closes = [...closes, Number(c.last_price)].slice(-30); // 지난 봉 확정
    if (closes.length < 10) continue;
    // 60분봉 이동평균 (마지막 = 지금 만들어지는 봉, 종가 = 현재가)
    const arr = [...closes, px], n = arr.length;
    const ma = (k: number, end: number) => (end - k + 1 < 0 ? NaN : arr.slice(end - k + 1, end + 1).reduce((a, b) => a + b, 0) / k);
    const m5 = ma(5, n - 1), m10 = ma(10, n - 1), lo = m10, hi = m5;
    // ① 5선 > 10선 이고, 최근 14봉 안에 골든크로스(5선이 10선을 아래→위로)
    let gc = false;
    for (let j = n - 1; j >= Math.max(10, n - 14); j--) if (ma(5, j) > ma(10, j) && ma(5, j - 1) <= ma(10, j - 1)) { gc = true; break; }
    // ② 직전 60분봉 종가가 5선 위에 있다가, 지금 가격이 5선 아래 ~ 10선 위로 내려옴
    const wasAbove = arr[n - 2] > ma(5, n - 2);
    const inside = m5 > m10 && gc && px <= m5 && px >= m10 && (wasAbove || c.inside);
    if (inside && !c.inside && c.alerted_date !== date) hits.push({ c, px, lo, hi });
    await admin.from("signal_cand").update({
      closes60: closes, slot, last_price: px, inside,
      ...(inside && !c.inside && c.alerted_date !== date ? { alerted_date: date } : {}),
    }).eq("code", c.code);
  }
  if (!hits.length) return { signal: 0 };
  const now = new Date().toISOString();
  await admin.from("signals").upsert(hits.map(({ c, px, lo, hi }) => ({
    date, at: now, kind: "pullback", code: c.code, name: c.name, price: px,
    info: { lo: Math.round(lo), hi: Math.round(hi), base: c.base, trend: c.trend, rule: "60분봉 골든크로스(14봉 안) 뒤 5선→10선 눌림" },
  })), { onConflict: "date,kind,code", ignoreDuplicates: true });
  return { signal: hits.length };
}

// ---------------------------------------------------------------- 5분봉 다이아몬드 실시간 (태욱 키움 수식)
// 5분마다 받는 전 종목 시세(현재가·누적 거래대금) 두 번을 비교해 5분봉을 만듦 → 증권사 호출 추가 없음
//   봉 거래대금 > 90억  and  현재가 > 5분 전 가격 × 1.02  and  현재가 <= 5분 전 가격 × 1.10  and  봉 거래대금 > 직전 봉 × 2
// 상태는 live_cache id=3 (회원 화면은 읽지 않음). 09:05~09:10 봉부터 15:15~15:20 봉까지. 종목당 하루 한 번 알림
const D_AMT = 90e8, D_RISE = 1.02, D_MULT = 2, D_MAX = 1.10, D_TOP = 10;
async function diamondStep(admin: ReturnType<typeof createClient>, rows: Record<string, (number | null)[]>, hm: number, date: string) {
  if (hm % 5 !== 0) return { diamond: 0 };
  const { data: row } = await admin.from("live_cache").select("data").eq("id", 3).maybeSingle();
  const st = (row?.data || {}) as Record<string, any>;
  const same = st.date === date && hm - st.t === 5;
  const px: Record<string, number> = {}, amt: Record<string, number> = {}, bar: Record<string, number> = {};
  const hits: { code: string; px: number; o: number; b: number; x: number }[] = [];
  for (const [code, r] of Object.entries(rows)) {
    const p = r[0], a = r[2];
    if (!p || a === null || a === undefined) continue;
    px[code] = p; amt[code] = a;
    if (!same || st.amt?.[code] === undefined) continue;
    const b = a - st.amt[code], o = st.px[code];
    if (b < 0 || !o) continue;
    bar[code] = b;
    const prev = st.bar?.[code];
    if (hm >= 550 && hm <= 920 && prev > 0 && b > D_AMT && p > o * D_RISE && p <= o * D_MAX && b > prev * D_MULT && st.alerted?.[code] !== date)
      hits.push({ code, px: p, o, b, x: b / prev });
  }
  hits.sort((a, b) => b.b - a.b);
  const top = hits.slice(0, D_TOP);
  const alerted = st.date === date ? { ...(st.alerted || {}) } : {};
  for (const h of top) alerted[h.code] = date;
  await admin.from("live_cache").upsert({ id: 3, data: { date, t: hm, px, amt, bar, alerted }, updated_at: new Date().toISOString() });
  if (!top.length) return { diamond: 0 };
  const list: unknown[][] = await (await fetch(STOCKS_URL, { cache: "no-store" })).json().catch(() => []);
  const nameOf = Object.fromEntries(list.map((r) => [String(r[1]), String(r[0])]));
  const t0 = `${String(Math.floor((hm - 5) / 60)).padStart(2, "0")}:${String((hm - 5) % 60).padStart(2, "0")}`;
  const now = new Date().toISOString();
  await admin.from("signals").upsert(top.map((h) => ({
    date, at: now, kind: "diamond", code: h.code, name: nameOf[h.code] || h.code, price: h.px,
    info: { bar: t0, rise: +((h.px / h.o - 1) * 100).toFixed(1), amt: Math.round(h.b / 1e8), x: +h.x.toFixed(1) },
  })), { onConflict: "date,kind,code", ignoreDuplicates: true });
  return { diamond: top.length };
}

// ---------------------------------------------------------------- 신호 요약 알림
// 새 신호(아직 안 알린 것)가 있으면 "모였어요" 한 번만 → 사이트 알람 + 휴대폰 푸시. 10분에 한 번까지
const KIND_LABEL: Record<string, string> = { diamond: "💎 다이아몬드", pullback: "🎯 눌림목", golden: "🥇 황금 다이아몬드" };
async function flushSummary(admin: ReturnType<typeof createClient>, date: string) {
  const { data: fresh } = await admin.from("signals").select("id, kind, name").eq("date", date).is("notified_at", null).order("at");
  if (!fresh?.length) return 0;
  const { data: last } = await admin.from("signals").select("notified_at").eq("date", date).not("notified_at", "is", null).order("notified_at", { ascending: false }).limit(1);
  if (last?.[0]?.notified_at && Date.now() - new Date(last[0].notified_at).getTime() < 10 * 60_000) return 0;
  const by: Record<string, string[]> = {};
  for (const f of fresh) (by[f.kind] ||= []).push(f.name);
  const title = `📊 새 신호 ${fresh.length}개가 모였어요`;
  const body = Object.entries(by).map(([k, ns]) => `${KIND_LABEL[k] || k} ${ns.length} (${ns.slice(0, 3).join(", ")}${ns.length > 3 ? " 외" : ""})`).join(" · ") + " — 신호 화면에서 확인";
  const { data: members } = await admin.from("profiles").select("id").eq("status", "approved").or("can_signal.eq.true,is_admin.eq.true");
  const ids = (members || []).map((m) => m.id as string);
  if (ids.length) await admin.from("notifications").insert(ids.map((u) => ({ user_id: u, kind: "signal", title, body, link: "#/signals" })));
  const sent = await sendPush(admin, ids, { title, body, url: "#/signals", tag: "signals" });
  await admin.from("signals").update({ notified_at: new Date().toISOString() }).in("id", fresh.map((f) => f.id));
  console.log("summary", fresh.length, "push", sent);
  return fresh.length;
}

Deno.serve(async (req) => {
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    // 1) 예약 작업에서 온 요청인지 확인
    const { data: sec } = await admin.from("app_secret").select("val").eq("id", "cron").maybeSingle();
    if (!sec?.val || req.headers.get("x-cron-key") !== sec.val) return json({ error: "forbidden" }, 403);

    // 2) 한국시간
    const kst = new Date(Date.now() + 9 * 3600_000);
    const day = kst.getUTCDay(), hm = kst.getUTCHours() * 60 + kst.getUTCMinutes();
    const force = new URL(req.url).searchParams.get("force") === "1";

    // 0) GitHub 작업을 제시간에 불러주기 (GitHub 자체 예약은 몇 시간씩 늦어서). 비밀 값 GH_DISPATCH_TOKEN 필요. 휴장일은 GitHub 쪽에서 알아서 건너뜀
    const gh = Deno.env.get("GH_DISPATCH_TOKEN");
    // 점검용: ?check=gh → GitHub 열쇠가 통하는지 (작업은 실행하지 않음)
    if (new URL(req.url).searchParams.get("check") === "gh") {
      if (!gh) return json({ gh: "열쇠 없음" });
      const g = await fetch("https://api.github.com/repos/Kingtaewook/k-market/actions/workflows", {
        headers: { authorization: `Bearer ${gh}`, accept: "application/vnd.github+json", "user-agent": "k-market" },
      });
      return json({ gh: g.status, ok: g.ok });
    }
    // 점검용: ?check=push → 푸시 열쇠 준비(처음 한 번 만듦) + 관리자 기기로 시험 알림
    if (new URL(req.url).searchParams.get("check") === "push") {
      await vapidKeys(admin);
      const { data: ad } = await admin.from("profiles").select("id").eq("is_admin", true);
      const sent = await sendPush(admin, (ad || []).map((a) => a.id as string), { title: "K-Market 시험 알림", body: "휴대폰 알림이 잘 와요 👍", url: "#/alerts" });
      return json({ push: "ready", sent });
    }
    if (gh && day >= 1 && day <= 5) {
      const jobs: [string, Record<string, string>][] = [];
      if (hm === 538) jobs.push(["big-trades.yml", { until: "12:19" }]);   // 08:58 큰 체결 (오전)
      if (hm === 739) jobs.push(["big-trades.yml", { until: "15:35" }]);   // 12:19 큰 체결 (오후)
      if (hm === 400) jobs.push(["warnings.yml", { force: "no" }]);       // 06:40 시장 경고 종목 (40분 넘게 걸려 따로)
      if (hm === 500) jobs.push(["update-data.yml", { mode: "news" }]);    // 08:20 장 전 뉴스
      if (hm === 560 || hm === 662) jobs.push(["update-data.yml", { mode: "brief" }]);   // 09:20 장 초반 · 11:02 오전 브리핑
      else if (hm >= 545 && hm <= 935 && (hm - 545) % 15 === 0) jobs.push(["update-data.yml", { mode: "live" }]);  // 09:05~15:35 15분마다
      if (hm === 947) jobs.push(["update-data.yml", { mode: "close" }]);   // 15:47 장 마감 전체
      if (hm === 1212) jobs.push(["update-data.yml", { mode: "nxt" }]);    // 20:12 NXT 마감
      if (hm === 965) jobs.push(["screen.yml", { save: "yes" }]);          // 16:05 내일 눌림목 알림 후보 저장
      for (const [wf, inputs] of jobs) {
        try {
          const g = await fetch(`https://api.github.com/repos/Kingtaewook/k-market/actions/workflows/${wf}/dispatches`, {
            method: "POST",
            headers: { authorization: `Bearer ${gh}`, accept: "application/vnd.github+json", "user-agent": "k-market", "content-type": "application/json" },
            body: JSON.stringify({ ref: "main", inputs }),
          });
          console.log("dispatch", wf, JSON.stringify(inputs), g.status);
        } catch (e) { console.log("dispatch 실패", wf, String(e)); }
      }
    }

    // 일할 시간인지 (평일 08:00~20:05)
    if (!force && (day === 0 || day === 6 || hm < 480 || hm > 1205)) return json({ skipped: "장 시간 아님" });
    const nxt = hm < 540 || hm > 940;
    const market = nxt ? "NX" : "J";
    const date = kst.toISOString().slice(0, 10);
    const hhmm = kst.toISOString().slice(11, 16);
    try { await flushSummary(admin, date); } catch (e) { console.log("summary 실패", String(e)); }  // 지난 분에 생긴 신호 요약 알림

    const nowIso = new Date().toISOString();
    const stamp = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 16) + "+09:00";
    const token = await kisToken(admin);

    // 3) [매분] 코스피·코스닥 지수 + 원·달러 환율 → live_cache id=2 (작은 묶음, 화면이 1분마다 읽음)
    const { data: tickRow } = await admin.from("live_cache").select("data").eq("id", 2).maybeSingle();
    const tick = (tickRow?.data || {}) as Record<string, any>;
    const idx: Record<string, { close: number | null; chg: number }> = { ...(tick.idx || {}) };
    for (const [name, iscd] of [["kospi", "0001"], ["kosdaq", "1001"]]) {
      try {
        const j = await kisGet(token, "/uapi/domestic-stock/v1/quotations/inquire-index-price", "FHPUP02100000", { FID_COND_MRKT_DIV_CODE: "U", FID_INPUT_ISCD: iscd });
        const o = j.output || {};
        const close = num(o.bstp_nmix_prpr);
        if (close) idx[name] = { close, chg: (num(o.bstp_nmix_prdy_ctrt) ?? 0) / 100 };
      } catch (e) { console.log("index", name, String(e)); }
    }
    const fx = (await usdkrw()) || tick.fx || null;
    // 오늘 지수 흐름: 09:00~15:35 정규장, 1분 간격 (미니 차트용)
    const series = tick.series?.date === date ? tick.series : { date, kospi: [], kosdaq: [] };
    if (hm >= 540 && hm <= 935) {
      for (const n of ["kospi", "kosdaq"]) {
        const sr = series[n] as [string, number][];
        if (idx[n]?.close && (!sr.length || sr[sr.length - 1][0] !== hhmm)) sr.push([hhmm, idx[n].close!]);
      }
    }
    await admin.from("live_cache").upsert({ id: 2, data: { updated_at: stamp, date, idx, fx, series }, updated_at: nowIso });

    // 3-1) [매분, 정규장 09:00~15:30] 눌림목 후보 확인 → 진입하면 알림
    if (hm >= 540 && hm <= 930 && day >= 1 && day <= 5) {
      try { const r = await signalStep(admin, token, hm, date); if (r.signal) console.log("signal hits", r.signal); }
      catch (e) { console.log("signal 실패", String(e)); }
    }

    // 4) [5분마다] 전 종목 시세 → live_cache id=1
    const { data: prevRow } = await admin.from("live_cache").select("data").eq("id", 1).maybeSingle();
    const prev = (prevRow?.data || {}) as Record<string, any>;
    const full = force || hm % 5 === 0 || prev.date !== date;
    if (!full) return json({ ok: true, tick: true, fx: fx?.rate ?? null });
    const list: unknown[][] = await (await fetch(STOCKS_URL, { cache: "no-store" })).json();
    const codes = list.map((r) => String(r[1])).filter((c) => /^\d{6}$/.test(c));
    // 넥스트레이드는 일부 종목만 거래 → 안 오는 종목은 같은 날 직전 값 유지
    const rows: Record<string, (number | null)[]> = prev.date === date && nxt ? { ...(prev.rows || {}) } : {};
    const chunks: string[][] = [];
    for (let i = 0; i < codes.length; i += 30) chunks.push(codes.slice(i, i + 30));
    let got = 0;
    const failed: number[] = [];
    const fetchChunk = async (k: number) => {
      const p: Record<string, string> = {};
      chunks[k].forEach((c, n) => { p[`FID_COND_MRKT_DIV_CODE_${n + 1}`] = market; p[`FID_INPUT_ISCD_${n + 1}`] = c; });
      const j = await kisGet(token, "/uapi/domestic-stock/v1/quotations/intstock-multprice", "FHKST11300006", p);
      for (const o of j.output || []) {
        const px = num(o.inter2_prpr);
        if (o.inter_shrn_iscd && px) { rows[o.inter_shrn_iscd] = [px, (num(o.prdy_ctrt) ?? 0) / 100, num(o.acml_tr_pbmn)]; got++; }
      }
    };
    // 30종목씩, 2줄로 나눠 동시에 (초당 20건 한도 아래)
    const worker = async (start: number) => {
      for (let k = start; k < chunks.length; k += 2) {
        try { await fetchChunk(k); } catch { failed.push(k); }
        await sleep(120);
      }
    };
    await Promise.all([worker(0), worker(1)]);
    // 한도에 걸린 묶음은 끝나고 천천히 한 번 더
    let fails = 0;
    for (const k of failed) {
      await sleep(400);
      try { await fetchChunk(k); } catch (e) { fails++; console.log("chunk", k, String(e)); }
    }
    if (got < 300 && !nxt) return json({ error: `받은 종목이 너무 적음(${got})`, fails }, 502);
    // 5분봉 다이아몬드 (정규장 · 평일)
    if (!nxt && day >= 1 && day <= 5) {
      try { const d = await diamondStep(admin, rows, hm, date); if (d.diamond) console.log("diamond hits", d.diamond); }
      catch (e) { console.log("diamond 실패", String(e)); }
    }
    const data = {
      updated_at: stamp, date, session: nxt ? "nxt" : "regular", source: "한국투자증권" + (nxt ? " · NXT" : "") + " · 5분",
      kospi: idx.kospi || prev.kospi || null, idx, fx,
      fields: ["close", "chg", "amount"], rows,
    };
    const { error } = await admin.from("live_cache").upsert({ id: 1, data, updated_at: nowIso });
    if (error) throw error;
    return json({ ok: true, market, got, fails, total: codes.length, fx: fx?.rate ?? null });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
