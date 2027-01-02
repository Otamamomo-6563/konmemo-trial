import { buildBackup, importBackup } from "./backup.js?v=0.2.15";
import { thumbnail } from "./media.js?v=0.2.15";
import { isImageKind, isMediaKind, mediaLabel, toTrash, withoutMedia } from "./notes.js?v=0.2.15";
import { watchRestore } from "./restore.js?v=0.2.15";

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
function write(db, { memos, attachments = [], thumbnails = [], tags = [], removals = [], before }, mode, expected, watch) {
  const stores = ["memos", "settings"];
  const kept = mode === "edit" && memos.some(memo => memo.blocks.some(block => block.att));
  if (attachments.length || removals.length || kept) stores.push("attachments");
  if (thumbnails.length || removals.some(block => isImageKind(block.type))) stores.push("thumbnails");
  if (tags.length) stores.push("tags");
  return transaction(db, stores, "readwrite", (store, track) => {
    function writeRows() {
      for (const row of memos) track(store("memos")[mode === "edit" ? "put" : "add"](row));
      for (const row of tags) track(store("tags").add(row));
      for (const row of attachments) track(store("attachments")[mode === "restore" ? "put" : "add"](row));
      for (const row of thumbnails) track(store("thumbnails").put(row));
      for (const { att: id, type } of removals) {
        // 復元などで同じIDが別の添付に使われていたら、変更全体を取り消す。
        const item = store("attachments").get(id);
        track(item, () => {
          if (!isMediaKind(type) || item.result?.kind !== type || item.result.memoId !== memos[0].id ||
              memos[0].blocks.some(block => block.att === id)) {
            throw new Error(mediaLabel(type) + "の状態が変わりました。メモを開き直してください。");
          }
          track(store("attachments").delete(id));
          if (isImageKind(type)) track(store("thumbnails").delete(id));
          track(store("settings").put(true, "removed:" + id));
        });
      }
      if (mode === "edit") memos.forEach(dropRemoved);
    }
    // 別の画面に残った古い内容が、削除済みの添付を指したまま保存されると書き出せなくなる。
    // 削除の印があり、実体もない参照だけを外す。欠けただけの添付は復旧できるよう残す。
    function dropRemoved(memo) {
      const added = new Set(attachments.map(row => row.id));
      let blocks = memo.blocks;
      for (const { att } of memo.blocks) {
        if (!att || added.has(att) || removals.some(block => block.att === att)) continue;
        const mark = store("settings").get("removed:" + att);
        track(mark, () => {
          if (!mark.result) return;
          const current = store("attachments").get(att);
          track(current, () => {
            if (current.result?.memoId === memo.id) return;
            blocks = blocks.filter(block => block.att !== att);
            track(store("memos").put({ ...memo, blocks }));
          });
        });
      }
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
    // 確認中に別の画面で変わった本文や添付を、削除前の古い内容で上書きしない。
    if (mode === "edit") {
      const saved = store("memos").get(memos[0].id);
      track(saved, () => {
        // 完全に捨てたメモを、別画面に残った自動保存や「戻す」で作り直さない。
        if (!saved.result || (before && JSON.stringify(saved.result) !== JSON.stringify(before))) {
          throw new Error("メモが変更されました。ギャラリーから開き直してください。");
        }
        writeRows();
      });
    } else if (mode !== "restore") writeRows();
  }, watch);
}

export function saveMemo(db, memo, additions = [], create = false, removals = []) {
  return write(db, {
    memos: [memo],
    attachments: additions.map(item => item.attachment),
    thumbnails: additions.flatMap(item => item.preview ? [item.preview] : []),
    // IDだけを受け取る従来の呼び出しは写真に限る。手書き・音声には確認済みのブロックが必要。
    removals: removals.map(att => ({ type: "photo", att })),
  }, create ? "create" : "edit");
}

// 一覧を開いた後に別画面で本文や添付が変更されていたら、古いカードを保存しない。
export function savePinned(db, memo, showStage) {
  const next = { ...memo, pinned: !memo.pinned, updatedAt: Date.now() };
  return watchRestore(showStage, async watch => {
    watch.progress("お気に入りを保存中");
    await write(db, { memos: [next], before: memo }, "edit", undefined, watch);
    return next;
  });
}

// 確認した変更だけを1回のトランザクションで保存し、確定した内容を返す。
export async function saveDeletion(db, memo, block) {
  if (block !== undefined && (!isMediaKind(block?.type) || !block.att || !memo.blocks.includes(block))) {
    throw new Error("添付が見つかりません。メモを開き直してください。");
  }
  const next = block ? withoutMedia(memo, block.att, block) : toTrash(memo);
  const removals = block && !next.blocks.some(other => other.att === block.att) ? [block] : [];
  await write(db, { memos: [next], removals, before: memo }, "edit");
  return next;
}

// 確認した時点のメモだけを対象にする。後からゴミ箱に入ったメモは残す。
export function purgeTrash(db, targets) {
  return transaction(db, ["memos", "attachments", "thumbnails", "settings"], "readwrite", (store, track) => {
    const changed = new Error("ゴミ箱の内容が変わりました。もう一度確認してください。");
    const conflict = new Error("添付の保存先を確認できなかったため、削除を中止しました。");
    const ids = new Set(targets.map(memo => memo.id));
    if (!ids.size || ids.size !== targets.length) throw changed;
    const rows = store("memos").getAll();
    track(rows, () => {
      const remaining = new Map(rows.result.map(memo => [memo.id, memo]));
      const media = new Map();
      function checkMedia(id, memoId, kind) {
        const owner = media.get(id);
        if (owner && (owner.memoId !== memoId || owner.kind !== kind)) throw conflict;
        if (ids.has(memoId)) media.set(id, { memoId, kind });
      }
      for (const memo of targets) {
        const current = remaining.get(memo.id);
        if (current?.deletedAt == null || JSON.stringify(current) !== JSON.stringify(memo)) throw changed;
        remaining.delete(memo.id);
        for (const { att, type } of current.blocks) {
          if (att) checkMedia(att, memo.id, type);
        }
      }

      // 本文から参照が外れた添付も所有者で拾う。全画像・音声をまとめてメモリに載せない。
      const scan = store("attachments").openCursor();
      track(scan, () => {
        const cursor = scan.result;
        if (cursor) {
          const { id, memoId, kind } = cursor.value;
          checkMedia(id, memoId, kind);
          cursor.continue();
          return;
        }
        for (const memo of remaining.values()) {
          if (memo.blocks.some(block => media.has(block.att))) throw conflict;
        }
        // メモ・実体・縮小画像と復元用の変更番号は、すべて一緒に確定する。
        for (const id of media.keys()) {
          store("attachments").delete(id);
          store("thumbnails").delete(id);
        }
        for (const id of ids) store("memos").delete(id);
        const revision = store("settings").get("revision");
        track(revision, () => store("settings").put((revision.result ?? 0) + 1, "revision"));
      });
    });
  });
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
