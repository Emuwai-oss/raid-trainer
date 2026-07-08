import type { ShapeDef } from "./types";
import { fan } from "./fan";
import { angleTo } from "../vec";

/**
 * びんびんビンタの扇。判定・描画は汎用 fan に委譲。
 * 予兆なし即着弾(startAt==detonateAt)で、向きは着弾直前(onLock, lockAt=0)に
 * 対象アクター(params.targetIdx)の現在位置で確定する。
 */
export const bintafan: ShapeDef = {
  isHit: fan.isHit,
  draw: fan.draw,
  lockAt: () => 0, // startAt(=detonateAt)で確定 = 着弾直前
  onLock: (params, ctx) => {
    params.angle = angleTo(ctx.actorPos(Number(params.targetIdx)));
  },
};
