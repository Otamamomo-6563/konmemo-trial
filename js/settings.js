import { read, exportDatabase, restoreDatabase, markExported } from "./db.js?v=0.2.12";
import { byId, dateLabel, problem, view } from "./ui.js?v=0.2.12";
import { watchSlow, slowMessage } from "./wait.js?v=0.2.12";

function bytes(value) {
  if (!Number.isFinite(value)) return "不明";
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(1, value)) / 10));
  return (value / (1024 ** unit)).toLocaleString("ja-JP", { maximumFractionDigits: 1 }) +
    " " + ["B", "KB", "MB", "GB", "TB"][unit];
}

function download(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function createSettings(db, back) {
  const storage = navigator.storage;
  const build = byId("build"), save = byId("save-file"), load = byId("import");
  const output = byId("export-status"), input = byId("import-status");
  const request = byId("persist"), protection = byId("protection");
  const close = byId("settings-back");
  let file, downloadOnly, usageId = 0, timedOut = false;

  async function usage() {
    const id = ++usageId;
    let message;
    try {
      const { usage, quota } = await storage.estimate();
      message = "使用量の目安　" + bytes(usage) + " / " + bytes(quota);
    } catch {
      message = "この環境では使用量を確認できません";
    }
    if (id === usageId) byId("usage").textContent = message;
  }

  function showProtection(granted) {
    request.disabled = granted || !storage?.persist;
    protection.textContent = granted ? "保護されています" :
      !storage?.persist ? "この環境では保護を要請できません" : "保護されていません";
  }

  async function busy(work) {
    problem(null);
    for (const b of [build, save, load, close]) b.disabled = true;
    try {
      await work();
    } catch (error) {
      problem(error);
    } finally {
      build.disabled = load.disabled = close.disabled = false;
      save.disabled = !file;
    }
  }

  function reset() {
    file = null;
    downloadOnly = false;
    save.disabled = true;
    output.textContent = "";
    save.textContent = "保存する";
  }

  build.onclick = () => busy(async () => {
    reset();
    output.textContent = "作成中…";
    try {
      const zip = await watchSlow(exportDatabase(db), late => {
        output.textContent = late ? slowMessage("ZIPの作成") : "作成中…";
      });
      const name = "konmemo-" + new Date().toISOString().replace(/[:.]/g, "-") + ".zip";
      file = new File([zip], name, { type: "application/zip" });
    } finally {
      output.textContent = file ? bytes(file.size) + " のZIPができました" : "作成を中止しました";
    }
  });

  // 共有の呼び出しまで非同期処理を挟まず、保存先を選ぶ操作を別のタップにする。
  save.onclick = () => busy(async () => {
    const payload = { files: [file] };
    let canShare = false;
    try {
      canShare = !downloadOnly && !!navigator.share && !!navigator.canShare?.(payload);
    } catch { /* ファイル共有に対応しない場合はダウンロードする */ }
    if (canShare) {
      try {
        await navigator.share(payload);
      } catch (error) {
        if (error.name === "AbortError") {
          output.textContent = "保存をキャンセルしました";
        } else {
          downloadOnly = true;
          save.textContent = "ダウンロード";
          output.textContent = "共有できませんでした。ダウンロードをお試しください";
        }
        return;
      }
    } else {
      download(file);
    }
    const now = Date.now();
    output.textContent = "書き出しを実行しました。保存先でファイルを確認してください";
    await markExported(db, now);
    byId("last-export").textContent = dateLabel(now);
  });

  load.onclick = () => byId("zip-input").click();
  byId("zip-input").onchange = event => {
    const zip = event.target.files[0];
    event.target.value = "";
    if (!zip || load.disabled) return;
    return busy(async () => {
      usageId++;
      try {
        const { added, skipped, repaired } = await restoreDatabase(db, zip, stage => {
          input.textContent = stage;
        });
        timedOut = false;
        reset();
        input.textContent = "追加 " + added + "件・飛ばした " + skipped + "件・直した " + repaired + "件";
        // 保存は確定済み。使用量の問い合わせで「戻る」「読み込む」を待たせない。
        usage();
      } catch (error) {
        if (error.name === "TimeoutError") timedOut = true;
        input.textContent = error.message;
      }
    });
  };

  request.onclick = async () => {
    request.disabled = true;
    try {
      showProtection(await storage.persist());
    } catch {
      request.disabled = false;
      protection.textContent = "保護の要請ができませんでした";
    }
  };
  close.onclick = () => busy(async () => { reset(); await back(timedOut); });

  return async function open() {
    timedOut = false;
    const timestamp = await watchSlow(read(db, "settings", "lastExportedAt"), late => {
      problem(late ? new Error(slowMessage("設定を開く")) : null);
    });
    byId("last-export").textContent = timestamp == null ? "未実行" : dateLabel(timestamp);
    input.textContent = "";
    view("settings");
    usage();
    showProtection(false);
    try {
      if (storage?.persisted) showProtection(await storage.persisted());
    } catch {
      protection.textContent = "保護の状態を確認できません";
    }
  };
}
