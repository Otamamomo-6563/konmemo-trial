import { buildBackup, importBackup } from "./backup.js";
import { thumbnail } from "./media.js";
import { watchRestore } from "./restore.js";

const dataStores = ["memos", "tags", "attachments"];

export function openDatabase(name = "konmemo") {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      for (const store of [...dataStores, "thumbnails"]) {
        request.result.createObjectStore(store, { keyPath: "id" });
      }
      request.result.createObjectStore("settings");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// リクエスト発行時の同期例外でも、先に発行した書き込みまで取り消す。
function transaction(db, stores, mode, work, watch) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    if (watch) watch.saving = mode === "readwrite";
    let failure, result;
    const abort = error => {
      failure = error;
      try {
        tx.abort();
      } catch {
        // 確定処理に入っていると中断できない。取り消し済みとは扱わない。
        reject(error);
      }
    };
    const cancel = () => abort(new Error("読み込みを中断しました"));
    watch?.signal.addEventListener("abort", cancel, { once: true });
    const finish = () => {
      if (!watch) return;
      watch.signal.removeEventListener("abort", cancel);
      watch.saving = false;
    };
    tx.onabort = () => {
      finish();
      reject(failure ?? tx.error ?? new Error("端末のデータ処理が中断されました"));
    };
    tx.oncomplete = () => {
      if (watch && !watch.tick()) return;
      finish();
      try {
        resolve(result?.());
      } catch (error) {
        reject(error);
      }
    };
    // 1件ずつの完了も進捗。期限切れ後は revision の応答からも書き込ませない。
    function track(request, done) {
      if (!watch && !done) return request;
      request.onsuccess = () => {
        if (failure || (watch && !watch.tick())) return;
        try {
          done?.();
        } catch (error) {
          abort(error);
        }
      };
      return request;
    }
    try {
      result = work(name => tx.objectStore(name), track);
    } catch (error) {
      abort(error);
    }
  });
}

export function read(db, name, id) {
  return transaction(db, [name], "readonly", store => {
    const request = id === undefined ? store(name).getAll() : store(name).get(id);
    return () => request.result;
  });
}

export function markExported(db, timestamp) {
  return transaction(db, ["settings"], "readwrite", store => {
    store("settings").put(timestamp, "lastExportedAt");
  });
}

// メモ・タグ・添付を同じ時点で読む。設定、縮小画像はZIPには含めない。
export function snapshot(db, watch) {
  return transaction(db, [...dataStores, "settings"], "readonly", (store, track) => {
    const requests = dataStores.map(name => [name, track(store(name).getAll())]);
    const revision = track(store("settings").get("revision"));
    return () => ({
      ...Object.fromEntries(requests.map(([name, req]) => [name, req.result])),
      revision: revision.result ?? 0,
    });
  }, watch);
}

// 復元の準備中に別画面で保存された場合は、古い判定で書き込まない。
function write(db, { memos, attachments = [], thumbnails = [], tags = [] }, mode, expected, watch) {
  const stores = ["memos", "settings"];
  if (attachments.length) stores.push("attachments");
  if (thumbnails.length) stores.push("thumbnails");
  if (tags.length) stores.push("tags");
  return transaction(db, stores, "readwrite", (store, track) => {
    function writeRows() {
      for (const row of memos) track(store("memos")[mode === "edit" ? "put" : "add"](row));
      for (const row of tags) track(store("tags").add(row));
      for (const row of attachments) track(store("attachments")[mode === "restore" ? "put" : "add"](row));
      for (const row of thumbnails) track(store("thumbnails").put(row));
    }
    const revision = store("settings").get("revision");
    track(revision, () => {
      const current = revision.result ?? 0;
      if (expected !== undefined && current !== expected) {
        throw new Error("準備中に端末のメモが変わりました。もう一度読み込んでください");
      }
      if (mode === "restore") writeRows();
      track(store("settings").put(current + 1, "revision"));
    });
    // 通常の自動保存は従来どおり、その場でリクエストを発行する。
    if (mode !== "restore") writeRows();
  }, watch);
}

export function saveMemo(db, memo, additions = [], create = false) {
  return write(db, {
    memos: [memo],
    attachments: additions.map(item => item.attachment),
    thumbnails: additions.flatMap(item => item.preview ? [item.preview] : []),
  }, create ? "create" : "edit");
}

export async function exportDatabase(db) {
  return buildBackup(await snapshot(db));
}

export function restoreDatabase(db, file, showStage) {
  return watchRestore(showStage, async watch => {
    watch.progress("端末のメモを確認中");
    const existing = await snapshot(db, watch);
    watch.progress("ZIPを確認中");
    return importBackup(file, existing, async plan => {
      const attachments = [], thumbnails = [];
      // File.slice の参照を残さない。画像の復号も書き込み開始前に全件終える。
      for (const item of plan.attachments) {
        const blob = new Blob([await watch.readBytes(item.blob)], { type: item.blob.type });
        attachments.push({ ...item, blob });
      }
      for (const item of attachments) {
        if (item.kind === "audio") continue;
        watch.progress("画像を準備中（" + (thumbnails.length + 1) + "件目）");
        thumbnails.push({ id: item.id, blob: await thumbnail(item.blob, watch) });
        watch.progress();
      }
      watch.progress("保存中");
      await write(db, { ...plan, attachments, thumbnails }, "restore", existing.revision, watch);
    }, watch.readBytes);
  });
}
