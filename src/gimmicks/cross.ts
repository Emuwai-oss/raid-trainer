import type { ShapeDef } from "./types";
import { withClip } from "./types";
import { perpDist } from "../vec";

/** 十字AoE。方向 angle と angle+90 の2本の帯(幅 width)。 */
export const cross: ShapeDef = {
  isHit: (p, { angle, width }) => {
    const half = Number(width) / 2;
    return perpDist(p, Number(angle)) <= half || perpDist(p, Number(angle) + 90) <= half;
  },

  draw: (pt, { angle, width }, style) =>
    withClip(pt, style, (ctx) => {
      const half = (Number(width) / 2) * pt.scale;
      const long = pt.arenaPx * 1.5;
      for (const a of [Number(angle), Number(angle) + 90]) {
        ctx.save();
        ctx.rotate((a * Math.PI) / 180);
        ctx.beginPath();
        ctx.rect(-half, -long, half * 2, long * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }),
};
