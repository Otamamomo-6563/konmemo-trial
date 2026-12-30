// 旧版が保存していないパスを入口にする。アプリのDBは開かない。
const openApp = document.getElementById("open");
const status = document.getElementById("update-status");
const version = new URL(openApp.href).searchParams.get("v");
const workers = navigator.serviceWorker;

async function checkVersion() {
  if (!workers) {
    status.textContent = "この環境ではオフライン版を確認できません。通信したまま開いてください。";
    openApp.hidden = false;
    return;
  }
  const ask = () => workers.controller?.postMessage("get-version");
  let finished = false;
  function finish(ok) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    workers.removeEventListener("controllerchange", ask);
    workers.removeEventListener("message", answer);
    status.textContent = ok ? "v" + version + " の準備ができました" : "更新を確認できませんでした。通信を確認してお試しください。";
    openApp.hidden = !ok;
    document.getElementById("retry-update").hidden = ok;
  }
  function answer(event) {
    if (event.source === workers.controller && event.data?.type === "version" && event.data.version === version) {
      finish(true);
    }
  }
  const timer = setTimeout(() => finish(false), 30000);
  workers.addEventListener("controllerchange", ask);
  workers.addEventListener("message", answer);
  try {
    const registration = await workers.register("./sw.js", { updateViaCache: "none" });
    if (!registration.installing) await registration.update();
    if (!finished) ask();
  } catch {
    finish(false);
  }
}

checkVersion();
