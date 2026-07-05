import type { Vec2 } from "./types";

/** キー状態を保持する。移動=WASD、カメラ=矢印左右。特殊キーは onKey で通知。 */
export class Input {
  private down = new Set<string>();

  constructor(onKey?: (key: string) => void) {
    window.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (PREVENT_KEYS.has(k)) e.preventDefault();
      this.down.add(k);
      if (!e.repeat && onKey) onKey(k);
    });
    window.addEventListener("keyup", (e) => this.down.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => this.down.clear());
  }

  /** 正規化済みの移動入力(x=右, y=画面上向き)。カメラ相対で解釈される。 */
  axis(): Vec2 {
    let x = 0;
    let y = 0;
    if (this.down.has("d")) x += 1;
    if (this.down.has("a")) x -= 1;
    if (this.down.has("w")) y += 1;
    if (this.down.has("s")) y -= 1;
    const l = Math.hypot(x, y);
    return l > 1 ? { x: x / l, y: y / l } : { x, y };
  }

  /** カメラ回転入力。右矢印=+1(右回し), 左矢印=-1。 */
  cameraAxis(): number {
    let a = 0;
    if (this.down.has("arrowright")) a += 1;
    if (this.down.has("arrowleft")) a -= 1;
    return a;
  }
}

const PREVENT_KEYS = new Set([
  "w", "a", "s", "d", " ",
  "arrowup", "arrowdown", "arrowleft", "arrowright",
]);
