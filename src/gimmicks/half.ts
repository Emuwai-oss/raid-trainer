import type { ShapeDef } from "./types";
import { withClip } from "./types";

/** 半面AoE。side(E/W/N/S)側が危険。 */
export const half: ShapeDef = {
  isHit: (p, { side }) => {
    if (side === "E") return p.x > 0;
    if (side === "W") return p.x < 0;
    if (side === "N") return p.y > 0;
    return p.y < 0; // "S"
  },

  draw: (pt, { side }, style) =>
    withClip(pt, style, (ctx) => {
      const R = pt.arenaPx;
      // ローカル座標: 東=+x, 北=-y。
      let x = -R, y = -R, w = R * 2, h = R * 2;
      if (side === "E") { x = 0; w = R; }
      else if (side === "W") { w = R; }
      else if (side === "N") { h = R; }
      else { y = 0; h = R; } // S
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    }),
};
