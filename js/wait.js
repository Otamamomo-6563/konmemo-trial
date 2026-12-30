// 応答がない時に止まった場所を知らせる。処理は中断しないので、保存の中身は変わらない。
export const SLOW_MS = 30000;

export async function watchSlow(work, show) {
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    show(true);
  }, SLOW_MS);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
    if (late) show(false);
  }
}

export function slowMessage(stage, advice = "アプリを終了して開き直してください。") {
  return stage + "の段階で30秒応答がありません。まだ待っています。続く場合は" + advice;
}
