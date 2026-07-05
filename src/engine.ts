import type { GimmickLibrary, GimmickMode, SequenceStep, Vec2 } from "./types";
import type { Effects, Params } from "./gimmicks";
import { SHAPES } from "./gimmicks";
import { resolveParams } from "./gimmicks/params";
import { angleToDir, clampToCircle } from "./vec";
import { Input } from "./input";

const PLAYER_SPEED = 7; // units/sec(FF14の走り速度に近い目安)
const CAMERA_KEY_SPEED = 100; // deg/sec(矢印キーでの回転速度)
const SPREAD_EDGE = 0.95; // 散開先の半径(外周ギリギリ)= radius * これ

/** AI(自キャラ以外の7人)。dice を持ち target へ移動する。 */
export interface Ally {
  pos: Vec2;
  dice: number;
  target: Vec2;
}

/** テザー(線)。発生源から対象アクター(0=自機, 1..=allies)へ伸びる。 */
export interface Tether {
  src: Vec2;
  targetIdx: number;
  taken: boolean;
}

const TETHER_GRAB = 1.5; // ビームにこの距離まで近づくと取り返し

/** 点 p から線分 a-b への最短距離。 */
function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x, aby = b.y - a.y;
  const ab2 = abx * abx + aby * aby;
  let t = ab2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby) / ab2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}

export type Phase = "cast" | "detonate" | "idle";

/** ループごとに $rand 解決した、実行中のギミック1件。 */
export interface Mechanic {
  name: string;
  shape: string;
  mode: GimmickMode;
  params: Params;
  startAt: number;
  detonateAt: number;
  appeared: boolean;
  assigned: boolean;
  called: boolean;
  locked: boolean;
  judged: boolean;
}

export interface LastResult {
  name: string;
  failed: boolean;
  mode: GimmickMode;
  at: number; // engine.now(秒)
}

export class Engine {
  readonly radius: number;
  readonly library: GimmickLibrary;
  player: Vec2 = { x: 0, y: 0 };
  now = 0; // 単調増加の経過時間(フラッシュ演出用)
  tLoop = 0; // ループ内経過時間
  loopLength = 0;
  loops = 0;
  successes = 0;
  fails = 0;
  paused = false;
  /** ギミック実行中か。false=停止(開始待ち/完了)。 */
  running = false;
  /** 画面の上に来ているワールド方向(度, 0=北, 時計回り)。無段階。 */
  cameraAngle = 0;
  contentName = "";
  /** 自キャラのサイコロ(数字)マーカー。未付与は null。 */
  playerDice: number | null = null;
  /** AI7人。 */
  allies: Ally[] = [];
  /** テザー(線)。 */
  tethers: Tether[] = [];
  /** 画面コール(基準方向・散開が時計回りか)。未表示は null。 */
  callout: { baseDeg: number; spreadCW: boolean } | null = null;
  lastResult: LastResult | null = null;
  mechanics: Mechanic[] = [];

  private steps: SequenceStep[] = [];
  private startPos: Vec2 = { x: 0, y: 0 };
  private readonly effects: Effects;

  constructor(radius: number, library: GimmickLibrary) {
    this.radius = radius;
    this.library = library;
    this.effects = {
      assignDice: (v) => { this.playerDice = v; },
      setupParty: (count, angleOf) => this.setupParty(count, angleOf),
      setCallout: (baseDeg, spreadCW) => { this.callout = { baseDeg, spreadCW }; },
      spawnAlliesAtCenter: (count) => {
        this.allies = Array.from({ length: Math.max(0, count - 1) }, () => ({
          pos: { x: 0, y: 0 }, dice: 0, target: { x: 0, y: 0 },
        }));
      },
      spawnTethers: (sources) => {
        const n = this.allies.length + 1; // 総キャラ数(自機+AI)
        const idxs = shuffle(Array.from({ length: n }, (_, i) => i));
        this.tethers = sources.map((s, i) => {
          const idx = idxs[i % n];
          return { src: { x: s.x, y: s.y }, targetIdx: idx, taken: idx === 0 };
        });
      },
    };
  }

  /** アクターの現在位置。idx 0=自機, 1..=allies。 */
  actorPos(idx: number): Vec2 {
    return idx === 0 ? this.player : (this.allies[idx - 1]?.pos ?? this.player);
  }

  /** 自+AI7人へ 1..count を重複なく割当し、散開先を設定。自キャラのサイコロ値を返す。 */
  private setupParty(count: number, angleOf: (dice: number) => number): number {
    const order = shuffle(Array.from({ length: count }, (_, i) => i + 1));
    const rr = this.radius * SPREAD_EDGE;
    const place = (d: number): Vec2 => {
      const dir = angleToDir(angleOf(d));
      return { x: dir.x * rr, y: dir.y * rr };
    };
    const selfDice = order[0];
    this.playerDice = selfDice;
    this.allies = order.slice(1).map((d) => ({ dice: d, target: place(d), pos: { x: 0, y: 0 } }));
    return selfDice;
  }

  /** 再生するコンテンツ(タイムラインでも単発ギミックでも)を差し替える。 */
  setContent(name: string, steps: SequenceStep[], loopCooldown: number, startPos: Vec2): void {
    this.contentName = name;
    this.steps = steps;
    this.startPos = { ...startPos };
    const end = Math.max(0, ...steps.map((s) => s.at + this.library[s.gimmick].cast));
    this.loopLength = end + loopCooldown;
    this.resetStats();
  }

