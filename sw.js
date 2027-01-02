// 新版は全ファイルを取り込めたらすぐ交代する。開いている画面の再読み込みは、こちらからは行わない。
// 画面を閉じるのを待つと、再読み込みしても旧版が出続ける。
const VERSION = "0.2.15";
// node tests/prepare-release.mjs 版番号 で、参照先と配信する一式の検査値をそろえる。
const CHECKSUM = "474dd1336c1cbe0e82ff439e471dabf73a81b4514cb7ab365293e47d55929c10";
const scope = self.registration.scope;
const cacheName = "konmemo-" + scope + CHECKSUM + "-" + VERSION;
const paths = [
  "./index.html", "./style.css", "./manifest.webmanifest", "./petals.svg",
  "./icons/sakura-180.png", "./icons/sakura-192.png", "./icons/sakura-512.png",
  "./js/app.js", "./js/gallery.js", "./js/ui.js", "./js/editor.js", "./js/settings.js", "./js/notes.js", "./js/samples.js",
  "./js/db.js", "./js/audio.js", "./js/drawing.js", "./js/media.js",
  "./js/backup.js", "./js/model.js", "./js/zip.js", "./js/restore.js", "./js/wait.js", "./js/look.js",
];
const assets = new Map(paths.map(path => {
  const url = new URL(path, scope).href;
  return [url, url + "?v=" + VERSION];
}));
const index = new URL("./index.html", scope).href;

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...assets.values()].map(url => new Request(url, { cache: "reload" })));
    // 取得に成功しても、旧版の編集処理や画像が1点でも混じったら交代しない。
    const parts = await Promise.all([...assets.values()].map(async key => (await cache.match(key)).arrayBuffer()));
    const digest = await crypto.subtle.digest("SHA-256", await new Blob(parts).arrayBuffer());
    const checksum = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (checksum !== CHECKSUM) throw new Error("アプリの版がそろっていません");
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

// 更新専用ページから、実際にこの画面を担当している版だけを確認する。
self.addEventListener("message", event => {
  if (event.data === "get-version") event.source?.postMessage({ type: "version", version: VERSION });
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const requested = url.searchParams.get("v");
  url.search = "";
  url.hash = "";
  const path = url.href === scope ? index : url.href;
  // 別の版を指定した読み込みには、この版のファイルを混ぜない。
  if (path !== index && requested !== null && requested !== VERSION) return;
  const key = assets.get(path);
  if (key) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      (await cache.match(key)) ?? fetch(key, { cache: "reload" })
    ));
  }
});
