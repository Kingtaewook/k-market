// 앱 껍데기는 캐시, 데이터는 항상 네트워크 우선 (오프라인이면 마지막 데이터)
const CACHE = "kmarket-v62";
const SHELL = ["./", "index.html", "assets/style.css?v=62", "assets/app.js?v=62", "assets/config.js?v=62", "assets/conditions.js?v=62", "assets/formula-review.js?v=62", "assets/formula-review.css?v=62", "assets/formula-lab.js?v=62", "assets/formula-lab.css?v=62", "manifest.webmanifest?v=62", "assets/icon-192.png?v=62", "assets/icon-512.png?v=62", "assets/icon-maskable-512.png?v=62", "assets/apple-touch-icon.png?v=62", "assets/splash-art-v53.webp?v=62", "assets/splash-art-v53.jpg?v=62"];
self.addEventListener("install", (e) => {
  // 설치할 때는 HTTP 캐시를 건너뛰고(reload) 새 껍데기를 담는다 — 배포 직후 옛 파일이 새 캐시에 들어가는 일 방지
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  // 새 버전이 바로 활성화되고, 구버전 캐시(kmarket-v43 등)는 지운다
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  // 껍데기(HTML·CSS·JS)는 HTTP 캐시(max-age 10분)를 건너뛰고 서버에 새로 물어본다 — 배포 직후에도 바로 새 버전이 보이도록
  const shell = e.request.mode === "navigate" || /\.(?:html|css|js|webmanifest)$/.test(u.pathname) || u.pathname.endsWith("/");
  const req = shell ? new Request(e.request, { cache: "no-cache" }) : e.request;
  e.respondWith(fetch(req).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});

// 휴대폰 푸시 (눌림목 알림 등): 서버가 보낸 내용을 알림으로 띄우고, 누르면 해당 화면 열기
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: "K-Market", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "K-Market", {
    body: d.body || "", icon: "assets/icon-192.png?v=62", badge: "assets/icon-192.png?v=62", tag: d.tag || d.title, data: { url: d.url || "#/alerts" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL("./" + (e.notification.data?.url || "#/alerts"), self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if (w.url.startsWith(self.registration.scope)) { w.navigate(url); return w.focus(); }
    return clients.openWindow(url);
  }));
});
