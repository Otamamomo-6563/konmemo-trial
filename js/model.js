// 保存時刻は Unix ミリ秒。縮小画像 { id, blob } の id は元の添付と共通。
// settings と thumbnails は端末専用で、バックアップには含めない。
export function emptyStore() {
  return {
    memos: [], tags: [], attachments: [], thumbnails: [],
    settings: { viewMode: "gallery", lastExportedAt: null },
  };
}

const textTypes = ["p", "h", "sh", "ul", "ol", "check"];
const mediaTypes = ["photo", "audio", "drawing"];
const colors = ["red", "orange", "green", "blue", "purple"];
const validId = id => typeof id === "string" && /^[A-Za-z0-9_~.-]{1,200}$/.test(id) && id !== "." && id !== "..";
const validTime = n => Number.isSafeInteger(n) && Math.abs(n) <= 8640000000000000;
const isObject = v => v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

function requireValid(ok, subject) {
  if (!ok) throw new Error(subject + " の保存内容が正しくありません");
}

function fields(value, allowed, subject) {
  requireValid(isObject(value) && Object.keys(value).every(k => allowed.includes(k)), subject);
}

function sanitizeRun(run) {
  fields(run, ["t", "b", "c", "href"], "文字");
  requireValid(typeof run.t === "string", "文字");
  const out = { t: run.t };
  if ("b" in run) {
    requireValid(typeof run.b === "boolean", "太字");
    out.b = run.b;
  }
  if ("c" in run) {
    requireValid(colors.includes(run.c), "文字色");
    out.c = run.c;
  }
  if ("href" in run) {
    requireValid(typeof run.href === "string" && /^https?:\/\//i.test(run.href) && !/\s/.test(run.href), "リンク");
    requireValid(["http:", "https:"].includes(new URL(run.href).protocol), "リンク");
    out.href = run.href;
  }
  return out;
}

function sanitizeBlock(block) {
  if (mediaTypes.includes(block?.type)) {
    fields(block, ["type", "att"], "添付欄");
    requireValid(validId(block.att), "添付ID");
    return { type: block.type, att: block.att };
  }
  const checklist = block?.type === "check";
  fields(block, checklist ? ["type", "runs", "checked"] : ["type", "runs"], "段落");
  requireValid(textTypes.includes(block.type) && Array.isArray(block.runs), "段落");
  const out = { type: block.type, runs: block.runs.map(sanitizeRun) };
  if (checklist) {
    requireValid(typeof block.checked === "boolean", "チェック欄");
    out.checked = block.checked;
  }
  return out;
}

// 不明な段落や文字を黙って落とすと、欠けたバックアップを成功扱いしてしまう。
export function sanitizeMemo(m) {
  fields(m, ["id", "blocks", "tagIds", "pinned", "createdAt", "updatedAt", "deletedAt", "sample"], "メモ");
  requireValid(validId(m.id) && Array.isArray(m.blocks) && typeof m.pinned === "boolean", "メモ");
  requireValid(Array.isArray(m.tagIds) && m.tagIds.every(validId) &&
    new Set(m.tagIds).size === m.tagIds.length, "メモのタグ");
  requireValid(validTime(m.createdAt) && validTime(m.updatedAt), "メモの日付");
  requireValid(!("deletedAt" in m) || m.deletedAt === null || validTime(m.deletedAt), "ゴミ箱の日付");
  requireValid(!("sample" in m) || typeof m.sample === "boolean", "見本の印");
  return { ...m, blocks: m.blocks.map(sanitizeBlock), tagIds: [...m.tagIds] };
}

// 手書きの線など、meta は JSON で往復できる値に限定。比較用にキー順も揃える。
function copyMeta(value) {
  if (Array.isArray(value)) return value.map(copyMeta);
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, copyMeta(value[k])]));
  requireValid(value === null || typeof value === "string" || typeof value === "boolean" ||
    Number.isFinite(value), "添付のメタデータ");
  return value;
}

function indexById(items, subject) {
  const index = new Map();
  for (const item of items) {
    requireValid(validId(item?.id) && !index.has(item.id), subject + "のID");
    index.set(item.id, item);
  }
  return index;
}

