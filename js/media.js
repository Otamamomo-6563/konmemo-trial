export function canvasBlob(canvas, type = "image/png", quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.size && blob.type === type) resolve(blob);
      else reject(new Error("画像を作れませんでした"));
    }, type, quality);
  });
}

async function resize(blob, limit, quality, watch) {
  const image = new Image();
  const url = URL.createObjectURL(blob);
  const canvas = document.createElement("canvas");
  const release = () => {
    image.onload = image.onerror = null;
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  };
  watch?.signal.addEventListener("abort", release, { once: true });
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("画像を読み取れませんでした"));
      image.src = url;
    });
    watch?.progress();
    const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await canvasBlob(canvas, "image/jpeg", quality);
  } finally {
    watch?.signal.removeEventListener("abort", release);
    if (!watch?.signal.aborted) release();
  }
}

export const thumbnail = (blob, watch) => resize(blob, 480, 0.8, watch);

export function audioMeta(duration) {
  return Number.isFinite(duration) && duration > 0 ? { duration } : {};
}

export async function prepareMedia(memoId, kind, source, meta = {}, id = crypto.randomUUID()) {
  // 写真は小さいものも描き直し、撮影時の位置情報などを残さない。
  const blob = kind === "photo" ? await resize(source, 2048, 0.86) : source;
  if (!blob.size) throw new Error("空の添付は保存できません");
  const audio = kind === "audio";
  return {
    attachment: { id, memoId, kind, blob, meta: audio ? audioMeta(meta.duration) : meta },
    preview: audio ? null : { id, blob: await thumbnail(blob) },
  };
}
