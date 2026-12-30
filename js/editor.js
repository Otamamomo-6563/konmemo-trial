import { read, saveDeletion, saveMemo } from "./db.js?v=0.2.12";
import { prepareMedia } from "./media.js?v=0.2.12";
import { bodyOf, isImageKind, linksIn, withMedia, withText } from "./notes.js?v=0.2.12";
import { record } from "./audio.js?v=0.2.12";
import { openDrawing } from "./drawing.js?v=0.2.12";
import { byId, dateLabel, element, attachURL, clearMedia, confirmDelete, problem, view } from "./ui.js?v=0.2.12";
import { watchSlow, slowMessage } from "./wait.js?v=0.2.12";

export function createEditor(db, back) {
  const field = byId("body");
  const status = byId("saved");
  const warning = byId("save-problem");
  const retry = byId("retry");
  const media = byId("media");
  const buttons = ["editor-back", "memo-delete", "photo", "record", "draw"].map(byId);
  let memo, timer, saving, composing = false, dirty = false, working = false;
  const additions = [];

  function showLinks() {
    const links = linksIn(field.value).map(url => {
      const a = element("a", url);
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      return a;
    });
    byId("links").replaceChildren(...links);
  }

  function watchSave(work, stage) {
    return watchSlow(work, late => {
      warning.textContent = slowMessage(stage, "、画面を閉じる前に本文を控えてください。");
      warning.hidden = !late;
    });
  }

  // 保存中にも入力できる。保存に失敗した添付は次の試行までメモリに残す。
  async function drain() {
    while (dirty) {
      const current = memo;
      const batch = additions.slice();
      if (!composing) status.textContent = "保存中…";
      try {
        await watchSave(saveMemo(db, current, batch), "自動保存");
      } catch (error) {
        status.textContent = "未保存";
        warning.textContent = "保存できません。画面を閉じずに再試行してください。 " + error.message;
        warning.hidden = retry.hidden = false;
        return false;
      }
      additions.splice(0, batch.length);
      dirty = current !== memo;
    }
    warning.hidden = retry.hidden = true;
    if (!composing) status.textContent = "保存済み";
    return true;
  }

  function flush() {
    clearTimeout(timer);
    if (!memo || !dirty) return Promise.resolve(true);
    if (!saving) saving = drain().finally(() => { saving = null; });
    return saving;
  }

  function changed() {
    if (!memo) return;
    if (field.value !== bodyOf(memo)) {
      memo = withText(memo, field.value);
      dirty = true;
    }
    if (!composing) {
      showLinks();
      if (dirty) status.textContent = "編集中";
    }
    clearTimeout(timer);
    timer = setTimeout(flush, 500);
  }

  field.oncompositionstart = () => { composing = true; };
  field.oncompositionend = () => { composing = false; changed(); };
  field.oninput = changed;
  retry.onclick = flush;
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  window.addEventListener("pagehide", flush);

  function appendMedia(item, block) {
    if (!item?.blob?.size || item.memoId !== memo.id || item.id !== block.att || item.kind !== block.type ||
        (!isImageKind(item.kind) && item.kind !== "audio")) {
      media.append(element("p", "添付を開けません。バックアップからの読み込みを試してください。"));
      return;
    }
    const audio = item.kind === "audio";
    const node = element(audio ? "audio" : "img");
    if (audio) {
      node.controls = true;
      node.preload = "metadata";
    }
    node.onerror = () => problem(new Error("添付を表示・再生できません。添付ID " + item.id));
    attachURL(node, item.blob);
    if (audio) {
      media.append(node);
      return;
    }
    const label = item.kind === "drawing" ? "手書き画像" : "写真";
    node.alt = label;
    const figure = element("figure");
    const remove = element("button", "この" + label + "を削除", "danger-text");
    remove.type = "button";
    remove.disabled = working;
    remove.setAttribute("aria-haspopup", "dialog");
    remove.onclick = () => confirmAndDelete({ block, node, figure, label });
    figure.append(node, remove);
    media.append(figure);
  }

  function confirmAndDelete(image) {
    return busy(async () => {
      const agreed = await confirmDelete(image ? {
        title: "この" + image.label + "を削除する？",
        text: "本文とほかの添付は残ります。この" + image.label + "はゴミ箱から戻せません。",
        ok: image.label + "を削除",
        image: image.node.src,
      } : {
        title: "このメモを削除する？",
        text: "添付も一緒にゴミ箱へ移します。ギャラリーの下の「ゴミ箱」から戻せます。",
        ok: "ゴミ箱へ移す",
      });
      if (!agreed) return;
      field.readOnly = true;
      try {
        if (!await flush()) return;
        // 削除は自動保存の再試行に含めない。保存が確定するまで本文・画像・表示を保つ。
        status.textContent = "保存中…";
        try {
          memo = await watchSave(saveDeletion(db, memo, image?.block), "削除の保存");
        } catch (error) {
          status.textContent = "削除を中止";
          throw new Error((image ? image.label + "を削除できませんでした。" : "メモをゴミ箱へ移せませんでした。") + error.message);
        }
        if (image) {
          image.figure.remove();
          URL.revokeObjectURL(image.node.src);
          status.textContent = "保存済み";
        } else {
          await leave();
          byId("gallery-status").textContent = "メモをゴミ箱へ移しました";
        }
      } finally {
        field.readOnly = false;
      }
    });
  }

  async function add(kind, source, meta) {
    const item = await prepareMedia(memo.id, kind, source, meta);
    memo = withMedia(memo, item);
    additions.push(item);
    dirty = true;
    appendMedia(item.attachment, memo.blocks.at(-1));
    await flush();
  }

  async function busy(work) {
    if (working) return;
    working = true;
    function setDisabled(disabled) {
      for (const button of buttons) button.disabled = disabled;
      for (const button of media.querySelectorAll("figure button")) button.disabled = disabled;
    }
    setDisabled(true);
    problem(null);
    try {
      await work();
    } catch (error) {
      problem(error);
    } finally {
      working = false;
      setDisabled(false);
    }
  }

  async function leave() {
    await back();
    clearMedia(media);
    memo = null;
    field.value = "";
  }

  byId("editor-back").onclick = () => busy(async () => {
    field.readOnly = true;
    try {
      if (!await flush()) return;
      await leave();
    } finally {
      field.readOnly = false;
    }
  });
  byId("memo-delete").onclick = () => confirmAndDelete();
  byId("memo-delete").disabled = false;
  byId("photo").onclick = () => byId("photos-input").click();
  byId("photos-input").onchange = event => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    if (!files.length) return;
    busy(async () => {
      let failures = 0;
      for (const file of files) {
        try {
          await add("photo", file);
        } catch {
          failures++;
        }
      }
      if (failures) throw new Error("写真を " + failures + " 枚読み込めませんでした。形式や容量を確認してください");
    });
  };
  byId("record").onclick = () => busy(async () => {
    const { blob, duration } = await record(byId("recording"));
    await add("audio", blob, { duration });
  });
  byId("draw").onclick = () => busy(async () => {
    const drawing = await openDrawing(byId("drawing"));
    if (drawing) await add("drawing", drawing.blob, { strokes: drawing.strokes });
  });

  return async function open(data) {
    const blocks = data.blocks.filter(b => b.att);
    const items = await Promise.all(blocks.map(b => read(db, "attachments", b.att)));
    memo = data;
    composing = dirty = false;
    field.value = bodyOf(memo);
    byId("created").textContent = dateLabel(memo.createdAt);
    status.textContent = "保存済み";
    warning.hidden = retry.hidden = true;
    showLinks();
    items.forEach((item, i) => appendMedia(item, blocks[i]));
    view("editor");
    if (!memo.blocks.length) field.focus();
  };
}
