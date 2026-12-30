import { planImport, validateData } from "./model.js?v=0.2.11";
import { makeZip, readZip } from "./zip.js?v=0.2.11";

const APP = "konmemo";
const FORMAT = 1;
const decoder = new TextDecoder("utf-8", { fatal: true });

// 書き出し用の Blob を作るだけ。保存先の選択や lastExportedAt の更新は呼び出し側で行う。
export async function buildBackup(store, exportedAt = new Date()) {
  const { memos, tags, attachments } = validateData(store, { forExport: true });
  const manifest = {
    app: APP, format: FORMAT, exportedAt: exportedAt.toISOString(),
    memoCount: memos.length, attachmentCount: attachments.length,
  };
  const metadata = attachments.map(({ blob, ...rest }) => ({
    ...rest, type: blob.type, size: blob.size,
  }));
  return makeZip([
    { name: "manifest.json", data: JSON.stringify(manifest) },
    { name: "memos.json", data: JSON.stringify(memos) },
    { name: "tags.json", data: JSON.stringify(tags) },
    { name: "attachments.json", data: JSON.stringify(metadata) },
    ...attachments.map(a => ({ name: "attachments/" + a.id, data: a.blob })),
  ]);
}

async function readContents(file, readBytes) {
  const files = await readZip(file, readBytes);
  async function json(name) {
    if (!files.has(name)) throw new Error(name + " がありません");
    const bytes = await readBytes(files.get(name));
    try {
      return JSON.parse(decoder.decode(bytes));
    } catch {
      throw new Error(name + " が壊れています");
    }
  }
  const manifest = await json("manifest.json");
  if (manifest?.app !== APP || manifest.format !== FORMAT) {
    throw new Error("このアプリの対応するバックアップ形式ではありません");
  }
  const { exportedAt, memoCount, attachmentCount } = manifest;
  if (typeof exportedAt !== "string" || !Number.isFinite(Date.parse(exportedAt)) ||
      new Date(exportedAt).toISOString() !== exportedAt) {
    throw new Error("書き出し日時が正しくありません");
  }
  const memos = await json("memos.json");
  const tags = await json("tags.json");
  const metadata = await json("attachments.json");
  if (!Array.isArray(memos) || !Array.isArray(tags) || !Array.isArray(metadata) ||
      memos.length !== memoCount || metadata.length !== attachmentCount || files.size !== 4 + attachmentCount) {
    throw new Error("バックアップの一覧または件数が正しくありません");
  }
  const attachments = metadata.map(entry => {
    const data = files.get("attachments/" + entry?.id);
    if (!data || !data.size || data.size !== entry.size || typeof entry.type !== "string") {
      throw new Error("添付が欠けているか、サイズまたは形式が正しくありません");
    }
    const blob = data.slice(0, data.size, entry.type);
    if (blob.type !== entry.type) throw new Error("添付の形式が正しくありません");
    return { id: entry.id, memoId: entry.memoId, kind: entry.kind, meta: entry.meta, blob };
  });
  return { memos, tags, attachments };
}

// writeAll を省けば判定のみ。指定する場合は縮小画像の再生成後、差分全体を
// 1トランザクションで保存する関数を渡す。検査失敗時と変更なしの場合は呼ばない。
export async function importBackup(file, existing, writeAll, readBytes = blob => blob.arrayBuffer()) {
  const incoming = await readContents(file, readBytes);
  const plan = await planImport(existing, incoming, readBytes);
  if (writeAll && (plan.added || plan.tags.length || plan.repaired)) await writeAll(plan);
  return plan;
}
