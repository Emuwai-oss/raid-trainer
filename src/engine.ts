import type { GimmickLibrary, GimmickMode, SequenceStep, TimelineEventKind, Vec2 } from "./types";
import { isGimmickStep } from "./types";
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
  /** 受け渡し完了後は取り返し不可。 */
  locked?: boolean;
}

const TETHER_GRAB = 1.5; // ビームにこの距離まで近づくと取り返し
const TETHER_TAKE_GRACE = 1.0; // 線付与からこの秒数は取り返し不可
const BANNER_DUR = 4; // バナー(画面テキスト)の既定表示秒数
const KEFKA_DIRS = [0, 45, 90, 135, 180, 225, 270, 315]; // ケフカ出現方向(8方向)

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
  /** フェーズ終了(黒円が消える瞬間)にテザーを消去済みか。 */
  cleared: boolean;
}

export interface LastResult {
  name: string;
  failed: boolean;
  mode: GimmickMode;
  at: number; // engine.now(秒)
}

/** タイムライン上の非ギミックイベント(発火は1回)。 */
interface TimelineEvent {
  at: number;
  kind: TimelineEventKind;
  text?: string;
  dur?: number;
  fired: boolean;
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
  /** 線取りのロール: initial=初回の取り手, swap=交換の取り手。 */
  tetherRoles: { initial: Priority["kind"]; swap: Priority["kind"] } | null = null;
  /** テザー解法モード。p1 は P1 専用の2フェーズ処理。 */
  tetherMode: "swap" | "p1" | "p4" = "swap";
  /** P1フェーズ2用: 南・東ホールと誘導設定。 */
  private p1Config: { south: Vec2; east: Vec2; offset: number; guideR: number } | null = null;
  /** P4フェーズ2用: 西ホールと誘導設定。 */
  private p4Config: { west: Vec2; offset: number; guideR: number } | null = null;
  /** ケフカの出現方向(度, 0=北, 時計回り)= 基準位置。未出現は null。 */
  kefkaDeg: number | null = null;
  /** 画面コール(基準方向・散開が時計回りか)。未表示は null。 */
  callout: { baseDeg: number; spreadCW: boolean } | null = null;
  lastResult: LastResult | null = null;
  mechanics: Mechanic[] = [];
  /** ギミック以外のタイムラインイベント(マーカー付与/ケフカ表示/バナー)。 */
  private events: TimelineEvent[] = [];
  /** 画面上に表示中のテキストバナー(until 到達で消える)。未表示は null。 */
  banner: { text: string; until: number } | null = null;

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
      ensureParty: (count) => {
        // パーティ未生成なら新規配置+マーカー付与。既存なら中央へ再集合し
        // マーカー(優先度/サイコロ)は維持する(タイムライン連戦で最初の割当を使い回す)。
        const has = this.playerPriority != null || this.allies.some((a) => a.priority != null);
        if (!has) {
          this.effects.spawnAlliesAtCenter(count);
          this.effects.assignPriorities();
        } else {
          for (const a of this.allies) {
            a.pos = { x: 0, y: 0 };
            a.target = { x: 0, y: 0 };
            a.returnAt = undefined;
          }
        }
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
      // タイムラインイベントで既に基準が出ていればそれを使い、無ければ deg で出す(単体プレビュー用)。
      ensureKefka: (deg) => { if (this.kefkaDeg == null) this.kefkaDeg = deg; },
      setupP1: (west, south, east, offset, guideR) => {
        this.tetherMode = "p1";
        this.p1Config = { south: { x: south.x, y: south.y }, east: { x: east.x, y: east.y }, offset, guideR };
        this.tetherTakeableAt = this.tLoop + TETHER_TAKE_GRACE;
        // フェーズ1: 西ホールから1本 → アタック1、反時計回り誘導
        this.tethers = [this.makeGuidedTether(west, "attack", 1, angleTo(west) - offset, guideR)];
      },
      setupP4: (east, south, west, offset, guideR) => {
        this.tetherMode = "p4";
        this.p4Config = { west: { x: west.x, y: west.y }, offset, guideR };
        this.tetherTakeableAt = this.tLoop + TETHER_TAKE_GRACE;
        // フェーズ1: 東→ストップ1・南→ストップ2 の2本、時計回り誘導
        this.tethers = [
          this.makeGuidedTether(east, "stop", 1, angleTo(east) + offset, guideR),
          this.makeGuidedTether(south, "stop", 2, angleTo(south) + offset, guideR),
        ];
      },
      resolveTethers: (initialKind, swapKind, offsetDeg, guideR) => {
        this.tetherMode = "swap"; // 連戦で直前が p1/p4 でも通常交換へ戻す
        this.tetherRoles = {
          initial: initialKind as Priority["kind"],
          swap: swapKind as Priority["kind"],
        };
        this.resolveInitialTethers(this.tetherRoles.initial, offsetDeg, guideR);
      },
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
   * 正規処理: ケフカ基準の時計回り順で、initialKind の1/2/3 が各テザーを取り、
   * そのブラックホール角度から時計回り offsetDeg° ずらした半径 guideR の位置へ誘導。
   */
  private resolveInitialTethers(kind: Priority["kind"], offsetDeg: number, guideR: number): void {
    if (this.kefkaDeg == null) return;
    const kd = this.kefkaDeg;
    const cw = (ang: number) => (((ang - kd) % 360) + 360) % 360;
    const ordered = this.tethers
      .map((t) => ({ t, ang: angleTo(t.src) }))
      .sort((a, b) => cw(a.ang) - cw(b.ang));
    for (let n = 0; n < ordered.length && n < 3; n++) {
      const idx = this.findPriority(kind, n + 1);
      if (idx == null) continue;
      const { t, ang } = ordered[n];
      const g = angleToDir(ang + offsetDeg);
      if (idx > 0) this.allies[idx - 1].target = { x: g.x * guideR, y: g.y * guideR };
      this.assignTether(t, idx);
    }
  }

  /** 線を moverIdx(AI)へ付与。開始猶予中は即時、それ以外は散開位置到着後。
   *  自キャラ(idx 0)は自動付与せず、自分で取り返しに行く。 */
  private assignTether(t: Tether, moverIdx: number): void {
    if (moverIdx === 0) return; // 自キャラは自動付与しない
    if (this.tLoop < this.tetherTakeableAt) {
      t.targetIdx = moverIdx; // 開始猶予中は即時
      t.taken = false;
      t.pendingMover = undefined;
      t.pendingIdx = undefined;
    } else {
      t.pendingMover = moverIdx; // それ以降は到着後に付与
      t.pendingIdx = moverIdx;
    }
  }

  /** src から優先度 kind/num のキャラへ伸ばし、guideAng・guideR へ誘導したテザーを作る。 */
  private makeGuidedTether(src: Vec2, kind: Priority["kind"], num: number, guideAng: number, guideR: number): Tether {
    const idx = this.findPriority(kind, num) ?? 1;
    const t: Tether = { src: { x: src.x, y: src.y }, targetIdx: idx, taken: idx === 0 };
    if (idx > 0) {
      const g = angleToDir(guideAng);
      this.allies[idx - 1].target = { x: g.x * guideR, y: g.y * guideR };
    }
    return t;
  }

  /** P1フェーズ2: 西の線を消し、南→アタック1・東→アタック2 を時計回り誘導。 */
  private p1Phase2(): void {
    const cfg = this.p1Config;
    if (!cfg) return;
    const { south, east, offset, guideR } = cfg;
    this.tethers = [
      this.makeGuidedTether(south, "attack", 1, angleTo(south) + offset, guideR), // 南 → アタック1
      this.makeGuidedTether(east, "attack", 2, angleTo(east) + offset, guideR), // 東 → アタック2
    ];
    // 新規AI線を自機が即クリップしないよう1秒間は取り返し無効
    this.tetherTakeableAt = this.tLoop + TETHER_TAKE_GRACE;
  }

  /** P4フェーズ2: 既存の線を消し、西→ストップ2 の1本を時計回り誘導。 */
  private p4Phase2(): void {
    const cfg = this.p4Config;
    if (!cfg) return;
    const { west, offset, guideR } = cfg;
    this.tethers = [this.makeGuidedTether(west, "stop", 2, angleTo(west) + offset, guideR)];
    // 新規AI線を自機が即クリップしないよう1秒間は取り返し無効
    this.tetherTakeableAt = this.tLoop + TETHER_TAKE_GRACE;
  }

  /** n回目攻撃後: swapロールn が initialロールn の線を取り、位置を入れ替える。 */
  private swapTether(n: number): void {
    if (!this.tetherRoles) return;
    const giverIdx = this.findPriority(this.tetherRoles.initial, n); // 現保持者
    const takerIdx = this.findPriority(this.tetherRoles.swap, n); // 取る側
    if (giverIdx == null || takerIdx == null) return;
    const t = this.tethers.find((tt) => tt.targetIdx === giverIdx);
    const gPos = { ...this.actorPos(giverIdx) }; // 現保持者の位置(散開先)
    if (takerIdx > 0) this.allies[takerIdx - 1].target = gPos; // 取る側がその位置へ
    if (t) this.assignTether(t, takerIdx); // 到着後に線を付与
    // 受け渡し側は2秒待ってから中央へ
    if (giverIdx > 0) this.allies[giverIdx - 1].returnAt = this.tLoop + 2.0;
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
    const end = Math.max(
      0,
      ...steps.map((s) =>
        isGimmickStep(s)
          ? s.at + this.library[s.gimmick].cast
          : s.at + (s.event === "banner" ? s.dur ?? BANNER_DUR : 0),
      ),
    );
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
    this.tetherRoles = null;
    this.tetherMode = "swap";
    this.p1Config = null;
    this.p4Config = null;
    this.kefkaDeg = null;
    this.callout = null;
    this.banner = null;
    this.events = this.steps
      .filter((s): s is Extract<SequenceStep, { event: TimelineEventKind }> => !isGimmickStep(s))
      .map((s) => ({ at: s.at, kind: s.event, text: s.text, dur: s.dur, fired: false }));
    this.mechanics = this.steps.filter(isGimmickStep).map((s) => {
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
        cleared: false,
      };
    });
  }

