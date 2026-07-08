import type { ShapeDef } from "./types";
import { circle } from "./circle";
import { donut } from "./donut";
import { fan } from "./fan";
import { line } from "./line";
import { cross } from "./cross";
import { half } from "./half";
import { blaster } from "./blaster";
import { dice } from "./dice";
import { blackhole } from "./blackhole";
import { blackhole1 } from "./blackhole1";
import { blackhole3 } from "./blackhole3";
import { blackhole4 } from "./blackhole4";

/** shape 名 → 実装。新ギミックはここに1行追加するだけで使える。 */
export const SHAPES: Record<string, ShapeDef> = {
  circle,
  donut,
  fan,
  line,
  cross,
  half,
  blaster,
  dice,
  blackhole,
  blackhole1,
  blackhole3,
  blackhole4,
};

export type { ShapeDef, Painter, Params, ShapeStyle, Effects, DrawInfo, LockCtx } from "./types";
