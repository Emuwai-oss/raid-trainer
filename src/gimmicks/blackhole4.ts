import type { Params, ShapeDef } from "./types";
import { angleToDir } from "../vec";

const CARD = [0, 90, 180, 270]; // 北・東・南・西
const APPEAR = 0.6; // テザー出現(=AI配置)の相対時刻

/**
 * 全ブラックホールの中心座標(ワールド)。角度は 0=北, 時計回り。
 * pattern 1: 中間=基本+22.5°, 最内周=基本。
 * pattern 2: 中間=基本-22.5°, 最内周=基本-45°(斜め4方向)。
 * 最外周は両パターン共通(東・南・西)。
 * さらに全体を rot(0/90/180/270)だけ回転(東西南北基準の4パターン)。
 */
function holes(params: Params): { x: number; y: number }[] {
  const p2 = Number(params.pattern) === 2;
  const rot = Number(params.rot);
  const midOff = (p2 ? -22.5 : 22.5) + rot;
  const innerOff = (p2 ? -45 : 0) + rot;
  const rings: { r: number; angles: number[] }[] = [
    { r: Number(params.outerR), angles: [90, 180, 270].map((a) => a + rot) },
    { r: Number(params.midR), angles: CARD.map((a) => a + midOff) },
    { r: Number(params.innerR), angles: CARD.map((a) => a + innerOff) },
  ];
  const out: { x: number; y: number }[] = [];
  for (const ring of rings) {
    for (const a of ring.angles) {
      const d = angleToDir(a);
      out.push({ x: d.x * ring.r, y: d.y * ring.r });
    }
  }
  return out;
}

/**
 * ブラックホールP4。黒円を設置し、P1同様の2フェーズ特殊処理でテザーを張る。
 * 1回目=東→ストップ1・南→ストップ2 の2本、1回目AoE後に west→ストップ2 の1本へ切替。
 * テザーAoE(各テザーの向きへの直線範囲攻撃)は fireDelay 後から
 * attackInterval 間隔で attackCount 回発火(判定はエンジンのテザー系が担当)。
 */
export const blackhole4: ShapeDef = {
  isHit: () => false, // 判定はテザーAoE(engine)側

  // 設置直後にAIを中央配置し、優先度付与、最外周3つからテザー、AoEを予約。
  assignAt: () => APPEAR,
  onAssign: (fx, params) => {
    fx.ensureKefka(Number(params.kefkaDir)); // 基準位置(タイムラインでは既出の基準を維持)
    fx.ensureParty(8); // 連戦時は最初のマーカーを維持
    // P4: 外周は東(hs[0])・南(hs[1])・西(hs[2])。欠け方向=北基準。
    // 1回目=東→ストップ1・南→ストップ2 の2本、2回目=西→ストップ2 の1本。
    const hs = holes(params);
    fx.setupP4(hs[0], hs[1], hs[2], Number(params.guideOffset), Number(params.guideRadius));
    fx.scheduleTetherAoE(
      Number(params.fireDelay),
      Number(params.attackInterval),
      Number(params.attackCount),
      Number(params.lineWidth),
    );
  },

  draw: (pt, params) => {
    const { ctx } = pt;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, pt.arenaPx, 0, Math.PI * 2);
    ctx.clip();
    const hr = Number(params.holeRadius) * pt.scale;
    for (const h of holes(params)) {
      const [px, py] = pt.local(h.x, h.y);
      ctx.beginPath();
      ctx.arc(px, py, hr, 0, Math.PI * 2);
      ctx.fillStyle = "#050507";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(150,140,205,0.85)";
      ctx.stroke();
    }
    ctx.restore();
  },
};
