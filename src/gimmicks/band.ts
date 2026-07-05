import type { Painter, ShapeStyle } from "./types";
import { withClip } from "./types";
import { angleTo } from "../vec";

/** 起点 (ox,oy)・単位向き (ux,uy) の帯。 */
export interface Band {
  ox: number;
  oy: number;
  ux: number;
  uy: number;
}

/** 点 (px,py) が起点から前方へ伸びる幅 width の帯の内側か。 */
export function inBand(px: number, py: number, b: Band, width: number): boolean {
  const vx = px - b.ox, vy = py - b.oy;
  const along = vx * b.ux + vy * b.uy;
  const perp = Math.abs(vx * b.uy - vy * b.ux);
  return along >= 0 && perp <= width / 2;
}

/** 起点 (ox,oy) から向き (ux,uy) 単位ベクトルへ伸びる帯を描く。 */
export function drawBand(
  pt: Painter, style: ShapeStyle,
  ox: number, oy: number, ux: number, uy: number, width: number,
): void {
  const [olx, oly] = pt.local(ox, oy);
  const bearing = angleTo({ x: ux, y: uy });
  withClip(pt, style, (ctx) => {
    const half = (width / 2) * pt.scale;
    const long = pt.arenaPx * 2.2;
    ctx.save();
    ctx.translate(olx, oly);
    ctx.rotate((bearing * Math.PI) / 180);
    ctx.beginPath();
    ctx.rect(-half, -long, half * 2, long); // 起点から前方へ
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  });
}
