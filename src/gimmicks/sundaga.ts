import type { ShapeDef } from "./types";

/**
 * サンダガ(コントローラ)。判定・描画は自身では行わず(mode visual)、
 * onAppear で engine.startThunder を呼び、AI散開/MTベイト/雷円2発/MT↔ST交代を仕込む。
 */
export const sundaga: ShapeDef = {
  isHit: () => false,
  draw: () => {},
  onAppear: (fx) => { fx.startThunder(); },
};
