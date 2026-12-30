// 見た目の好み(文字の大きさ・画面の色・文字の色)。メモのデータとは別に、この端末へ残す。
const KEY = "konmemo-look";
export const CHOICES = {
  size: ["small", "normal", "large", "xlarge"],
  theme: ["navy", "sakura", "lavender", "mint", "sora"],
  ink: ["navy", "black", "brown", "green", "blue", "purple", "rose"],
};

// 知らない値や壊れた保存内容は、最初の選択肢に戻す。
export function normalizeLook(value) {
  return Object.fromEntries(Object.entries(CHOICES).map(([name, list]) =>
    [name, list.includes(value?.[name]) ? value[name] : name === "size" ? "normal" : list[0]]));
}

export function loadLook(storage) {
  try {
    return normalizeLook(JSON.parse(storage().getItem(KEY)));
  } catch {
    return normalizeLook();
  }
}

export function saveLook(storage, look) {
  try {
    storage().setItem(KEY, JSON.stringify(look));
    return true;
  } catch {
    return false;
  }
}

export function setupLook(doc = document, storage = () => localStorage) {
  let look = loadLook(storage);
  const dialog = doc.getElementById("look");
  const options = [...dialog.querySelectorAll("[data-look]")];

  function apply() {
    Object.assign(doc.documentElement.dataset, look);
    for (const b of options) b.setAttribute("aria-pressed", String(look[b.dataset.look] === b.dataset.value));
    const background = getComputedStyle(doc.documentElement).getPropertyValue("--bg").trim();
    if (background) doc.querySelector('meta[name="theme-color"]').content = background;
  }

  for (const button of options) {
    button.onclick = () => {
      look = normalizeLook({ ...look, [button.dataset.look]: button.dataset.value });
      apply();
      doc.getElementById("look-status").textContent = saveLook(storage, look) ?
        "" : "この環境では設定を保存できません。開き直すと元に戻ります。";
    };
  }
  for (const id of ["look-open", "editor-look", "settings-look"]) doc.getElementById(id).onclick = () => dialog.showModal();
  doc.getElementById("look-close").onclick = () => dialog.close();
  apply();
}
