const IDLE_MS = 30000;

// 読み込みごとに独立した時計を持つ。DBの中断通知も返らない場合がある。
export async function watchRestore(showStage, work) {
  const controller = new AbortController();
  const { signal } = controller;
  const timeout = new Error("30秒間進みませんでした。");
  const stopped = new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(timeout), { once: true });
  });
  let stage, timer, deadline = Infinity;
  const stop = () => controller.abort();

  // 休止からの復帰などでタイマーより先に応答が届いても、期限を過ぎたら再開しない。
  function tick() {
    if (signal.aborted) return false;
    const now = Date.now();
    if (now >= deadline) {
      stop();
      return false;
    }
    clearTimeout(timer);
    deadline = now + IDLE_MS;
    timer = setTimeout(stop, IDLE_MS);
    return true;
  }

  function progress(next) {
    if (!tick()) throw timeout;
    if (next) {
      stage = next;
      showStage?.(stage);
    }
  }

  async function readBytes(blob) {
    const bytes = await blob.arrayBuffer();
    progress();
    return bytes;
  }

  const watch = { signal, tick, progress, readBytes, saving: false };
  try {
    return await Promise.race([work(watch), stopped]);
  } catch (error) {
    const reason = signal.aborted ? timeout.message : error?.message || String(error);
    const advice = watch.saving ? "取り消しを確認できません。開き直して件数を確認してください。" : "";
    const failure = new Error(stage + "の段階で止まりました。" + reason + advice, { cause: error });
    if (signal.aborted) failure.name = "TimeoutError";
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}
