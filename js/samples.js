import { read, saveMemo } from "./db.js?v=0.2.13";
import { canvasBlob, prepareMedia } from "./media.js?v=0.2.13";
import { newMemo, withMedia, withText } from "./notes.js?v=0.2.13";

// 見本の日付は端末の時刻帯で正午。順序や文章を変えてもIDは固定する。
const examples = [
  ["sea", 2026, 5, 3, "海までの散歩\n坂道の先に、青い水平線。\n小さな白い帆を見つけた。", "photo"],
  ["new-year", 2026, 1, 1, "今年やりたいこと\n\n・朝の散歩を続ける\n・月に一冊、本を読む\n・季節の花を飾る\n・旅先で絵を描く"],
  ["winter", 2025, 12, 31, "大みそかの支度\n\nおそば、ねぎ、ゆず。\n年が明けたら近くの丘まで初日の出を見に行こう。\n\n見本のリンク\nhttps://example.com/"],
  ["plant", 2025, 12, 7, "窓辺のスケッチ\n新しい葉がひらいた。", "drawing"],
];

export function sampleMemos() {
  return examples.map(([key, y, m, d, text, kind]) => {
    const date = new Date(y, m - 1, d, 12).getTime();
    const memo = withText(newMemo("sample-" + key, date), text);
    return { memo: { ...memo, updatedAt: date, sample: true }, kind };
  });
}

function landscape(g) {
  g.fillStyle = "#c6e6e5";
  g.fillRect(0, 0, 900, 720);
  g.fillStyle = "#ff915d";
  g.beginPath();
  g.arc(603, 200, 80, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#6ab4ba";
  g.fillRect(0, 320, 900, 400);
  g.fillStyle = "#34747d";
  g.fill(new Path2D("M0 165 Q170 172 285 298 Q356 316 405 351 H0Z"));
  g.fillStyle = "#1e5065";
  g.fill(new Path2D("M0 233 Q100 253 191 347 L245 380 H0Z"));
  g.fillStyle = "#fffbeb";
  g.fill(new Path2D("M580 472 L580 341 L496 472Z M593 472 V382 L641 472Z M485 486 H656 L628 509 H515Z"));
  g.fillStyle = "#d9f3eb";
  for (const [x, y, w] of [[85,455,164],[304,408,96],[701,416,146],[442,528,190],[297,558,110],[669,585,71]]) {
    g.fillRect(x, y, w, 6);
  }
  g.fillStyle = "#328798";
  g.fill(new Path2D("M0 515 Q240 631 500 615 T900 534 V720 H0Z"));
  g.fillStyle = "#205969";
  g.fill(new Path2D("M0 632 Q180 570 427 659 T900 621 V720 H0Z"));
}

function plant(g) {
  g.fillStyle = "#fffaf0";
  g.fillRect(0, 0, 900, 720);
  g.lineWidth = 11;
  g.strokeStyle = "#315c4b";
  g.stroke(new Path2D("M452 548 Q398 285 506 129 M451 470 Q390 344 234 288 M445 385 Q510 289 651 280"));
  for (const [x,y,angle,color] of [[504,134,-0.53,"#94b493"],[471,226,-2.41,"#406f54"],
    [239,291,3.36,"#75a471"],[355,348,-1.94,"#b6bd70"],[627,287,-0.48,"#427967"],[544,318,0.48,"#88ad80"]]) {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.fillStyle = color;
    g.fill(new Path2D("M0 0 Q77 -100 190 0 Q75 89 0 0Z"));
    g.restore();
  }
  g.fillStyle = "#d37550";
  g.fill(new Path2D("M314 468 H584 L550 647 H348Z"));
  g.fillStyle = "#ef9c69";
  g.fillRect(298, 452, 302, 43);
}

export async function addSamples(db) {
  const occupied = new Set((await read(db, "memos")).map(m => m.id));
  let count = 0;
  for (let { memo, kind } of sampleMemos()) {
    if (occupied.has(memo.id)) continue;
    const additions = [];
    if (kind) {
      const canvas = document.createElement("canvas");
      canvas.width = 900;
      canvas.height = 720;
      (kind === "photo" ? landscape : plant)(canvas.getContext("2d"));
      const item = await prepareMedia(memo.id, kind, await canvasBlob(canvas), {}, memo.id + "-image");
      memo = { ...withMedia(memo, item), updatedAt: memo.createdAt };
      additions.push(item);
    }
    // add で登録するので、別画面で同時に作っても既存のメモ・添付は上書きしない。
    await saveMemo(db, memo, additions, true);
    count++;
  }
  return count;
}
