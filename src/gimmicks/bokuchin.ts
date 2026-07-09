import type { ShapeDef } from "./types";
import { line } from "./line";

/**
 * ありのままのボクチン: ケフカの位置(外周)から中心を通る直線範囲攻撃。
 * 帯の向きはケフカ軸(kefkaDir)、幅はステージ直径の1/3程度(width)。
 * 判定・描画は汎用 line に委譲。予兆時間(cast)は gimmicks.json 側で 0.5s。
 */
export const bokuchin: ShapeDef = {
  isHit: (p, params) => line.isHit(p, { angle: params.kefkaDir, width: params.width }),
  draw: (pt, params, style, info) =>
    line.draw(pt, { angle: params.kefkaDir, width: params.width }, style, info),
  onAppear: (fx, params) => {
    fx.ensureKefka(Number(params.kefkaDir));
    const kd = fx.kefkaDir();
    if (kd != null) params.kefkaDir = kd; // タイムラインの実ケフカ基準に線の向きを合わせる
    fx.spawnMarkedParty(); // 優先度マーカー付きでパーティを用意(散開なし)
  },
};
