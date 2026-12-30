import { read, saveMemo } from "./db.js";
import { prepareMedia } from "./media.js";
import { bodyOf, linksIn, withMedia, withText } from "./notes.js";
import { record } from "./audio.js";
import { openDrawing } from "./drawing.js";
import { byId, dateLabel, element, attachURL, clearMedia, problem, view } from "./ui.js";
import { watchSlow, slowMessage } from "./wait.js";

export function createEditor(db, back) {
  const field = byId("body");
  const status = byId("saved");
  const warning = byId("save-problem");
  const retry = byId("retry");
  const media = byId("media");
  const buttons = ["editor-back", "photo", "record", "draw"].map(byId);
  let memo, timer, saving, composing = false, dirty = false;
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

  // 保存中にも入力できる。保存に失敗した添付は次の試行までメモリに残す。
  async function drain() {
    while (dirty) {
      const current = memo;
      const batch = additions.slice();
      if (!composing) status.textContent = "保存中…";
      try {
        // 閉じると未保存の文字が消える恐れがあるので、保存中は別の案内にする。
        await watchSlow(saveMemo(db, current, batch), late => {
          warning.textContent = slowMessage("自動保存", "、画面を閉じる前に本文を控えてください。");
          warning.hidden = !late;
        });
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
    if (!memo) return Promise.resolve(true);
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

  function appendMedia(item) {
    if (!item?.blob?.size || item.memoId !== memo.id) {
      media.append(element("p", "添付を開けません。バックアップからの読み込みを試してください。"));
      return;
    }
    const audio = item.kind === "audio";
    const node = element(audio ? "audio" : "img");
    if (audio) {
      node.controls = true;
      node.preload = "metadata";
    } else {
      node.alt = item.kind === "drawing" ? "手書き" : "写真";
    }
    node.onerror = () => problem(new Error("添付を表示・再生できません。添付ID " + item.id));
    attachURL(node, item.blob);
    media.append(node);
  }

  async function add(kind, source, meta) {
    const item = await prepareMedia(memo.id, kind, source, meta);
    memo = withMedia(memo, item);
    additions.push(item);
    dirty = true;
    appendMedia(item.attachment);
    await flush();
  }

  async function busy(work) {
    for (const button of buttons) button.disabled = true;
    problem(null);
    try {
      await work();
    } catch (error) {
      problem(error);
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  }

  byId("editor-back").onclick = () => busy(async () => {
    field.readOnly = true;
    try {
      if (!await flush()) return;
      await back();
      clearMedia(media);
      memo = null;
      field.value = "";
    } finally {
      field.readOnly = false;
    }
  });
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
    const items = await Promise.all(data.blocks.filter(b => b.att).map(b => read(db, "attachments", b.att)));
    memo = data;
    composing = dirty = false;
    field.value = bodyOf(memo);
    byId("created").textContent = dateLabel(memo.createdAt);
    status.textContent = "保存済み";
    warning.hidden = retry.hidden = true;
    showLinks();
    for (const item of items) appendMedia(item);
    view("editor");
    if (!memo.blocks.length) field.focus();
  };
}
