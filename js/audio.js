import { durationLabel } from "./notes.js?v=0.2.13";

const limit = 10 * 60;

export async function record(dialog) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw new Error("録音にはマイクが使える環境と HTTPS または localhost が必要です");
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error("マイクを使えません。端末のマイクの許可を確認してください");
  }

  const button = dialog.querySelector("button");
  const time = dialog.querySelector("output");
  let timer, recorder, stop;
  try {
    if (document.hidden) throw new Error("画面を開いてから録音してください");
    const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"]
      .find(t => MediaRecorder.isTypeSupported?.(t));
    recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
    const chunks = [];
    const started = performance.now();
    const elapsed = () => (performance.now() - started) / 1000;
    let duration;
    return await new Promise((resolve, reject) => {
      stop = () => {
        if (recorder.state === "inactive") return;
        duration = elapsed();
        recorder.stop();
      };
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => reject(new Error("録音が中断されました"));
      recorder.onstop = () => {
        if (!chunks.length) return reject(new Error("録音データを受け取れませんでした"));
        const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0].type || type });
        resolve({ blob, duration: duration ?? elapsed() });
      };
      button.onclick = stop;
      dialog.oncancel = e => { e.preventDefault(); stop(); };
      document.addEventListener("visibilitychange", onHide);
      window.addEventListener("pagehide", stop);
      for (const track of stream.getAudioTracks()) track.onended = stop;
      time.textContent = "0:00";
      dialog.showModal();
      recorder.start(1000);
      timer = setInterval(() => {
        time.textContent = durationLabel(elapsed());
        if (elapsed() >= limit) stop();
      }, 200);
    });
  } finally {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onHide);
    if (stop) window.removeEventListener("pagehide", stop);
    for (const track of stream.getTracks()) track.stop();
    button.onclick = dialog.oncancel = null;
    dialog.close();
  }

  function onHide() {
    if (document.hidden) stop();
  }
}
