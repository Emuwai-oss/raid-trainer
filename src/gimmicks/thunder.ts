import type { ShapeDef } from "./types";
import { circle } from "./circle";

/**
 * サンダガの雷円(即着弾)。判定・描画は circle に委譲(cx,cy,r)。
 * 中心は着弾直前(onLock, lockAt=0)に「フィールド中心へ最も近いアクター」で確定する。
 */
export const thunder: ShapeDef = {
  isHit: circle.isHit,
  draw: circle.draw,
  lockAt: () => 0, // startAt(=detonateAt, 即着弾)で確定 = 着弾直前
  onLock: (params, ctx) => {
    const c = ctx.closestToCenter();
    params.cx = c.x;
    params.cy = c.y;
  },
};
