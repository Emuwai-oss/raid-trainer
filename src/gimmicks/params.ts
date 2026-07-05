import type { Params } from "./types";

const RAND_RE = /^\$rand\((.*)\)$/;

/** "$rand(a,b,c)" を1つ選ぶ。数値に見える候補は number へ寄せる。 */
function resolveValue(v: number | string): number | string {
  if (typeof v !== "string") return v;
  const m = v.match(RAND_RE);
  if (!m) return v;
  const opts = m[1].split(",").map((s) => s.trim());
  const pick = opts[Math.floor(Math.random() * opts.length)];
  const n = Number(pick);
  return pick !== "" && !Number.isNaN(n) ? n : pick;
}

/** params 全体の $rand を解決する。 */
export function resolveParams(raw: Params): Params {
  const out: Params = {};
  for (const key of Object.keys(raw)) out[key] = resolveValue(raw[key]);
  return out;
}
