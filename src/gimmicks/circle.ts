import type { ShapeDef } from "./types";
import { withClip } from "./types";

/** 円形AoE。中心 (cx,cy) 半径 r。 */
export const circle: ShapeDef = {
  isHit: (p, { cx, cy, r }) =>
    Math.hypot(p.x - Number(cx), p.y - Number(cy)) <= Number(r),

  draw: (pt, { cx, cy, r }, style) =>
    withClip(pt, style, (ctx) => {
      const [px, py] = pt.local(Number(cx), Number(cy));
      ctx.beginPath();
      ctx.arc(px, py, Number(r) * pt.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }),
};
