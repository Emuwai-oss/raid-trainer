import type { Vec2 } from "./types";

export const len = (v: Vec2): number => Math.hypot(v.x, v.y);

export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export function clampToCircle(v: Vec2, radius: number): Vec2 {
  const l = len(v);
  if (l <= radius) return v;
  const k = radius / l;
  return { x: v.x * k, y: v.y * k };
}

/** 角度(度, 0=北, 時計回り)を単位ベクトルへ。北=+y, 東=+x。 */
export function angleToDir(deg: number): Vec2 {
  const r = (deg * Math.PI) / 180;
  return { x: Math.sin(r), y: Math.cos(r) };
}

/** 位置の方位角(度, 0=北, 時計回り)。 */
export function angleTo(p: Vec2): number {
  return (Math.atan2(p.x, p.y) * 180) / Math.PI;
}

/** a-b を [-180, 180] に正規化した最小角度差。 */
export function angleDelta(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/** 原点を通る方向 deg の直線への垂直距離。 */
export function perpDist(p: Vec2, deg: number): number {
  const d = angleToDir(deg);
  return Math.abs(p.x * d.y - p.y * d.x);
}
