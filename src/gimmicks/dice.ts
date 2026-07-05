import type { ShapeDef } from "./types";

/**
 * サイコロ(数字)マーカー付与。攻撃判定・盤面描画はなく、
 * 出現時に自キャラへランダムな 1..faces の値を付与するだけ。
 * マーカー自体は自キャラの頭上に renderer が描画する。
 */
export const dice: ShapeDef = {
  isHit: () => false,
  draw: () => {},
  onAppear: (fx, params) => {
    const faces = Number(params.faces ?? 8);
    fx.assignDice(1 + Math.floor(Math.random() * faces));
  },
};
