import type { ShapeDef } from "./types";
import type { Band } from "./band";
import { drawBand, inBand } from "./band";
import { angleToDir } from "../vec";

const KEFKA = "#d762e8"; // 幻影(発生源)マーカー色
const HEAD = "#f7c8fb"; // 飛翔中の弾頭色
const PROJ_GLOW = "rgba(200,80,220,0.16)";
const PROJ_MID = "rgba(216,110,236,0.85)";
const SPREAD_EDGE = 0.95; // 散開先の半径係数(engine.SPREAD_EDGE と一致させる)

/** サイコロ値 → 担当ケフカ番号(1始まり)。1↔1, 8↔2, 7↔3, …, 2↔8。 */
function kefkaOf(dice: number): number {
  return dice === 1 ? 1 : 10 - dice;
}

/** 幻影が出そろって着弾するまでの時間。 */
function phantomEnd(count: number, interval: number, travel: number): number {
  return (count - 1) * interval + travel;
}

/** サイコロ n の散開先の方位角(度)。 */
function spreadAngle(n: number, dir: number, step: number): number {
  const spreadStep = -step;
  return dir + 180 + spreadStep / 2 + (n - 1) * spreadStep;
}

/** AI(自分以外の各サイコロ)の直線集合 = 担当ケフカ → そのサイコロの散開位置。 */
function aiLineSet(params: { [k: string]: number | string }, R: number): Band[] {
  const count = Number(params.count);
  const dice = Number(params.myDice);
  const dir = Number(params.dir);
  const step = Number(params.step);
  const rEdge = R * SPREAD_EDGE;
  const out: Band[] = [];
  for (let dv = 1; dv <= count; dv++) {
    if (dv === dice) continue;
    const o = angleToDir(dir + (kefkaOf(dv) - 1) * step);
    const ox = o.x * R, oy = o.y * R;
    const t = angleToDir(spreadAngle(dv, dir, step));
    let ux = t.x * rEdge - ox, uy = t.y * rEdge - oy;
    const L = Math.hypot(ux, uy);
    if (L < 1e-4) continue;
    out.push({ ox, oy, ux: ux / L, uy: uy / L });
  }
  return out;
}

/**
 * アルテマブラスター。
 * ①ランダム方向 dir から時計/反時計(step)に幻影が順次出現し対面へ飛翔(演出)。
 *   出現時に自キャラへ 1..count のサイコロを付与。
 * ②幻影が出そろった後、自分のサイコロに対応するケフカが自分へ直線範囲攻撃。
 *   直線 = そのケフカの位置を通る軸(直径)。発動時に線上なら被弾。
 */
