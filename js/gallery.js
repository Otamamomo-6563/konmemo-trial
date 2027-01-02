import { bodyOf, durationLabel, groupByYear, linksIn, titleOf } from "./notes.js?v=0.2.15";
import { read } from "./db.js?v=0.2.15";
import { attachURL, byId, clearMedia, element, problem } from "./ui.js?v=0.2.15";

const kinds = new Map([["text", "テキスト"], ["photo", "写真"], ["drawing", "手書き"], ["audio", "録音"], ["link", "リンク"]]);
export const searchKey = text => text.trim().normalize("NFKC").toLowerCase();
const two = n => String(n).padStart(2, "0");

// 日付は端末の現地時間。検索用の情報は画面内だけに持ち、本文・タグは書き換えない。
export function describe(memo, tags = new Map()) {
  const text = bodyOf(memo);
  const lines = text.trim().split(/\r?\n/);
  const title = titleOf(text);
  const link = linksIn(text)[0];
  const rest = lines.slice(1).join("\n");
  const excerpt = (link ? rest.replace(link, "") : rest).trim();
  const picture = memo.blocks.find(b => b.type === "photo" || b.type === "drawing");
  const audio = memo.blocks.find(b => b.type === "audio");
  const media = new Set(memo.blocks.filter(b => b.att).map(b => b.type));
  if (link) media.add("link");
  if (!media.size) media.add("text");
  const names = new Set(memo.tagIds.map(id => tags.get(id)).filter(Boolean));
  for (const match of text.matchAll(/(?:^|\s)[#＃]([\p{L}\p{N}\p{M}_ー-]+)/gu)) names.add(match[1]);
  const labels = [...names];
  const date = new Date(memo.createdAt);
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
  const stamp = day.replaceAll("-", "/") + " " + two(date.getHours()) + ":" + two(date.getMinutes());
  return {
    memo, title, excerpt, picture, audio, link, labels, media, day, stamp,
    lines: text.trim() ? lines.length : 0,
    category: labels[0] || kinds.get(picture?.type || (audio ? "audio" : link ? "link" : "text")),
    search: searchKey([text, ...labels].join("\n")),
  };
}

export function matches(item, { tab, day, filter, query }) {
  if (item.memo.deletedAt != null) return false;
  if (tab === "favorites" && !item.memo.pinned) return false;
  if (tab === "dates" && day && item.day !== day) return false;
  if (filter && !item.media.has(filter) && !item.labels.some(name => "#" + name === filter)) return false;
  return item.search.includes(query);
}

function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#" + id);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}

function card(db, item, open, favorite) {
  const { memo, category, title, stamp, picture, audio, link, labels, lines, excerpt } = item;
  const wrap = element("article", undefined, "entry");
  const button = element("button", undefined, "card");
  const top = element("span", undefined, "card-meta");
  top.append(element("span", category, "category"), element("span", stamp, "date"));
  const preview = element("span", undefined, "preview");
  const foot = element("span", undefined, "card-foot");
  const art = icon(picture ? "bloom" : "page");
  art.classList.add("card-art");
  button.append(top, art, element("span", title.slice(0, 400), "card-title"), preview, foot);
  if (excerpt || (!lines && !picture && !audio)) {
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
    image.alt = kinds.get(picture.type);
    foot.append(image);
    read(db, "thumbnails", picture.att).then(item => {
      if (image.isConnected && item?.blob) attachURL(image, item.blob);
    }).catch(problem);
  }
  const chips = labels.slice(1, 3);
  if (memo.sample && !chips.length) chips.push("見本");
  for (const tag of chips) foot.append(element("span", "#" + tag, "tag"));
  const length = element("span", lines + "行", "length");
  length.append(icon("back"));
  foot.append(length);
  button.onclick = () => open(memo.id);
  const mark = element("button", undefined, "favorite");
  mark.setAttribute("aria-label", "お気に入り　" + title.slice(0, 50));
  mark.setAttribute("aria-pressed", String(memo.pinned));
  mark.append(icon("ribbon"));
  mark.onclick = () => favorite(item, mark);
  wrap.append(button, mark);
  return wrap;
}

export function createGallery(db, open, favorite) {
  const years = byId("years"), search = byId("search"), day = byId("day");
  const searchToggle = byId("search-toggle"), searchPanel = byId("search-panel");
  const tabs = document.querySelectorAll("[data-tab]");
  const filters = byId("filters"), all = byId("show-all"), empty = byId("no-match");
  let tab = "notes", filter = "", items = [];

  function draw() {
    const state = { tab, filter, day: day.value, query: searchKey(search.value) };
    const visible = items.filter(item => matches(item, state));
    const grid = tab === "grid";
    for (const button of tabs) {
      if (button.dataset.tab === tab) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    for (const button of filters.children) button.setAttribute("aria-pressed", String(button.value === filter));
    byId("heading").textContent = ({ favorites: "お気に入り", dates: "カレンダー" })[tab] || "ギャラリー";
    byId("date-filter").hidden = tab !== "dates";
    byId("count").textContent = visible.length + "件";
    all.querySelector("span").textContent = grid ? "一覧に戻る" : "すべて見る";
    const first = !items.length && !filter && !state.query && tab === "notes";
    byId("empty").hidden = !first;
    empty.hidden = first || visible.length > 0;
    empty.querySelector("p").textContent = tab === "favorites" && !items.some(item => item.memo.pinned)
      ? "カードの右上のしおりで、お気に入りに追加できます。" : "条件に合うメモがありません。";
    clearMedia(years);
    const row = item => card(db, item, open, (entry, mark) => favorite(entry, mark, () => {
      if (tab === "favorites" || !mark.isConnected) draw();
      else mark.setAttribute("aria-pressed", String(entry.memo.pinned));
    }));
    if (grid) {
      const index = new Map(visible.map(item => [item.memo, item]));
      for (const [year, memos] of groupByYear([...index.keys()])) {
        const section = element("section", undefined, "year");
        const tiles = element("div", undefined, "grid");
        tiles.append(...memos.map(memo => row(index.get(memo))));
        section.append(element("h2", year + "年"), tiles);
        years.append(section);
      }
    } else {
      const list = element("div", undefined, "cards");
      for (const item of visible) list.append(row(item));
      years.append(list);
    }
  }

  function showSearch(open) {
    searchPanel.hidden = !open;
    searchToggle.setAttribute("aria-expanded", String(open));
    searchToggle.title = open ? "検索を終了" : "メモを検索";
    searchToggle.setAttribute("aria-label", searchToggle.title);
    if (open) search.focus();
    else search.value = "";
  }

  function change(next, reset = false) {
    if (reset) {
      showSearch(false);
      filter = day.value = "";
      filters.scrollLeft = 0;
    }
    tab = next;
    byId("gallery-status").textContent = "";
    draw();
    window.scrollTo(0, 0);
  }
  // 検索だけを終了する。選んだタブ、タグ、日付はそのままにする。
  function closeSearch() {
    const hadQuery = search.value !== "";
    showSearch(false);
    searchToggle.focus();
    if (hadQuery) change(tab);
  }
  searchToggle.onclick = () => searchPanel.hidden ? showSearch(true) : closeSearch();
  search.oninput = day.onchange = () => change(tab);
  search.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "Enter") search.blur();
    if (event.key === "Escape") {
      event.preventDefault();
      closeSearch();
    }
  };
  all.onclick = () => change(tab === "grid" ? "notes" : "grid", tab !== "grid");
  byId("clear-filters").onclick = () => change("notes", true);
  for (const button of tabs) button.onclick = () => change(button.dataset.tab);

  return (memos, tags, reset = false) => {
    const names = new Map(tags.map(tag => [tag.id, tag.name]));
    items = memos.filter(memo => memo.deletedAt == null)
      .sort((a, b) => b.createdAt - a.createdAt).map(memo => describe(memo, names));
    const choices = new Map([["", "すべて"]]);
    for (const { labels } of items) if (labels.length) choices.set("#" + labels[0], labels[0]);
    for (const { labels } of items) for (const name of labels.slice(1)) choices.set("#" + name, name);
    for (const [kind, label] of kinds) choices.set(kind, label);
    if (!choices.has(filter)) filter = "";
    const left = filters.scrollLeft;
    filters.replaceChildren(...[...choices].map(([key, label]) => {
      const button = element("button", label);
      button.value = key;
      if (!key) button.append(icon("flutter"));
      button.onclick = () => { filter = key; change(tab); };
      return button;
    }));
    filters.scrollLeft = left;
    byId(items.length ? "sample-place" : "empty").append(byId("samples"));
    if (reset) change("notes", true);
    else draw();
  };
}
