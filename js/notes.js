export function newMemo(id = crypto.randomUUID(), createdAt = Date.now()) {
  return { id, createdAt, updatedAt: createdAt, tagIds: [], pinned: false, blocks: [] };
}

export function bodyOf(memo) {
  return memo.blocks.filter(block => block.runs).map(block =>
    block.runs.map(run => run.href && run.href !== run.t ? run.t + " " + run.href : run.t).join("")
  ).join("\n");
}

export function withText(memo, text) {
  const blocks = [{ type: "p", runs: [{ t: text }] }, ...memo.blocks.filter(block => block.att)];
  return { ...memo, blocks, updatedAt: Date.now() };
}

export function withMedia(memo, { attachment }) {
  const block = { type: attachment.kind, att: attachment.id };
  return { ...memo, blocks: [...memo.blocks, block], updatedAt: Date.now() };
}

export const isImageKind = kind => kind === "photo" || kind === "drawing";
export const isMediaKind = kind => isImageKind(kind) || kind === "audio";

export function mediaLabel(kind) {
  if (kind === "audio") return "音声";
  if (kind === "drawing") return "手書き画像";
  if (kind === "photo") return "写真";
  return "添付";
}

// 同じ添付を複数箇所で使うバックアップでも、選んだ位置だけを外す。
export function withoutMedia(memo, id, selected = memo.blocks.find(block => block.att === id)) {
  return { ...memo, blocks: memo.blocks.filter(block => block !== selected), updatedAt: Date.now() };
}

// 削除はゴミ箱へ移すだけ。本文と添付は残すので、戻せる。
export function toTrash(memo) {
  const now = Date.now();
  return { ...memo, deletedAt: now, updatedAt: now };
}

export function fromTrash(memo) {
  const { deletedAt, ...rest } = memo;
  return { ...rest, updatedAt: Date.now() };
}

export function titleOf(text) {
  return text.trimStart().split(/\r?\n/, 1)[0].trim() || "無題";
}

export function linksIn(text) {
  const links = new Set();
  const tokens = text.match(/https?:\/\/[^\s<>"'「」『』。、，！？（）【】]+/gi) ?? [];
  for (const token of tokens) {
    let link = token.replace(/[.,;:!?]+$/, "");
    if (link.endsWith(")") && !link.includes("(")) link = link.slice(0, -1);
    try {
      const url = new URL(link);
      if (url.protocol === "https:" || url.protocol === "http:") links.add(link);
    } catch {
      // 入力途中のアドレスは本文だけに残す。
    }
  }
  return [...links];
}

export function groupByYear(memos) {
  const years = new Map();
  const visible = memos.filter(memo => memo.deletedAt == null);
  for (const memo of visible.sort((a, b) => b.createdAt - a.createdAt)) {
    const year = new Date(memo.createdAt).getFullYear();
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(memo);
  }
  return years;
}

export function durationLabel(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "録音";
  const n = Math.floor(seconds);
  return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
}