export const blaster: ShapeDef = {
  // 全8本のうち自機が踏んでいる本数を数え、2本以上重なりを踏んだら失敗。
  // 自線は自機を狙うため必ず1本は踏む。
  isHit: (p, params) => {
    const width = Number(params.lineWidth);
    let n = 0;
    if ("radius" in params) {
      for (const b of aiLineSet(params, Number(params.radius))) {
        if (inBand(p.x, p.y, b, width)) n++;
      }
    }
    if ("ux" in params) {
      const self: Band = { ox: Number(params.ox), oy: Number(params.oy), ux: Number(params.ux), uy: Number(params.uy) };
      if (inBand(p.x, p.y, self, width)) n++;
    }
    return n >= 2;
  },

  // 2体目の幻影が対面に到達したあたり(interval + travel)で基準・向きをコール。
  callAt: (params) => Number(params.interval) + Number(params.travel),

  onCall: (fx, params) => {
    const baseDeg = Number(params.dir) + 180; // 1体目の対面
    const spreadCW = Number(params.step) < 0; // 散開はケフカ回転と逆
    fx.setCallout(baseDeg, spreadCW);
  },

  // assignOn 体目のケフカ出現時にサイコロ確定+散開開始。
  assignAt: (params) => (Number(params.assignOn) - 1) * Number(params.interval),

  onAssign: (fx, params) => {
    const count = Number(params.count);
    const step = Number(params.step);
    // 基準=1体目ケフカの対面, 散開はケフカ回転と逆, 開始は基準から±22.5°。
    const base = Number(params.dir) + 180;
    const spreadStep = -step;
    const startAng = base + spreadStep / 2;
    const selfDice = fx.setupParty(count, (dice) => startAng + (dice - 1) * spreadStep);
    params.myDice = selfDice; // 判定・描画で参照
  },

  // 幻影が出そろった後、担当ケフカから自機への向きを固定(スナップショット)。
  lockAt: (params) => {
    const count = Number(params.count);
    const interval = Number(params.interval);
    const travel = Number(params.travel);
    return phantomEnd(count, interval, travel) + Number(params.lineDelay);
  },

  onLock: (params, ctx) => {
    const dice = Number(params.myDice);
    if (!dice) return;
    const kAngle = Number(params.dir) + (kefkaOf(dice) - 1) * Number(params.step);
    const o = angleToDir(kAngle);
    const ox = o.x * ctx.radius, oy = o.y * ctx.radius; // 担当ケフカ(外周)の位置
    let ux = ctx.player.x - ox, uy = ctx.player.y - oy;
    const L = Math.hypot(ux, uy);
    if (L < 1e-4) { ux = -o.x; uy = -o.y; } // 退避: 中心向き
    else { ux /= L; uy /= L; }
    params.ox = ox; params.oy = oy; params.ux = ux; params.uy = uy;
    params.radius = ctx.radius; // AI線の判定に使う
  },

  draw: (pt, params, style, info) => {
    const start = Number(params.dir);
    const step = Number(params.step);
    const interval = Number(params.interval);
    const travel = Number(params.travel);
    const count = Number(params.count);
    const dice = Number(params.myDice);
    const lineDelay = Number(params.lineDelay);
    const lineWidth = Number(params.lineWidth);

    const rUnits = pt.arenaPx / pt.scale;
    const pEnd = phantomEnd(count, interval, travel);
    const lineStart = pEnd + lineDelay;
    const inLinePhase = info.t >= lineStart && dice > 0;
    const pairedIdx = dice > 0 ? kefkaOf(dice) - 1 : -1;

    const shown = Math.min(count, Math.floor(info.t / interval) + 1);

    // ── ① 幻影の飛翔(直線は残さない)──
    if (!inLinePhase) {
      const { ctx } = pt;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, pt.arenaPx, 0, Math.PI * 2);
      ctx.clip();
      for (let i = 0; i < shown; i++) {
        const frac = Math.min(1, Math.max(0, (info.t - i * interval) / travel));
        if (frac >= 1) continue;
        const d = angleToDir(start + i * step);
        const [hx, hy] = pt.local(d.x * rUnits * (1 - 2 * frac), d.y * rUnits * (1 - 2 * frac));
        ctx.fillStyle = PROJ_GLOW;
        ctx.beginPath(); ctx.arc(hx, hy, 13, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = PROJ_MID;
        ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = HEAD;
        ctx.beginPath(); ctx.arc(hx, hy, 5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // ── ② 各ケフカ → 各メンバーへの直線範囲攻撃(予兆なし・即着弾の一瞬)──
    if (inLinePhase) {
      for (const b of aiLineSet(params, rUnits)) {
        drawBand(pt, style, b.ox, b.oy, b.ux, b.uy, lineWidth);
      }
      // 自分の直線 = ロックした「担当ケフカ → 自機」の狙い。
      if ("ux" in params) {
        drawBand(pt, style, Number(params.ox), Number(params.oy), Number(params.ux), Number(params.uy), lineWidth);
      }
    }

    // ── ケフカの幻影(発生源)マーカー。担当ケフカは強調 ──
    const { ctx } = pt;
    ctx.save();
    ctx.strokeStyle = "#f2f2f2";
    ctx.lineWidth = 1.5;
    for (let i = 0; i < shown; i++) {
      const d = angleToDir(start + i * step);
      const [x, y] = pt.local(d.x * rUnits, d.y * rUnits);
      const highlight = inLinePhase && i === pairedIdx;
      ctx.fillStyle = highlight ? "#ffffff" : KEFKA;
      ctx.beginPath();
      ctx.arc(x, y, highlight ? 12 : 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  },
};
