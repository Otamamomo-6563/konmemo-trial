// 新版は既存の画面をすべて閉じた後で有効にする。編集画面の再読み込みは行わない。
const VERSION = "0.2.7";
const scope = self.registration.scope;
const cacheName = "konmemo-" + scope + VERSION;
const paths = [
  "./index.html", "./style.css", "./manifest.webmanifest", "./petals.svg",
  "./icons/apple-touch-icon.png", "./icons/icon-192.png", "./icons/icon-512.png",
  "./js/app.js", "./js/ui.js", "./js/editor.js", "./js/settings.js", "./js/notes.js", "./js/samples.js",
  "./js/db.js", "./js/audio.js", "./js/drawing.js", "./js/media.js",
  "./js/backup.js", "./js/model.js", "./js/zip.js", "./js/restore.js", "./js/wait.js", "./js/look.js",
];
const assets = new Set(paths.map(path => new URL(path, scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...assets].map(url => new Request(url, { cache: "reload" })))
  ));
});

self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  url.search = "";
  url.hash = "";
  const key = url.href === scope ? new URL("./index.html", scope).href : url.href;
  if (assets.has(key)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      (await cache.match(key)) ?? fetch(event.request)
    ));
  }
});
