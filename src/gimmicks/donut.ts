import type { ShapeDef } from "./types";
import { withClip } from "./types";

/** ドーナツAoE。中心から inner..outer の環が危険(inner 内側が安置)。 */
export const donut: ShapeDef = {
  isHit: (p, { cx, cy, inner, outer }) => {
    const d = Math.hypot(p.x - Number(cx), p.y - Number(cy));
    return d >= Number(inner) && d <= Number(outer);
  },

  draw: (pt, { cx, cy, inner, outer }, style) =>
    withClip(pt, style, (ctx) => {
      const [px, py] = pt.local(Number(cx), Number(cy));
      const ri = Number(inner) * pt.scale;
      const ro = Number(outer) * pt.scale;
      ctx.beginPath();
      ctx.arc(px, py, ro, 0, Math.PI * 2);
      ctx.arc(px, py, ri, 0, Math.PI * 2, true);
      ctx.fill("evenodd");
      ctx.beginPath();
      ctx.arc(px, py, ri, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, ro, 0, Math.PI * 2);
      ctx.stroke();
    }),
};
