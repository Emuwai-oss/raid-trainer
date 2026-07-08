import type { GimmickMode } from "./types";
import type { Engine, Mechanic } from "./engine";
import type { Painter, ShapeStyle } from "./gimmicks";
import { SHAPES } from "./gimmicks";
import { drawBand } from "./gimmicks/band";
import { angleToDir } from "./vec";
import { drawDiceMarker } from "./dicemarker";
import { drawPriorityMarker } from "./prioritymarker";
import { roleColor } from "./role";
import type { Role } from "./role";

const CARDINALS: { label: string; deg: number }[] = [
  { label: "北", deg: 0 },
  { label: "東", deg: 90 },
  { label: "南", deg: 180 },
  { label: "西", deg: 270 },
];

const MARK_COLORS = {
  red: { line: "#e5484d", fill: "rgba(229,72,77,0.25)" },
  yellow: { line: "#e6b800", fill: "rgba(245,197,24,0.22)" },
  blue: { line: "#4aa3ff", fill: "rgba(74,163,255,0.25)" },
  purple: { line: "#b072f0", fill: "rgba(176,114,240,0.26)" },
} as const;

/** FF14式ウェイマーカー。deg は 0=北, 時計回り。 */
const WAYMARKS: { label: string; deg: number; color: keyof typeof MARK_COLORS }[] = [
  { label: "A", deg: 0, color: "red" },
  { label: "2", deg: 45, color: "yellow" },
  { label: "B", deg: 90, color: "yellow" },
  { label: "3", deg: 135, color: "blue" },
  { label: "C", deg: 180, color: "blue" },
  { label: "4", deg: 225, color: "purple" },
  { label: "D", deg: 270, color: "purple" },
  { label: "1", deg: 315, color: "red" },
];

