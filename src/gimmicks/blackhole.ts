import type { Params, ShapeDef } from "./types";
import { drawBand, inBand } from "./band";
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

/** 発動時にスナップショットした AoE 帯(l{i}ox.. で保存)を読み出す。 */
function firedLines(params: Params): { ox: number; oy: number; ux: number; uy: number }[] {
  const n = "lineCount" in params ? Number(params.lineCount) : 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      ox: Number(params[`l${i}ox`]), oy: Number(params[`l${i}oy`]),
      ux: Number(params[`l${i}ux`]), uy: Number(params[`l${i}uy`]),
    });
  }
  return out;
}

/**
 * ブラックホールP2(線取りギミック)。黒円を設置しテザーを張り、
 * 一定時間後に各テザーの向き(発生源→対象)へ直線範囲攻撃。
 * 失敗判定 = その直線を2本以上踏んでいる場合。
 */
export const blackhole: ShapeDef = {
  isHit: (p, params) => {
    const w = Number(params.lineWidth);
    let hits = 0;
    for (const b of firedLines(params)) {
      if (inBand(p.x, p.y, b, w)) hits++;
    }
    return hits >= 2;
  },

  // 設置直後にAIを中央配置し、最外周3つからテザーを張る。
  assignAt: () => APPEAR,
  onAssign: (fx, params) => {
    fx.spawnAlliesAtCenter(8);
    fx.spawnTethers(holes(params).slice(0, 3)); // 最外周の3つ
  },

  // テザー出現から fireDelay 秒後に、各テザーの向きへ直線範囲攻撃を確定。
  lockAt: (params) => APPEAR + Number(params.fireDelay),
  onLock: (params, ctx) => {
    ctx.tethers.forEach((t, i) => {
      const tgt = ctx.actorPos(t.targetIdx);
      let ux = tgt.x - t.src.x, uy = tgt.y - t.src.y;
      const L = Math.hypot(ux, uy) || 1;
      params[`l${i}ox`] = t.src.x; params[`l${i}oy`] = t.src.y;
      params[`l${i}ux`] = ux / L; params[`l${i}uy`] = uy / L;
    });
    params.lineCount = ctx.tethers.length;
    ctx.tethers.length = 0; // テザー表示を消し、AoEへ
  },

  draw: (pt, params, style) => {
    const { ctx } = pt;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, pt.arenaPx, 0, Math.PI * 2);
    ctx.clip();
    // 発動後: 直線範囲攻撃(赤)
    const w = Number(params.lineWidth);
    for (const b of firedLines(params)) {
      drawBand(pt, style, b.ox, b.oy, b.ux, b.uy, w);
    }
    // ブラックホール本体(常時・黒)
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