// 読み書きで共通の検査。書き出すのはメモから参照される添付だけ。
export function validateData(data, { forExport = false } = {}) {
  requireValid(Array.isArray(data?.memos) && Array.isArray(data.tags) && Array.isArray(data.attachments), "保存データ");
  const memos = data.memos.map(sanitizeMemo);
  indexById(memos, "メモ");
  const tags = data.tags.map(tag => {
    fields(tag, ["id", "name"], "タグ");
    requireValid(typeof tag.name === "string" && tag.name.trim(), "タグ名");
    return { ...tag };
  });
  const tagIndex = indexById(tags, "タグ");
  const media = indexById(data.attachments, "添付");
  const used = new Map();
  for (const memo of memos) {
    requireValid(memo.tagIds.every(id => tagIndex.has(id)), "メモ " + memo.id + " のタグ");
    for (const { type, att } of memo.blocks) {
      if (!att) continue;
      const a = media.get(att);
      const subject = "メモ " + memo.id + " の添付 " + att;
      if (!(a?.blob instanceof Blob) || !a.blob.size) throw new Error(subject + " が見つからないか空です");
      requireValid(a.memoId === memo.id && a.kind === type && isObject(a.meta), subject);
      const mime = a.blob.type;
      if (mime && mime !== "application/octet-stream") {
        requireValid(type === "audio" ? /^audio\/[\w.+-]+(?:;|$)/.test(mime) :
          /^image\/[\w.+-]+(?:;|$)/.test(mime), subject + "の形式");
      }
      if (!used.has(att)) {
        let meta;
        try {
          meta = copyMeta(a.meta);
        } catch (cause) {
          throw new Error(subject + " のメタデータが正しくありません", { cause });
        }
        used.set(att, { id: att, memoId: memo.id, kind: type, blob: a.blob, meta });
      }
    }
  }
  requireValid(forExport || used.size === media.size, "参照のない添付");
  return { memos, tags, attachments: [...used.values()] };
}

// 衝突時は後続のメモが使うIDも避ける。元が200文字でも末尾の連番は残す。
function allocateIds(occupied, incoming) {
  const used = new Set(occupied);
  const reserved = new Set(incoming.map(item => item.id));
  return original => {
    let id = original;
    if (used.has(original)) {
      let n = 1;
      do {
        const suffix = "~" + n++;
        id = original.slice(0, 200 - suffix.length) + suffix;
      } while (used.has(id) || reserved.has(id));
    }
    used.add(id);
    return id;
  };
}

function sameOrCopy(id, original) {
  if (id === original) return true;
  const suffix = id.match(/~[0-9]+$/)?.[0];
  return !!suffix && id === original.slice(0, 200 - suffix.length) + suffix;
}

// IDは衝突時に振り直すため、添付は登場順で照合する。
// 更新日時・ピン留め・タグだけの差は同じメモとして扱い、端末側を残す。
function describe(memo) {
  const positions = new Map();
  const blocks = memo.blocks.map(block => {
    if (!block.att) return block;
    if (!positions.has(block.att)) positions.set(block.att, positions.size);
    return { type: block.type, att: positions.get(block.att) };
  });
  const key = JSON.stringify([memo.createdAt, blocks,
    memo.deletedAt ?? null, memo.sample ?? false]);
  return { memo, key, ids: [...positions.keys()] };
}

async function sameBytes(a, b, readBytes) {
  if (a.size !== b.size || a.type !== b.type) return false;
  const chunk = 1024 * 1024;
  for (let start = 0; start < a.size; start += chunk) {
    const left = new Uint8Array(await readBytes(a.slice(start, start + chunk)));
    const right = new Uint8Array(await readBytes(b.slice(start, start + chunk)));
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  }
  return true;
}

// null は別内容。空配列は復旧不要。全添付を比較し終えるまで補充を決めない。
async function repairsFor(local, source, device, archive, readBytes) {
  const repairs = [];
  for (let i = 0; i < local.ids.length; i++) {
    const id = local.ids[i];
    const current = device.get(id);
    const incoming = archive.get(source.ids[i]);
    if (current && (current.memoId !== local.memo.id || current.kind !== incoming.kind)) return null;
    if (!current?.blob?.size) {
      // 無関係な写真を空きに当てはめない。元のIDか、衝突で改名したIDだけを補う。
      if (!sameOrCopy(local.memo.id, source.memo.id) || !sameOrCopy(id, incoming.id)) return null;
      repairs.push({ ...incoming, id, memoId: local.memo.id });
    } else if (JSON.stringify(copyMeta(current.meta)) !== JSON.stringify(incoming.meta) ||
               !await sameBytes(current.blob, incoming.blob, readBytes)) {
      return null;
    }
  }
  return repairs;
}

