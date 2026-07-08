import type { ShapeDef } from "./types";
import { withClip } from "./types";
import { angleToDir } from "../vec";

/**
 * ダミング: カオスが 4.5s 詠唱後、向き(params.angle=詠唱開始時のfacingで固定)基準に
 * 前方180°の半面全面攻撃。予兆なし(詠唱中は範囲を描かず、着弾時のみ表示)。
 * onAppear で engine.startDamming が向きホールド+facingを params.angle に固定する。
 */
export const damming: ShapeDef = {
  // 前方半面 = facing 方向との内積 >= 0(前方180°)。
  isHit: (p, { angle }) => {
    const d = angleToDir(Number(angle));
    return p.x * d.x + p.y * d.y >= 0;
  },

  draw: (pt, { angle }, style, info) => {
    if (info.phase !== "detonate") return; // 予兆なし: 着弾時のみ描画
    withClip(pt, style, (ctx) => {
      const R = pt.arenaPx;
      ctx.save();
      ctx.rotate((Number(angle) * Math.PI) / 180); // 回転後の上(-y)= facing 方向
      ctx.fillRect(-R, -R, R * 2, R); // 前方(上)半面
      ctx.strokeRect(-R, -R, R * 2, R);
      ctx.restore();
    });
  },

  onAppear: (fx, params) => { fx.startDamming(params); },
};
