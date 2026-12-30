import { openDatabase, read, saveMemo } from "./db.js?v=0.2.10";
import { bodyOf, durationLabel, fromTrash, groupByYear, linksIn, newMemo, titleOf } from "./notes.js?v=0.2.10";
import { addSamples } from "./samples.js?v=0.2.10";
import { createEditor } from "./editor.js?v=0.2.10";
import { createSettings } from "./settings.js?v=0.2.10";
import { byId, dateLabel, element, problem, view, attachURL, clearMedia } from "./ui.js?v=0.2.10";
import { watchSlow, slowMessage } from "./wait.js?v=0.2.10";
import { setupLook } from "./look.js?v=0.2.10";

// 起動中の読み取りが返らない時は、画面の上に段階を出す。返れば消す。
const waiting = (work, stage) => watchSlow(work, late => problem(late ? new Error(slowMessage(stage)) : null));

function card(db, memo, open) {
  const text = bodyOf(memo);
  const button = element("button", undefined, "card");
  const preview = element("span", undefined, "preview");
  const picture = memo.blocks.find(b => b.type === "photo" || b.type === "drawing");
  const audio = memo.blocks.find(b => b.type === "audio");
  const link = linksIn(text)[0];
  const excerpt = (link ? text.replace(link, "") : text).trim();
  if (excerpt || (!link && !picture && !audio)) {
    preview.append(element("span", excerpt.slice(0, 400) || "内容なし", "excerpt"));
  }
  if (link) preview.append(element("span", "↗ " + link, "badge"));
  if (audio) {
    const label = element("span", "▶ 録音", "badge");
    preview.append(label);
    read(db, "attachments", audio.att).then(item => {
      label.textContent = "▶ " + durationLabel(item?.meta?.duration);
    }).catch(problem);
  }
  if (picture) {
    const image = element("img");
    image.alt = picture.type === "photo" ? "写真" : "手書き";
    preview.append(image);
    read(db, "thumbnails", picture.att).then(item => {
      if (image.isConnected && item?.blob) attachURL(image, item.blob);
    }).catch(problem);
  }
  button.append(preview, element("span", titleOf(text), "card-title"),
    element("span", dateLabel(memo.createdAt), "date"));
  button.onclick = () => open(memo.id);
  return button;
}

async function start() {
  const db = await waiting(openDatabase(), "起動（端末のデータを開く）");
  const years = byId("years");
  const samples = byId("samples");
  const status = byId("gallery-status");
  const buttons = [samples, byId("create"), byId("settings-open")];
  let position = 0, working = false;
  const edit = createEditor(db, gallery);
  if (!byId("memo-delete").onclick) {
    throw new Error("画面と編集機能の版がそろっていません。新しい版を確認してください。");
  }
  byId("startup-recovery").hidden = true;
  const settings = createSettings(db, timedOut => {
    if (!timedOut) return gallery();
    // DBが応答しないままでも「戻る」で抜けられるよう、一覧を再取得しない。
    view("gallery");
    status.textContent = "設定を開く前の一覧です。最新の件数は開き直して確認してください。";
  });

  function showTrash(memos) {
    const trashed = memos.filter(memo => memo.deletedAt != null).sort((a, b) => b.deletedAt - a.deletedAt);
    byId("trash").hidden = !trashed.length;
    byId("trash-count").textContent = trashed.length + "件";
    byId("trash-list").replaceChildren(...trashed.map(memo => {
      const row = element("li");
      const restore = element("button", "戻す", "soft");
      restore.onclick = () => run(async () => {
        await saveMemo(db, fromTrash(await read(db, "memos", memo.id)));
        await gallery();
        status.textContent = "メモを戻しました";
      });
      row.append(element("span", titleOf(bodyOf(memo))), element("span", dateLabel(memo.createdAt), "date"), restore);
      return row;
    }));
  }

  async function gallery() {
    const memos = await read(db, "memos");
    const groups = groupByYear(memos);
    clearMedia(years);
    let count = 0;
    for (const [year, items] of groups) {
      const section = element("section", undefined, "year");
      const grid = element("div", undefined, "grid");
      for (const memo of items) {
        grid.append(card(db, memo, id => run(async () => {
          const current = await read(db, "memos", id);
          await edit(current);
        })));
      }
      count += items.length;
      section.append(element("h2", year + "年"), grid);
      years.append(section);
    }
    showTrash(memos);
    byId("count").textContent = count + "件";
    byId("empty").hidden = count !== 0;
    byId(count ? "sample-place" : "empty").append(samples);
    view("gallery");
    window.scrollTo(0, position);
  }

  async function run(work) {
    if (working) return;
    working = true;
    position = window.scrollY;
    status.textContent = "";
    problem(null);
    for (const button of buttons) button.disabled = true;
    try {
      await work();
    } catch (error) {
      problem(error);
    } finally {
      working = false;
      for (const button of buttons) button.disabled = false;
    }
  }

  samples.onclick = () => run(async () => {
    const added = await addSamples(db);
    position = 0;
    await gallery();
    status.textContent = added ? "見本を" + added + "件追加しました" : "見本はすべて作成済みです";
  });
  byId("create").onclick = () => run(async () => {
    const memo = newMemo();
    await saveMemo(db, memo, [], true);
    await edit(memo);
  });
  byId("settings-open").onclick = () => run(settings);
  await run(() => waiting(gallery(), "起動（一覧の読み込み）"));
}

async function offline() {
  const label = byId("offline");
  try {
    // 新版に交代しても、この画面は旧版のまま。一覧で押した時だけ読み直す(編集中は勝手に変えない)。
    let controlled = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (controlled) byId("update").hidden = false;
      controlled = true;
    });
    byId("update-apply").onclick = () => location.reload();
    const registration = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
    function checkUpdate() {
      if (!registration.installing) registration.update().catch(() => {});
    }
    checkUpdate();
    // ホーム画面のアプリは裏から戻るだけでは読み直さないので、戻った時にも新版を確かめる。
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkUpdate();
    });
    window.addEventListener("pageshow", event => { if (event.persisted) checkUpdate(); });
    function check() {
      if (registration.active) {
        label.textContent = "オフラインで起動できます";
      } else if (!registration.installing && !registration.waiting) {
        label.textContent = "オフラインの準備ができません。接続を確認して開き直してください";
      }
    }
    function watch() {
      registration.installing?.addEventListener("statechange", check);
      check();
    }
    registration.addEventListener("updatefound", watch);
    watch();
    navigator.serviceWorker.ready.then(check);
  } catch {
    label.textContent = "オフラインの準備ができません。接続と起動先を確認してください";
  }
}

// 端末のデータが開けなくても、見た目は変えられるようにする。
// 逆に、見た目の準備に失敗しても、メモの起動は止めない。
try { setupLook(); } catch (error) { console.warn("見た目の設定を使えません", error); }
start().catch(problem);
offline();