  /** 非ギミックイベントを1回発火する。 */
  private fireEvent(ev: TimelineEvent): void {
    switch (ev.kind) {
      case "markers":
        this.effects.ensureParty(8); // マーカー付与のみ(既にあれば維持)
        break;
      case "kefkaHide":
        this.kefkaDeg = null;
        break;
      case "kefkaShow": // ランダム8方向に出現 = 次フェーズの線取り基準
        this.kefkaDeg = KEFKA_DIRS[Math.floor(Math.random() * KEFKA_DIRS.length)];
        break;
      case "banner":
        this.banner = { text: ev.text ?? "", until: this.tLoop + (ev.dur ?? BANNER_DUR) };
        break;
    }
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
        t.locked = true; // 受け渡し完了: 取り返し無効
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
        if (t.locked || t.targetIdx === 0) continue;
        if (distToSegment(this.player, t.src, this.actorPos(t.targetIdx)) <= TETHER_GRAB) {
          t.targetIdx = 0;
          t.taken = true;
        }
      }
    }

    // 時間を進めて出現(副作用)・発動判定
    this.tLoop += dt;

    // タイムラインイベント(マーカー付与/ケフカ表示/バナー)を時刻到達で発火
    for (const ev of this.events) {
      if (!ev.fired && this.tLoop >= ev.at) {
        ev.fired = true;
        this.fireEvent(ev);
      }
    }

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
        if (this.tetherMode === "p1") {
          if (aoe.fired === 1) this.p1Phase2(); // 西→南東へ切替
        } else if (this.tetherMode === "p4") {
          if (aoe.fired === 1) this.p4Phase2(); // 東南2本→西1本へ切替
        } else {
          if (aoe.fired === 1) this.swapTether(1);
          else if (aoe.fired === 2) this.swapTether(2);
        }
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
      // フェーズ終了(黒円が消える瞬間 = detonate 表示終了)にテザー線も消去
      if (m.judged && !m.cleared && this.tLoop >= m.detonateAt + 0.45) {
        m.cleared = true;
        this.tethers = [];
        this.tetherAoE = null;
        this.tetherLines = [];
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