// 同名のタグも一対一で対応させる。元のID、前回の衝突で振り直したIDの順で優先。
function planTags(existing, incoming) {
  const localTags = indexById(existing, "端末のタグ");
  const tagId = allocateIds(localTags.keys(), incoming);
  const tags = [];
  const byName = new Map();
  const tagMap = new Map();
  for (const tag of incoming) {
    if (localTags.get(tag.id)?.name === tag.name) tagMap.set(tag.id, tag.id);
  }
  for (const tag of existing) {
    if (tagMap.has(tag.id)) continue;
    if (!byName.has(tag.name)) byName.set(tag.name, []);
    byName.get(tag.name).push(tag.id);
  }
  for (const tag of incoming) {
    if (tagMap.has(tag.id)) continue;
    const ids = byName.get(tag.name) ?? [];
    const match = ids.findIndex(id => sameOrCopy(id, tag.id));
    if (match >= 0) tagMap.set(tag.id, ids.splice(match, 1)[0]);
  }
  for (const tag of incoming) {
    if (tagMap.has(tag.id)) continue;
    const found = byName.get(tag.name)?.pop();
    const id = found ?? tagId(tag.id);
    if (!found) tags.push({ id, name: tag.name });
    tagMap.set(tag.id, id);
  }
  return { tags, tagMap };
}

// 現在の保存内容は変更せず、一括保存する差分を返す。件数はすべてメモ単位。
export async function planImport(existing, incoming, readBytes = blob => blob.arrayBuffer()) {
  const source = validateData(incoming);
  const archive = indexById(source.attachments, "添付");
  const device = indexById(existing.attachments, "端末の添付");
  const { tags, tagMap } = planTags(existing.tags, source.tags);
  const memos = [], attachments = [];
  let skipped = 0, repaired = 0;

  const candidates = new Map();
  const occupied = new Set(device.keys());
  for (const raw of existing.memos) {
    const local = describe(sanitizeMemo(raw));
    for (const id of local.ids) occupied.add(id); // 端末で消えた添付のIDも予約
    if (!candidates.has(local.key)) candidates.set(local.key, []);
    candidates.get(local.key).push(local);
  }
  const memoId = allocateIds(existing.memos.map(m => m.id), source.memos);
  const attachmentId = allocateIds(occupied, source.attachments);
  for (const memo of source.memos) {
    memo.tagIds = memo.tagIds.map(id => tagMap.get(id));
    const item = describe(memo);
    const matches = candidates.get(item.key) ?? [];
    // 同じ本文・作成時刻の別メモより、元のメモの添付補充を優先する。
    const exact = matches.find(local => local.memo.id === memo.id);
    let repairs = exact ? await repairsFor(exact, item, device, archive, readBytes) : null;
    if (!repairs) {
      for (const local of matches) {
        if (local === exact) continue;
        repairs = await repairsFor(local, item, device, archive, readBytes);
        if (repairs) break;
      }
    }
    if (repairs) {
      if (repairs.length) {
        for (const a of repairs) {
          attachments.push(a);
          device.set(a.id, a);
        }
        repaired++;
      } else skipped++;
      continue;
    }

    memo.id = memoId(memo.id);
    const remap = new Map();
    for (const from of item.ids) {
      const id = attachmentId(from);
      remap.set(from, id);
      attachments.push({ ...archive.get(from), id, memoId: memo.id });
    }
    for (const block of memo.blocks) if (block.att) block.att = remap.get(block.att);
    memos.push(memo);
  }
  // 増やさなかったメモだけが使うタグは足さない。どのメモも使わないタグは戻す。
  const referenced = new Set(source.memos.flatMap(m => m.tagIds));
  const needed = new Set(memos.flatMap(m => m.tagIds));
  const newTags = tags.filter(t => needed.has(t.id) || !referenced.has(t.id));
  const thumbnailIds = attachments.filter(a => a.kind !== "audio").map(a => a.id);
  return { memos, tags: newTags, attachments, thumbnailIds, added: memos.length, skipped, repaired };
}
