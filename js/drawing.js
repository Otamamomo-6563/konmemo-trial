import { canvasBlob } from "./media.js?v=0.2.10";

function strokePath(g, stroke, from = 0) {
  const { points, color, width, erase } = stroke;
  g.strokeStyle = g.fillStyle = erase ? "#fff" : color;
  g.lineWidth = erase ? width * 4 : width;
  g.lineJoin = g.lineCap = "round";
  g.beginPath();
  if (points.length === 2) {
    g.arc(points[0], points[1], g.lineWidth / 2, 0, 2 * Math.PI);
    g.fill();
  } else {
    g.moveTo(points[from], points[from + 1]);
    for (let i = from + 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
    g.stroke();
  }
}

export function openDrawing(dialog) {
  const canvas = dialog.querySelector("canvas");
  const undo = dialog.querySelector("#undo");
  const finish = dialog.querySelector("#insert");
  const eraser = dialog.querySelector("#eraser");
  const colors = dialog.querySelectorAll("[data-ink]");
  const sizes = dialog.querySelectorAll("[data-size]");
  const g = canvas.getContext("2d");
  let color = colors[0].dataset.ink, width = 10, erase = false, active = null;
  const strokes = [];

  function sync() {
    for (const b of colors) b.setAttribute("aria-pressed", !erase && b.dataset.ink === color);
    for (const b of sizes) b.setAttribute("aria-pressed", Number(b.dataset.size) === width);
    eraser.setAttribute("aria-pressed", erase);
    undo.disabled = finish.disabled = strokes.length === 0 || !!active;
  }
  function redraw() {
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (const stroke of strokes) strokePath(g, stroke);
    sync();
  }
  function point(e) {
    const rect = canvas.getBoundingClientRect();
    return [Math.round((e.clientX - rect.left) * canvas.width / rect.width),
      Math.round((e.clientY - rect.top) * canvas.height / rect.height)];
  }
  for (const b of colors) b.onclick = () => { color = b.dataset.ink; erase = false; sync(); };
  for (const b of sizes) b.onclick = () => { width = Number(b.dataset.size); sync(); };
  eraser.onclick = () => { erase = !erase; sync(); };
  undo.onclick = () => { strokes.pop(); redraw(); };
  canvas.onpointerdown = e => {
    if (active || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const stroke = { color, width, erase, points: point(e) };
    active = { id: e.pointerId, stroke };
    strokes.push(stroke);
    strokePath(g, stroke);
    sync();
  };
  canvas.onpointermove = e => {
    if (e.pointerId !== active?.id) return;
    const stroke = active.stroke;
    stroke.points.push(...point(e));
    strokePath(g, stroke, stroke.points.length - 4);
  };
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (e.pointerId === active?.id) { active = null; sync(); }
  };
  redraw();
  return new Promise((resolve, reject) => {
    const close = value => { dialog.close(); resolve(value); };
    const cancel = () => {
      if (!strokes.length || confirm("この手書きを入れずに戻りますか？")) close(null);
    };
    dialog.oncancel = e => { e.preventDefault(); cancel(); };
    dialog.querySelector("#cancel-draw").onclick = cancel;
    finish.onclick = async () => {
      finish.disabled = true;
      try {
        const result = { blob: await canvasBlob(canvas), strokes };
        close(result);
      } catch (error) {
        dialog.close();
        reject(error);
      }
    };
    dialog.showModal();
  });
}
