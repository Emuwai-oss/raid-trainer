import type { GimmickLibrary, GimmickMode, SequenceStep, Vec2 } from "./types";
import type { Effects, Params } from "./gimmicks";
import { SHAPES } from "./gimmicks";
import { resolveParams } from "./gimmicks/params";
import { angleTo, angleToDir, clampToCircle } from "./vec";
import { Input } from "./input";
import { PRIORITIES } from "./prioritymarker";
import type { Priority } from "./prioritymarker";
import { inBand } from "./gimmicks/band";
import type { Band } from "./gimmicks/band";

const PLAYER_SPEED = 7; // units/sec(FF14の走り速度に近い目安)
const CAMERA_KEY_SPEED = 100; // deg/sec(矢印キーでの回転速度)
const SPREAD_EDGE = 0.95; // 散開先の半径(外周ギリギリ)= radius * これ

/** AI(自キャラ以外の7人)。dice を持ち target へ移動する。 */
export interface Ally {
  pos: Vec2;
  dice: number;
  target: Vec2;
  priority?: Priority;
  /** この tLoop 到達で中央へ戻る(受け渡し待ち)。 */
  returnAt?: number;
}

/** テザー(線)。発生源から対象アクター(0=自機, 1..=allies)へ伸びる。 */
export interface Tether {
  src: Vec2;
  targetIdx: number;
  taken: boolean;
  /** pendingMover(ally idx)が散開位置に到着したら targetIdx を pendingIdx に付与。 */
  pendingMover?: number;
  pendingIdx?: number;
}

