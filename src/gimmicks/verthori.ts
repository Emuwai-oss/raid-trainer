import type { ShapeDef } from "./types";

/**
 * ヴァーホリ(コントローラ)。判定・描画は自身では行わず(mode visual)、
 * onAppear で engine.startVertHori を呼び、カオスの向き固定 + 縦/横ランダムの
 * 前後・左右90°扇2連(bowtie mechanic として動的生成)を仕込む。
 */
export const verthori: ShapeDef = {
  isHit: () => false,
  draw: () => {},
  onAppear: (fx, params) => { fx.startVertHori(params); },
};
