import type { ShapeDef } from "./types";
import { withClip } from "./types";
import { perpDist } from "../vec";

/** 直線AoE。中心を通る方向 angle(度)、幅 width の帯。 */
export const line: ShapeDef = {
  isHit: (p, { angle, width }) => perpDist(p, Number(angle)) <= Number(width) / 2,

  draw: (pt, { angle, width }, style) =>
    withClip(pt, style, (ctx) => {
      const half = (Number(width) / 2) * pt.scale;
      const long = pt.arenaPx * 1.5;
      ctx.save();
      ctx.rotate((Number(angle) * Math.PI) / 180);
      ctx.beginPath();
      ctx.rect(-half, -long, half * 2, long * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }),
};
