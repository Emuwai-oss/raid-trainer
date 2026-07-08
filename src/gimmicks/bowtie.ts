import type { ShapeDef, Painter } from "./types";
import { withClip } from "./types";
import { angleTo, angleDelta } from "../vec";

/** axis 方向と axis+180 の2つの90°扇(前後 or 左右の"90°ずつ")を描く。 */
function drawWedges(pt: Painter, axis: number): void {
  const { ctx } = pt;
  const R = pt.arenaPx;
  const hs = Math.PI / 4; // ±45°
  ctx.save();
  ctx.rotate((axis * Math.PI) / 180); // 回転後の上(-y)= axis 方向
  for (const base of [-Math.PI / 2, Math.PI / 2]) { // 前(上)・後(下)
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, R, base - hs, base + hs);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 蝶ネクタイ型AoE: axis / axis+180 の90°扇ずつ。
 * telegraph=1 の攻撃だけ詠唱中に予兆を出す(薄い紫・境界ぼかし)。着弾時は通常の赤で描画。
 */
export const bowtie: ShapeDef = {
  isHit: (p, { axis }) => {
    const d = Math.abs(angleDelta(angleTo(p), Number(axis)));
    return d <= 45 || d >= 135;
  },

  draw: (pt, { axis, telegraph }, style, info) => {
    const { ctx } = pt;
    if (info.phase === "cast") {
      if (!Number(telegraph)) return; // 予兆を出すのは初回(telegraph)のみ
      // 初回予兆: 普段のオレンジより見づらい薄紫、境界をぼかす。
      ctx.save();
      pt.clipArena();
      ctx.filter = "blur(7px)";
      ctx.fillStyle = "rgba(150,110,205,0.16)";
      ctx.strokeStyle = "rgba(172,138,226,0.30)";
      ctx.lineWidth = 2;
      drawWedges(pt, Number(axis));
      ctx.restore();
      return;
    }
    // 着弾: 通常スタイル(赤)。
    withClip(pt, style, () => drawWedges(pt, Number(axis)));
  },
};
