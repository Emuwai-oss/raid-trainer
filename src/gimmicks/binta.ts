import type { ShapeDef } from "./types";

/**
 * びんびんビンタ(コントローラ)。判定・描画は自身では行わず(mode visual)、
 * onAppear で engine.startBinta を呼び、ケフカの腕上げ + 円/扇の時限攻撃(circle/fan
 * mechanic として動的生成)を仕込む。実際の予兆・着弾・判定は生成された各 mechanic が担う。
 */
export const binta: ShapeDef = {
  isHit: () => false, // 判定は生成された円/扇 mechanic 側
  draw: () => {}, // 描画も各 mechanic 側

  onAppear: (fx, params) => {
    fx.ensureKefka(Number(params.kefkaDir)); // 外周にケフカ(基準)
    // params.arm で固定可、無指定はランダム(左右どちらの腕を上げるか)
    const arm = params.arm === "left" || params.arm === "right"
      ? params.arm
      : (Math.random() < 0.5 ? "left" : "right");
    fx.startBinta(arm, params);
  },
};
