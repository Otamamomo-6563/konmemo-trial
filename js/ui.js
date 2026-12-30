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
    if (node.tagName === "AUDIO") node.pause();
    URL.revokeObjectURL(node.src);
  }
  parent.replaceChildren();
}
