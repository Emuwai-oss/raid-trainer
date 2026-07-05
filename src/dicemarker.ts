// FF14風サイコロ(数字)マーカー。値1〜8をピップ(●)の集まりで表現する。
// 参考画像どおり、5以降はサブグループの組み合わせで構成する。

/** グループ種別ごとのピップ相対座標(セル単位, 中心基準)。 */
const GROUPS: Record<string, [number, number][]> = {
  "1": [[0, 0]],
  "2": [[-0.5, 0], [0.5, 0]],
  "3": [[0, -0.5], [-0.5, 0.5], [0.5, 0.5]], // 三角(上向き)
  "3d": [[0, 0.5], [-0.5, -0.5], [0.5, -0.5]], // 三角(下向き)
  "4": [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]],
};

/** 値 → 横に並べるグループ種別の列。6 は右側の3点を逆三角にする。 */
const COMPOSE: Record<number, string[]> = {
  1: ["1"],
  2: ["2"],
  3: ["3"],
  4: ["4"],
  5: ["1", "4"],
  6: ["3", "3d"],
  7: ["3", "4"],
  8: ["4", "4"],
};

const CELL = 10; // ピップ間隔(px)
const PIP_R = 4; // ピップ半径(px)
const GAP = 8; // グループ間の間隔(px)

/** (cx, cy) を中心にサイコロマーカーを描く。奇数=青白 / 偶数=赤。 */
export function drawDiceMarker(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  value: number,
): void {
  const groups = COMPOSE[value];
  if (!groups) return;

  const odd = value % 2 === 1;
  const glow = odd ? "rgba(74,123,255,0.55)" : "rgba(224,58,58,0.55)";
  const core = odd ? "#dce7ff" : "#ffdede";

  // 各グループのピップ座標(px)と横幅を求める。
  const groupDots = groups.map((g) => GROUPS[g].map(([dx, dy]) => [dx * CELL, dy * CELL] as [number, number]));
  const widths = groupDots.map((dots) => {
    const xs = dots.map((d) => d[0]);
    return Math.max(...xs) - Math.min(...xs) + PIP_R * 2;
  });
  const totalW = widths.reduce((a, b) => a + b, 0) + GAP * (groups.length - 1);

  let x = cx - totalW / 2;
  for (let gi = 0; gi < groupDots.length; gi++) {
    const dots = groupDots[gi];
    const minX = Math.min(...dots.map((d) => d[0]));
    const originX = x - minX + PIP_R;
    for (const [dx, dy] of dots) {
      pip(ctx, originX + dx, cy + dy, glow, core);
    }
    x += widths[gi] + GAP;
  }
}

function pip(ctx: CanvasRenderingContext2D, x: number, y: number, glow: string, core: string): void {
  ctx.beginPath();
  ctx.arc(x, y, PIP_R * 2.1, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, PIP_R, 0, Math.PI * 2);
  ctx.fillStyle = core;
  ctx.fill();
}
