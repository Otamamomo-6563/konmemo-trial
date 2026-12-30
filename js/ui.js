export const byId = id => document.getElementById(id);

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export const dateLabel = time => new Date(time).toLocaleDateString("ja-JP", {
  year: "numeric", month: "long", day: "numeric",
});

export function problem(error) {
  const box = byId("problem");
  box.textContent = error ? error.message || String(error) : "";
  box.hidden = !error;
}

// 削除の前に必ず通す。最初の選択と Esc は「やめる」。
export function confirmDelete({ title, text, ok, preview }) {
  const dialog = byId("confirm"), picture = byId("confirm-image"), player = byId("confirm-audio");
  const yes = byId("confirm-yes"), no = byId("confirm-no");
  byId("confirm-title").textContent = title;
  byId("confirm-text").textContent = text;
  yes.textContent = ok;
  picture.hidden = preview?.tagName !== "IMG";
  player.hidden = preview?.tagName !== "AUDIO";
  if (!picture.hidden) picture.src = preview.src;
  if (!player.hidden) {
    preview.pause();
    player.src = preview.src;
  }
  return new Promise(resolve => {
    // ボタン操作はその場で確定する。close の通知が遅れても処理を止めず、次の確認に持ち越さない。
    let finished = false;
    function finish(agreed) {
      if (finished) return;
      finished = true;
      if (dialog.open) dialog.close();
      picture.removeAttribute("src");
      // 編集画面のURLを借りる。確定前に解放すると中止後に再生できなくなる。
      if (!player.hidden) {
        player.pause();
        player.removeAttribute("src");
        player.load();
      }
      resolve(agreed);
    }
    yes.onclick = () => finish(true);
    no.onclick = () => finish(false);
    dialog.onclose = () => { if (!dialog.open) finish(false); };
    dialog.showModal();
    no.focus();
  });
}

export function view(id) {
  for (const section of ["gallery", "settings", "editor"]) {
    byId(section).hidden = id !== section;
  }
  window.scrollTo(0, 0);
}

// 画面を作り直す時点まで、再生中の音声や読み込み中の画像のURLを保つ。
export function attachURL(node, blob) {
  node.src = URL.createObjectURL(blob);
}

export function clearMedia(parent) {
  for (const node of parent.querySelectorAll("img, audio")) {
    node.onerror = null;
    if (node.tagName === "AUDIO") node.pause();
    URL.revokeObjectURL(node.src);
  }
  parent.replaceChildren();
}