/** mode × phase ごとの塗り/線色。avoid=橙/赤、stand=シアン/緑。 */
const STYLES: Record<GimmickMode, { cast: ShapeStyle; boom: ShapeStyle }> = {
  avoid: {
    cast: { fill: "rgba(221,122,55,0.28)", stroke: "rgba(240,150,80,0.9)" },
    boom: { fill: "rgba(217,83,79,0.55)", stroke: "rgba(217,83,79,0.9)" },
  },
  stand: {
    cast: { fill: "rgba(56,189,180,0.22)", stroke: "rgba(90,215,205,0.9)" },
    boom: { fill: "rgba(84,209,138,0.5)", stroke: "rgba(84,209,138,0.9)" },
  },
  visual: {
    cast: { fill: "rgba(200,80,220,0.16)", stroke: "rgba(216,110,236,0.85)" },
    boom: { fill: "rgba(200,80,220,0.16)", stroke: "rgba(216,110,236,0.85)" },
  },
};

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private cx: number;
  private cy: number;
  private arenaPx: number;
  private scale: number;
  private painter: Painter;
  /** ピクミン無効モード: AI(味方)の表示を消す。攻撃範囲・判定はそのまま。 */
  hideAllies = false;

  constructor(private canvas: HTMLCanvasElement, private engine: Engine) {
    this.ctx = canvas.getContext("2d")!;
    this.cx = canvas.width / 2;
    this.cy = canvas.height / 2;
    this.arenaPx = Math.min(canvas.width, canvas.height) / 2 - 64;
    this.scale = this.arenaPx / engine.radius;
    this.painter = {
      ctx: this.ctx,
      scale: this.scale,
      arenaPx: this.arenaPx,
      local: (x, y) => this.local(x, y),
      clipArena: () => this.clipArena(),
    };
  }

  private cam(): number {
    return (this.engine.cameraAngle * Math.PI) / 180;
  }

  /** ワールド座標 → 回転グループ内のローカル座標(原点中心, y下向き)。 */
  private local(x: number, y: number): [number, number] {
    return [x * this.scale, -y * this.scale];
  }

  /** ワールド座標 → スクリーン座標(カメラ回転込み)。ラベル/HUD配置用。 */
  private screen(x: number, y: number): [number, number] {
    const c = Math.cos(this.cam());
    const s = Math.sin(this.cam());
    return [
      this.cx + (x * c - y * s) * this.scale,
      this.cy + (-(x * s) - y * c) * this.scale,
    ];
  }

  private clipArena(): void {
    this.ctx.beginPath();
    this.ctx.arc(0, 0, this.arenaPx, 0, Math.PI * 2);
    this.ctx.clip();
  }

  draw(): void {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // 盤面(アリーナ・ギミック)はカメラ角に合わせて丸ごと回転
    ctx.save();
    ctx.translate(this.cx, this.cy);
    ctx.rotate(-this.cam());
    this.drawArena();
    this.drawBoss();
    this.drawKefka();
    for (const m of this.engine.mechanics) {
      const { phase, progress } = this.engine.phaseOf(m);
      if (phase === "idle") continue;
      const style = STYLES[m.mode][phase === "cast" ? "cast" : "boom"];
      const info = { t: this.engine.tLoop - m.startAt, progress, phase };
      SHAPES[m.shape].draw(this.painter, m.params, style, info);
    }
    this.drawTethers();
    this.drawTetherAoE();
    ctx.restore();

    // 以下はスクリーン基準(位置はカメラに追従、文字は正立)
    this.drawWaymarks();
    if (!this.hideAllies) this.drawAllies();
    this.drawPlayer();
    this.drawCardinals();
    this.drawHud();
  }

  private drawArena(): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.arc(0, 0, this.arenaPx, 0, Math.PI * 2);
    ctx.fillStyle = "#202531";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#3a4150";
    ctx.stroke();

    // 8方向の目安線
    ctx.strokeStyle = "rgba(120,130,150,0.22)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      const d = angleToDir(i * 45);
      const [ex, ey] = this.local(d.x * this.engine.radius, d.y * this.engine.radius);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
  }

  private drawWaymarks(): void {
    const { ctx } = this;
    const rr = this.engine.radius * 0.75;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 16px 'Segoe UI', sans-serif";
    for (const w of WAYMARKS) {
      const col = MARK_COLORS[w.color];
      const d = angleToDir(w.deg);
      const [x, y] = this.screen(d.x * rr, d.y * rr);
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fillStyle = col.fill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = col.line;
      ctx.stroke();
      ctx.fillStyle = col.line;
      ctx.fillText(w.label, x, y);
    }
  }

  /** 中央ボス「カオス」+ ターゲットサークル(前方=facing を示す)。 */
  private drawBoss(): void {
    const { ctx, engine } = this;
    if (!engine.boss) return;
    const f = engine.boss.facing;
    const R = engine.radius * 0.25 * this.scale; // ターゲットサークル半径(≒ステージ1/4)
    const col = "#b5423a"; // ターゲットサークル色(赤茶)
    // 角度(度, 0=北CW)・半径(px)→ 回転グループ内ローカル座標(y下向き)
    const pAt = (deg: number, r: number): [number, number] => {
      const d = angleToDir(deg);
      return [d.x * r, -d.y * r];
    };

    ctx.save();
    // ターゲットサークル(二重リング)
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = col;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(181,66,58,0.55)";
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.9, 0, Math.PI * 2);
    ctx.stroke();

    // 前方インジケータ(facing 方向の矢)
    const tip = pAt(f, R * 1.2);
    const b1 = pAt(f - 11, R * 0.9);
    const b2 = pAt(f + 11, R * 0.9);
    ctx.beginPath();
    ctx.moveTo(...tip);
    ctx.lineTo(...b1);
    ctx.lineTo(...b2);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();

    // ボス本体(中央)
    const bodyR = 1.4 * this.scale;
    ctx.beginPath();
    ctx.arc(0, 0, bodyR, 0, Math.PI * 2);
    ctx.fillStyle = "#3a1a1c";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#c0574a";
    ctx.stroke();
    // 本体の向きティック(前方を明示)
    const [tx, ty] = pAt(f, bodyR);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(tx, ty);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#e8a99f";
    ctx.stroke();
    ctx.restore();
  }

  private drawKefka(): void {
    const { ctx, engine } = this;
    if (engine.kefkaDeg == null) return;
    const d = angleToDir(engine.kefkaDeg);
    const [x, y] = this.local(d.x * engine.radius, d.y * engine.radius);

    // 上げた腕インジケータ(内側から見て左=kefkaDeg-90 側 / 右=+90 側)
    if (engine.kefkaArm) {
      const sign = engine.kefkaArm === "left" ? -1 : 1;
      const arm = angleToDir(engine.kefkaDeg + sign * 90);
      const hx = x + arm.x * 22;
      const hy = y - arm.y * 22; // local は y 反転
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(hx, hy);
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#ffd94a";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(hx, hy, 6, 0, Math.PI * 2); // 手
      ctx.fillStyle = "#ffd94a";
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(x, y, 13, 0, Math.PI * 2);
    ctx.fillStyle = "#d762e8"; // ケフカ(基準位置)
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#f2f2f2";
    ctx.stroke();
  }

  private drawTetherAoE(): void {
    const { engine } = this;
    if (!engine.tetherAoE || engine.tLoop >= engine.tetherFlashUntil) return;
    const w = engine.tetherAoE.width;
    for (const b of engine.tetherLines) {
      drawBand(this.painter, STYLES.avoid.boom, b.ox, b.oy, b.ux, b.uy, w);
    }
  }

  private drawTethers(): void {
    const { ctx, engine } = this;
    for (const t of engine.tethers) {
      const tgt = engine.actorPos(t.targetIdx);
      const [sx, sy] = this.local(t.src.x, t.src.y);
      const [tx, ty] = this.local(tgt.x, tgt.y);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.lineWidth = 3;
      ctx.strokeStyle = t.targetIdx === 0 ? "#54d18a" : "#ffb347"; // 取り返し済=緑 / 未=橙
      ctx.stroke();
    }
  }

  private drawAllies(): void {
    const { ctx, engine } = this;
    for (const a of engine.allies) {
      const [px, py] = this.screen(a.pos.x, a.pos.y);
      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.fillStyle = a.role ? roleColor(a.role) : "#5b6472";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#0f1115";
      ctx.stroke();
      if (a.role) this.drawRoleLabel(px, py + 20, a.role);
      if (a.priority) drawPriorityMarker(ctx, px, py - 30, a.priority);
      else drawDiceMarker(ctx, px, py - 30, a.dice);
    }
  }

  private drawPlayer(): void {
    const { ctx, engine } = this;
    const [px, py] = this.screen(engine.player.x, engine.player.y);
    ctx.beginPath();
    ctx.arc(px, py, 11, 0, Math.PI * 2);
    ctx.fillStyle = roleColor(engine.playerRole);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#ffffff"; // 自機は白縁で強調
    ctx.stroke();

    this.drawRoleLabel(px, py + 22, engine.playerRole);

    // 頭上マーカー(優先度 or サイコロ)
    if (engine.playerPriority) {
      drawPriorityMarker(ctx, px, py - 34, engine.playerPriority);
    } else if (engine.playerDice != null) {
      drawDiceMarker(ctx, px, py - 34, engine.playerDice);
    }
  }

  /** アクター下部にロール名(MT/ST/H1…)を表示。 */
  private drawRoleLabel(px: number, py: number, role: Role): void {
    const { ctx } = this;
    ctx.font = "700 12px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(10,12,20,0.9)";
    ctx.strokeText(role, px, py);
    ctx.fillStyle = roleColor(role);
    ctx.fillText(role, px, py);
  }

  private drawCardinals(): void {
    const { ctx } = this;
    ctx.fillStyle = "#8a93a6";
    ctx.font = "14px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const r = this.engine.radius + 1.6;
    for (const c of CARDINALS) {
      const d = angleToDir(c.deg);
      const [lx, ly] = this.screen(d.x * r, d.y * r);
      ctx.fillText(c.label, lx, ly);
    }
  }

  private drawHud(): void {
    const { ctx, engine } = this;
    ctx.textBaseline = "top";

    // カウンター(右上)
    ctx.textAlign = "right";
    ctx.font = "14px 'Segoe UI', sans-serif";
    ctx.fillStyle = "#8a93a6";
    ctx.fillText(
      `成功 ${engine.successes} / 失敗 ${engine.fails} / 回 ${engine.loops}`,
      this.canvas.width - 16,
      16,
    );

    // カメラ方位(左下)
    ctx.textAlign = "left";
    ctx.fillStyle = "#8a93a6";
    ctx.fillText(`画面上 = ${headingLabel(engine.cameraAngle)}`, 16, this.canvas.height - 26);

    // 現在の詠唱(左上)
    const active = engine.mechanics
      .filter((m) => engine.phaseOf(m).phase === "cast")
      .sort((a, b) => a.detonateAt - b.detonateAt)[0];
    if (active) this.drawCastBar(active);

    // コール(中央上・基準/向き)
    this.drawCallout();

    // タイムラインのテキストバナー(画面中央やや上)
    this.drawBanner();

    // 判定フラッシュ(中央上)。停止中は結果を出し続ける。
    const lr = engine.lastResult;
    if (lr && (!engine.running || engine.now - lr.at < 1.0)) {
      ctx.textAlign = "center";
      ctx.font = "600 20px 'Segoe UI', sans-serif";
      ctx.fillStyle = lr.failed ? "#ff6b66" : "#54d18a";
      const verb = lr.failed
        ? lr.mode === "stand" ? "踏み外し" : "被弾"
        : lr.mode === "stand" ? "設置OK" : "回避";
      ctx.fillText(`${verb}: ${lr.name}`, this.cx, 20);
    }

    if (engine.paused) {
      ctx.textAlign = "center";
      ctx.font = "600 24px 'Segoe UI', sans-serif";
      ctx.fillStyle = "#e6e9ef";
      ctx.fillText("一時停止中", this.cx, this.cy - 8);
    } else if (!engine.running && !lr) {
      ctx.textAlign = "center";
      ctx.font = "600 20px 'Segoe UI', sans-serif";
      ctx.fillStyle = "#8a93a6";
      ctx.fillText("スタートで開始", this.cx, this.cy - 8);
    }
  }

  private drawBanner(): void {
    const b = this.engine.banner;
    if (!b || this.engine.tLoop >= b.until) return;
    const { ctx } = this;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 26px 'Segoe UI', sans-serif";
    const y = 96;
    const w = ctx.measureText(b.text).width + 40;
    ctx.fillStyle = "rgba(10,12,20,0.72)";
    ctx.fillRect(this.cx - w / 2, y - 22, w, 44);
    ctx.fillStyle = "#8fd6ff";
    ctx.fillText(b.text, this.cx, y);
    ctx.restore();
  }

  private drawCallout(): void {
    const c = this.engine.callout;
    if (!c) return;
    const deg = ((Math.round(c.baseDeg) % 360) + 360) % 360;
    const label = WAYMARKS.find((w) => w.deg === deg)?.label ?? "?";
    const dir = c.spreadCW ? "右" : "左";
    const { ctx } = this;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = "600 22px 'Segoe UI', sans-serif";
    ctx.fillStyle = "#ffd94a";
    ctx.fillText(`基準 ${label} ／ 向き ${dir}`, this.cx, 44);
  }

  private drawCastBar(m: Mechanic): void {
    const { ctx, engine } = this;
    const { progress } = engine.phaseOf(m);
    const x = 16, y = 16, w = 260, h = 8;
    const stand = m.mode === "stand";

    ctx.textAlign = "left";
    ctx.font = "14px 'Segoe UI', sans-serif";
    ctx.fillStyle = "#e6e9ef";
    ctx.fillText(stand ? `${m.name}(踏み)` : m.name, x, y);

    ctx.fillStyle = "#2c313d";
    ctx.fillRect(x, y + 22, w, h);
    ctx.fillStyle = stand ? "#4ad2be" : "#f0964f";
    ctx.fillRect(x, y + 22, w * progress, h);
  }
}

/** カメラ角(度)を「北+30°」のような読みやすい方位表記に。 */
function headingLabel(deg: number): string {
  const names = ["北", "東", "南", "西"];
  const nearest = ((Math.round(deg / 90) % 4) + 4) % 4;
  const base = names[nearest];
  let off = Math.round(deg - nearest * 90);
  if (off <= -180) off += 360;
  if (off > 180) off -= 360;
  if (off === 0) return base;
  return `${base}${off > 0 ? "+" : "−"}${Math.abs(off)}°`;
}