const TETHER_GRAB = 1.5; // ビームにこの距離まで近づくと取り返し
const TETHER_TAKE_GRACE = 1.0; // 線付与からこの秒数は取り返し不可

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
  /** 自キャラの優先度マーカー。 */
  playerPriority: Priority | null = null;
  /** テザー(線)。 */
  tethers: Tether[] = [];
  /** この tLoop 以降で取り返し可(付与直後の猶予)。 */
  tetherTakeableAt = 0;
  /** テザーAoEの発火スケジュール(絶対 tLoop)と幅。 */
  tetherAoE: { times: number[]; width: number; fired: number } | null = null;
  /** 発火中のAoE帯(描画用。tetherFlashUntil まで表示)。 */
  tetherLines: Band[] = [];
  tetherFlashUntil = -1;
  /** ケフカの出現方向(度, 0=北, 時計回り)= 基準位置。未出現は null。 */
  kefkaDeg: number | null = null;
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
        this.tetherTakeableAt = this.tLoop + TETHER_TAKE_GRACE; // 付与直後は取り返し不可
      },
      assignPriorities: () => {
        const list = shuffle(PRIORITIES); // 8マーカーを重複なく配布(自機+AI7)
        this.playerPriority = list[0] ?? null;
        this.allies.forEach((a, i) => { a.priority = list[i + 1]; });
      },
      spawnKefka: (deg) => { this.kefkaDeg = deg; },
      resolveAttackTethers: (offsetDeg, guideR) => this.resolveAttackTethers(offsetDeg, guideR),
      scheduleTetherAoE: (firstDelay, interval, count, width) => {
        const base = this.tLoop;
        this.tetherAoE = {
          times: Array.from({ length: count }, (_, i) => base + firstDelay + i * interval),
          width,
          fired: 0,
        };
      },
    };
  }

  /** アクターの現在位置。idx 0=自機, 1..=allies。 */
  actorPos(idx: number): Vec2 {
    return idx === 0 ? this.player : (this.allies[idx - 1]?.pos ?? this.player);
  }

  /** 指定優先度を持つアクターの index(0=自機, 1..=allies)。無ければ null。 */
  private findPriority(kind: Priority["kind"], num: number): number | null {
    const pp = this.playerPriority;
    if (pp && pp.kind === kind && pp.num === num) return 0;
    const i = this.allies.findIndex((a) => a.priority?.kind === kind && a.priority.num === num);
    return i >= 0 ? i + 1 : null;
  }

  /**
   * 正規処理: ケフカ基準の時計回り順で、アタック1/2/3のメンバーが各テザーを取り、
   * そのブラックホール角度から時計回り offsetDeg° ずらした半径 guideR の位置へ誘導。
   */
  private resolveAttackTethers(offsetDeg: number, guideR: number): void {
    if (this.kefkaDeg == null) return;
    const kd = this.kefkaDeg;
    const cw = (ang: number) => (((ang - kd) % 360) + 360) % 360;
    const ordered = this.tethers
      .map((t) => ({ t, ang: angleTo(t.src) }))
      .sort((a, b) => cw(a.ang) - cw(b.ang));
    for (let n = 0; n < ordered.length && n < 3; n++) {
      const idx = this.findPriority("attack", n + 1);
      if (idx == null) continue;
      const { t, ang } = ordered[n];
      const g = angleToDir(ang + offsetDeg);
      if (idx > 0) this.allies[idx - 1].target = { x: g.x * guideR, y: g.y * guideR };
      this.assignTether(t, idx);
    }
  }

  /** 線を moverIdx へ付与。開始猶予中/自機は即時、それ以外は散開位置到着後に付与。 */
  private assignTether(t: Tether, moverIdx: number): void {
    if (moverIdx === 0 || this.tLoop < this.tetherTakeableAt) {
      t.targetIdx = moverIdx;
      t.taken = moverIdx === 0;
      t.pendingMover = undefined;
      t.pendingIdx = undefined;
    } else {
      t.pendingMover = moverIdx;
      t.pendingIdx = moverIdx;
    }
  }

  /** n回目攻撃後: バインドn がアタックn の線を取り、両者の位置を入れ替える。 */
  private swapBindAttack(n: number): void {
    const aIdx = this.findPriority("attack", n);
    const bIdx = this.findPriority("bind", n);
    if (aIdx == null || bIdx == null) return;
    const t = this.tethers.find((tt) => tt.targetIdx === aIdx);
    const aPos = { ...this.actorPos(aIdx) }; // アタックの現在位置(散開先)
    if (bIdx > 0) this.allies[bIdx - 1].target = aPos; // バインドがアタックの位置へ
    if (t) this.assignTether(t, bIdx); // 到着後に線を付与(開始猶予外なので遅延)
    // 受け渡し側(アタック)は2秒待ってから中央へ
    if (aIdx > 0) this.allies[aIdx - 1].returnAt = this.tLoop + 2.0;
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
    this.playerPriority = null;
    this.allies = [];
    this.tethers = [];
    this.tetherTakeableAt = 0;
    this.tetherAoE = null;
    this.tetherLines = [];
    this.tetherFlashUntil = -1;
    this.kefkaDeg = null;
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

    // 散開位置に到着したAIへ線を付与(取り返し確定)
    for (const t of this.tethers) {
      if (t.pendingMover == null) continue;
      const al = this.allies[t.pendingMover - 1];
      if (al && Math.hypot(al.pos.x - al.target.x, al.pos.y - al.target.y) < 0.05) {
        t.targetIdx = t.pendingIdx ?? t.targetIdx;
        t.taken = t.targetIdx === 0;
        t.pendingMover = undefined;
        t.pendingIdx = undefined;
      }
    }

    // 受け渡し側: returnAt 到達で中央へ戻る
    for (const al of this.allies) {
      if (al.returnAt != null && this.tLoop >= al.returnAt) {
        al.target = { x: 0, y: 0 };
        al.returnAt = undefined;
      }
    }

    // テザーの取り返し: ビームに近づいたら自機へ付け替え(付与直後の猶予中は不可)
    if (this.tLoop >= this.tetherTakeableAt) {
      for (const t of this.tethers) {
        if (t.targetIdx === 0) continue;
        if (distToSegment(this.player, t.src, this.actorPos(t.targetIdx)) <= TETHER_GRAB) {
          t.targetIdx = 0;
          t.taken = true;
        }
      }
    }

    // 時間を進めて出現(副作用)・発動判定
    this.tLoop += dt;

    // テザーAoE: スケジュール時刻ごとに現在の線を確定して発火・判定
    if (this.tetherAoE) {
      const aoe = this.tetherAoE;
      while (aoe.fired < aoe.times.length && this.tLoop >= aoe.times[aoe.fired]) {
        this.tetherLines = this.tethers.map((t) => {
          const g = this.actorPos(t.targetIdx);
          let ux = g.x - t.src.x, uy = g.y - t.src.y;
          const L = Math.hypot(ux, uy) || 1;
          return { ox: t.src.x, oy: t.src.y, ux: ux / L, uy: uy / L };
        });
        this.tetherFlashUntil = this.tLoop + 0.45;
        const hits = this.tetherLines.filter((b) => inBand(this.player.x, this.player.y, b, aoe.width)).length;
        const failed = hits >= 2;
        if (failed) this.fails++;
        else this.successes++;
        this.lastResult = { name: `ブラックホール ${aoe.fired + 1}回目`, failed, mode: "avoid", at: this.now };
        aoe.fired++;
        // 正規処理: n回目攻撃後にバインドn が線を取り位置入れ替え
        if (aoe.fired === 1) this.swapBindAttack(1);
        else if (aoe.fired === 2) this.swapBindAttack(2);
      }
    }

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