  /** ループ開始時に $rand を振り直し、判定フラグをクリアする。 */
  private buildLoop(): void {
    this.playerDice = null; // ループ開始でマーカーをクリア
    this.allies = [];
    this.tethers = [];
    this.callout = null;
    this.mechanics = this.steps.map((s) => {
      const def = this.library[s.gimmick];
      return {
        name: s.gimmick,
        shape: def.shape,
        mode: def.mode ?? "avoid",
        params: resolveParams(def.params),
        startAt: s.at,
        detonateAt: s.at + def.cast,
        appeared: false,
        assigned: false,
        called: false,
        locked: false,
        judged: false,
      };
    });
  }

  togglePause(): void {
    this.paused = !this.paused;
  }

  /** ギミックを最初から開始する(乱数振り直し)。成否タリーは維持。 */
  start(): void {
    this.tLoop = 0;
    this.player = { ...this.startPos };
    this.lastResult = null;
    this.buildLoop();
    this.running = true;
  }

  /** カメラを右方向(時計回りに視点を振る)へ deg 度回す。負で逆回転。 */
  rotateCameraRight(deg: number): void {
    if (!deg) return;
    let a = (this.cameraAngle - deg) % 360;
    if (a < 0) a += 360;
    this.cameraAngle = a;
  }

  resetStats(): void {
    this.successes = 0;
    this.fails = 0;
    this.loops = 0;
    this.lastResult = null;
    this.tLoop = 0;
    this.running = false;
    this.player = { ...this.startPos };
    this.buildLoop();
  }

  update(dt: number, input: Input): void {
    this.now += dt;

    // カメラ回転(矢印キー)。停止/一時停止中も視点は動かせる。
    this.rotateCameraRight(input.cameraAxis() * CAMERA_KEY_SPEED * dt);

    if (this.paused || !this.running) return;

    // 自機移動(カメラ相対: 入力の「上」= 画面の上 = cameraAngle 方向)
    const a = input.axis();
    const cam = (this.cameraAngle * Math.PI) / 180;
    const c = Math.cos(cam);
    const s = Math.sin(cam);
    const wx = a.x * c + a.y * s;
    const wy = -a.x * s + a.y * c;
    const next = {
      x: this.player.x + wx * PLAYER_SPEED * dt,
      y: this.player.y + wy * PLAYER_SPEED * dt,
    };
    this.player = clampToCircle(next, this.radius);

    // AIを散開先へ移動
    const allyStep = PLAYER_SPEED * dt;
    for (const a of this.allies) {
      const dx = a.target.x - a.pos.x;
      const dy = a.target.y - a.pos.y;
      const dl = Math.hypot(dx, dy);
      if (dl <= allyStep) a.pos = { ...a.target };
      else a.pos = { x: a.pos.x + (dx / dl) * allyStep, y: a.pos.y + (dy / dl) * allyStep };
    }

    // テザーの取り返し: ビームに近づいたら自機へ付け替え
    for (const t of this.tethers) {
      if (t.targetIdx === 0) continue;
      if (distToSegment(this.player, t.src, this.actorPos(t.targetIdx)) <= TETHER_GRAB) {
        t.targetIdx = 0;
        t.taken = true;
      }
    }

    // 時間を進めて出現(副作用)・発動判定
    this.tLoop += dt;
    for (const m of this.mechanics) {
      if (!m.appeared && this.tLoop >= m.startAt) {
        m.appeared = true;
        SHAPES[m.shape].onAppear?.(this.effects, m.params);
      }
      if (!m.assigned) {
        const assignAt = SHAPES[m.shape].assignAt?.(m.params);
        if (assignAt != null && this.tLoop >= m.startAt + assignAt) {
          m.assigned = true;
          SHAPES[m.shape].onAssign?.(this.effects, m.params);
        }
      }
      if (!m.called) {
        const callAt = SHAPES[m.shape].callAt?.(m.params);
        if (callAt != null && this.tLoop >= m.startAt + callAt) {
          m.called = true;
          SHAPES[m.shape].onCall?.(this.effects, m.params);
        }
      }
      if (!m.locked) {
        const lockAt = SHAPES[m.shape].lockAt?.(m.params);
        if (lockAt != null && this.tLoop >= m.startAt + lockAt) {
          m.locked = true;
          SHAPES[m.shape].onLock?.(m.params, {
            player: this.player,
            radius: this.radius,
            tethers: this.tethers,
            actorPos: (i) => this.actorPos(i),
          });
        }
      }
      if (!m.judged && this.tLoop >= m.detonateAt) {
        if (m.mode === "visual") {
          m.judged = true; // 演出のみ: 成否カウントしない
          continue;
        }
        const inside = SHAPES[m.shape].isHit(this.player, m.params);
        const failed = m.mode === "stand" ? !inside : inside;
        if (failed) this.fails++;
        else this.successes++;
        this.lastResult = { name: m.name, failed, mode: m.mode, at: this.now };
        m.judged = true;
      }
    }

    // ギミック完了で停止(自動周回しない)。結果はそのまま表示。
    if (this.loopLength > 0 && this.tLoop >= this.loopLength) {
      this.tLoop = this.loopLength;
      this.loops++;
      this.running = false;
    }
  }

  /** レンダラ向け: 各ギミックの現在フェーズと進捗。 */
  phaseOf(m: Mechanic): { phase: Phase; progress: number } {
    if (this.tLoop < m.startAt) return { phase: "idle", progress: 0 };
    if (this.tLoop < m.detonateAt) {
      const p = (this.tLoop - m.startAt) / (m.detonateAt - m.startAt);
      return { phase: "cast", progress: p };
    }
    if (this.tLoop < m.detonateAt + 0.45) return { phase: "detonate", progress: 1 };
    return { phase: "idle", progress: 1 };
  }
}

/** Fisher-Yates。元配列は破壊せず新配列を返す。 */
function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
