// 優先度マーカー: アタック(黄)/バインド(紫)/ストップ(赤) × 番号。
// FF14風の簡易アイコン(色+形状+番号)で表現する。

export type PriorityKind = "attack" | "bind" | "stop";

export interface Priority {
  kind: PriorityKind;
  num: number;
}

/** 8人分の優先度マーカー: アタック1-3, バインド1-3, ストップ1-2。 */
export const PRIORITIES: Priority[] = [
  { kind: "attack", num: 1 }, { kind: "attack", num: 2 }, { kind: "attack", num: 3 },
  { kind: "bind", num: 1 }, { kind: "bind", num: 2 }, { kind: "bind", num: 3 },
  { kind: "stop", num: 1 }, { kind: "stop", num: 2 },
];

const COLORS: Record<PriorityKind, string> = {
  attack: "#e8b800", // 黄
  bind: "#b072f0", // 紫
  stop: "#e5484d", // 赤
};

const R = 13;

/** (cx,cy) を中心に優先度マーカーを描く。 */
export function drawPriorityMarker(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  p: Priority,
): void {
  const col = COLORS[p.kind];
  ctx.save();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = col;
  ctx.fillStyle = "rgba(10,10,14,0.6)"; // 暗い下地でコントラスト確保

  if (p.kind === "attack") {
    hexagon(ctx, cx, cy, R);
    ctx.fill();
    ctx.stroke();
    numberInside(ctx, cx, cy, col, p.num); // 番号は内側
  } else if (p.kind === "bind") {
    // 斜めに小円を3つ重ねる(鎖のイメージ)
    ctx.lineWidth = 2;
    const rr = 4.5, o = 4;
    for (const [dx, dy] of [[-o, o], [0, 0], [o, -o]] as const) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, rr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    numberBeside(ctx, cx, cy, col, p.num); // 番号は隣
  } else {
    // 進入禁止(円+斜線)
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const d = R * 0.68;
    ctx.beginPath();
    ctx.moveTo(cx - d, cy - d);
    ctx.lineTo(cx + d, cy + d);
    ctx.stroke();
    numberBeside(ctx, cx, cy, col, p.num); // 番号は隣
  }
  ctx.restore();
}

function numberInside(ctx: CanvasRenderingContext2D, cx: number, cy: number, col: string, num: number): void {
  ctx.fillStyle = col;
  ctx.font = "600 13px 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(num), cx, cy + 1);
}

/** アイコンの右上に番号を添える(暗い縁取りで可読性確保)。 */
function numberBeside(ctx: CanvasRenderingContext2D, cx: number, cy: number, col: string, num: number): void {
  const nx = cx + R * 0.95, ny = cy - R * 0.9;
  ctx.font = "700 13px 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(10,10,14,0.9)";
  ctx.strokeText(String(num), nx, ny);
  ctx.fillStyle = col;
  ctx.fillText(String(num), nx, ny);
}

function hexagon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 90); // 平頂ではなく尖頂
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}
