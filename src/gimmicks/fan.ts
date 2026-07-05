import type { ShapeDef } from "./types";
import { withClip } from "./types";
import { angleDelta, angleTo } from "../vec";

/** 扇形AoE。中心方向 angle(度)、開き角 spread(度)、射程 radius。 */
export const fan: ShapeDef = {
  isHit: (p, { angle, spread, radius }) => {
    if (Math.hypot(p.x, p.y) > Number(radius)) return false;
    return Math.abs(angleDelta(angleTo(p), Number(angle))) <= Number(spread) / 2;
  },

  draw: (pt, { angle, spread, radius }, style) =>
    withClip(pt, style, (ctx) => {
      const R = Number(radius) * pt.scale;
      const hs = ((Number(spread) / 2) * Math.PI) / 180;
      ctx.save();
      ctx.rotate((Number(angle) * Math.PI) / 180);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, -Math.PI / 2 - hs, -Math.PI / 2 + hs);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }),
};
