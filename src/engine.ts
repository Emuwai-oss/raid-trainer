import type { GimmickLibrary, GimmickMode, SequenceStep, TimelineEventKind, Vec2 } from "./types";
import { isGimmickStep } from "./types";
import type { Effects, Params } from "./gimmicks";
import { SHAPES } from "./gimmicks";
import { resolveParams } from "./gimmicks/params";
import { angleTo, angleToDir, clampToCircle } from "./vec";
import { Input } from "./input";
import { PRIORITIES } from "./prioritymarker";
import type { Priority } from "./prioritymarker";
import { ROLES, ROLE_CATEGORY } from "./role";
import type { Role } from "./role";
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
  role?: Role;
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
const BINTA_CIRCLE_R = 0.55; // びんびんビンタ 円半径 = radius*これ(直径 > ステージ半径)
const BINTA_CIRCLE_CR = 0.45; // びんびんビンタ 円中心の距離 = radius*これ
const KEFKA_DIRS = [0, 45, 90, 135, 180, 225, 270, 315]; // ケフカ出現方向(8方向)
const BLACKHOLE_SHAPES = new Set(["blackhole", "blackhole1", "blackhole3", "blackhole4"]); // 線取り系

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
  /** true なら個別集計しない(複合判定で別途数える)。描画は行う。 */
  silent?: boolean;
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
  /** 自キャラのロール(UIで選択・buildLoopでは維持)。AIは残り7ロール。 */
  playerRole: Role = "MT";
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
  /** ケフカが上げている腕(内側から見て左/右)。未挙上は null。 */
  kefkaArm: "left" | "right" | null = null;
  /** びんびんビンタ右手の複合判定(中央円+3扇のうち2つ以上で失敗)。 */
  private bintaMulti: { at: number; mechs: Mechanic[]; judged: boolean } | null = null;
  /** サンダガ: 1回目着弾後に MT↔ST を入れ替える予約。 */
  private thunderSwap: { at: number; done: boolean } | null = null;
  /** ブラックホール処理中に延期した別ギミックのパーティ再配置(終了後に実行)。 */
  private pendingPartyAction: (() => void) | null = null;
  /** 中央ボス「カオス」。facing=向き(度, 0=北, 時計回り)。未出現は null。 */
  boss: { facing: number } | null = null;
  /** ボスの向き変更ホールド(true の間は ST 追従を止める)。 */
  bossFacingHold = false;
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
        this.assignRoles();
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
      kefkaDir: () => this.kefkaDeg,
      spawnMarkedParty: () => this.ensureMarkedParty(),
      startBinta: (side) => this.startBinta(side),
      startDamming: (params) => this.startDamming(params),
      startVertHori: () => this.startVertHori(),
      startThunder: () => this.startThunder(),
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

  /** ST ロールのアクター位置。居なければ null。 */
  private stPos(): Vec2 | null {
    if (this.playerRole === "ST") return this.player;
    const a = this.allies.find((al) => al.role === "ST");
    return a ? a.pos : null;
  }

  /**
   * ST を「ケフカを北に見て北西」へ誘導する(ヴァーホリの向き誘導)。
   * AI が ST なら誘導位置へ動かし、自機が ST のときはヒント(バナー)を表示する。
   */
  private guideST(): void {
    if (this.kefkaDeg == null) return;
    const dir = angleToDir(this.kefkaDeg + 315); // ケフカ北フレームで北西
    const rr = this.radius * 0.5; // ややズレた位置(向き誘導に十分な距離)
    const spot = { x: dir.x * rr, y: dir.y * rr };
    const st = this.allyIndexWithRole("ST");
    if (st != null) this.allies[st - 1].target = spot; // AI ST を誘導位置へ
    this.banner = { text: "ST: ケフカ北西へ誘導", until: this.tLoop + 4.0 };
  }

  /** ボスの向きを ST 方向へ更新(ホールド中・ST中央時は据え置き)。 */
  private updateBossFacing(): void {
    if (!this.boss || this.bossFacingHold) return;
    const st = this.stPos();
    if (st && (st.x !== 0 || st.y !== 0)) this.boss.facing = angleTo(st);
  }

  /** ダミング開始: パーティ散開 → カオスをST方向へ向かせ詠唱中は向き固定 → 半面の基準角を params.angle へ。 */
  private startDamming(params: Params): void {
    // AIは散開させない(自機の動きだけ検証)。マーカーのみ確保。
    this.ensureMarkedParty();
    // カオスをランダム方向へ向かせ、詠唱中は向き固定。半面の基準はその facing。
    const f = KEFKA_DIRS[Math.floor(Math.random() * KEFKA_DIRS.length)];
    this.boss = { facing: f };
    this.bossFacingHold = true; // 詠唱中は向き変更しない
    params.angle = f; // 半面の基準(詠唱開始時の facing で固定)
  }

  /** 散開位置(スロット j の半径 rr)。 */
  private spreadHome(j: number, rr: number): Vec2 {
    const d = angleToDir((j * 360) / 7);
    return { x: d.x * rr, y: d.y * rr };
  }

  /** 指定ロールを持つ AI の index(1..=allies)。自機ロールや不在は null。 */
  private allyIndexWithRole(role: Role): number | null {
    const i = this.allies.findIndex((a) => a.role === role);
    return i >= 0 ? i + 1 : null;
  }

  /** フィールド中心に最も近いアクター(自機/AI)の位置。 */
  private closestActorPos(): Vec2 {
    let best = this.player;
    let bd = Math.hypot(this.player.x, this.player.y);
    for (const a of this.allies) {
      const d = Math.hypot(a.pos.x, a.pos.y);
      if (d < bd) { bd = d; best = a.pos; }
    }
    return { x: best.x, y: best.y };
  }

  /** サンダガ開始: AI散開 → MT中央ベイト → 中心最近アクター狙いの即着弾円2発 + 1回目後にMT↔ST交代。 */
  private startThunder(): void {
    // 散開・MTベイトはブラックホール処理中なら延期(ブラックホールの散開を優先)。
    this.repositionParty(() => {
      const snap = this.snapshotPriorities();
      const rr = this.radius * 0.5;
      this.allies = Array.from({ length: 7 }, (_, i) => {
        const p = this.spreadHome(i, rr);
        return { pos: { ...p }, dice: 0, target: { ...p } };
      });
      this.assignRoles();
      this.restorePriorities(snap);
      const mt = this.allyIndexWithRole("MT");
      if (mt != null) this.allies[mt - 1].target = { x: 0, y: 0 }; // MT が中央へ(1回目ベイト)
    });
    this.thunderSwap = { at: this.tLoop + 5.0, done: false }; // 1回目着弾後に交代
    // 円半径 = カオスTC(radius*0.25)より少し小さい。中心は onLock(着弾時)に最近アクターで確定。
    const R = this.radius * 0.2;
    this.pushHazard("thunder", { cx: 0, cy: 0, r: R }, 5.0, 5.0, "avoid", false, "サンダガ");
    this.pushHazard("thunder", { cx: 0, cy: 0, r: R }, 8.0, 8.0, "avoid", false, "サンダガ");
  }

  /** ヴァーホリ開始: カオスをST方向へ向かせ全編向き固定。ランダムに縦/横パターンで前後・左右の90°扇を2連。 */
  private startVertHori(): void {
    // AIは散開させない(自機の動きだけ検証)。マーカーのみ確保。
    this.ensureMarkedParty();
    // カオスを ST 方向へ向かせ全編向き固定(ST位置でヴァーホリの向きを誘導)。ST不在(単体)はランダム。
    const st = this.stPos();
    const f = st && (st.x !== 0 || st.y !== 0)
      ? angleTo(st)
      : KEFKA_DIRS[Math.floor(Math.random() * KEFKA_DIRS.length)];
    this.boss = { facing: f };
    this.bossFacingHold = true; // 詠唱開始〜最後の攻撃完了まで向き固定

    // ランダム: vertical=前後→左右 / horizontal=左右→前後。前後の軸=facing, 左右の軸=facing+90。
    const vertical = Math.random() < 0.5;
    const frontBack = f;
    const leftRight = f + 90;
    const first = vertical ? frontBack : leftRight;
    const second = vertical ? leftRight : frontBack;
    // 初回(5.5s)だけ予兆表示(薄紫・ぼかし: bowtie側)。2発目(7.5s)は予兆なし・即着弾。
    this.pushHazard("bowtie", { axis: first, telegraph: 1 }, 0, 5.5, "avoid", false, "ヴァーホリ");
    this.pushHazard("bowtie", { axis: second }, 7.5, 7.5, "avoid", false, "ヴァーホリ");
    this.banner = { text: vertical ? "ヴァーティカル" : "ホリゾンタル", until: this.tLoop + 8.0 };
  }

  /** びんびんビンタ開始: ケフカが side の腕を上げ、パーティ散開、時限攻撃を仕込む。 */
  private startBinta(side: "left" | "right"): void {
    this.kefkaArm = side;
    const kd = this.kefkaDeg ?? 0;
    const sign = side === "left" ? -1 : 1; // 内側から見て左 = kefkaDeg-90 側
    const R = this.radius * BINTA_CIRCLE_R;
    const CR = this.radius * BINTA_CIRCLE_CR;

    // パーティ生成(中央から散開)+ ロール割当。配置は side ごとに後段で設定。
    const snap = this.snapshotPriorities();
    this.allies = Array.from({ length: 7 }, () => ({ pos: { x: 0, y: 0 }, dice: 0, target: { x: 0, y: 0 } }));
    this.assignRoles();
    this.restorePriorities(snap);

    // 上げた腕側の3連打(予兆なし・即着弾)。左右は sign で反転。
    // 中央円(2番目/5.5s): 半径+1、中心を外周側へ+1(フィールドから飛び出す)。
    // 1番目(5.0s)/3番目(6.0s): 中央円の中心から、半径方向に垂直な上下へ円半径分ずらす。
    const Rc = R + 1; // 3円共通の半径(中央円を+1、1/3番目もこれに合わせる)
    const m = kd + sign * 90; // 腕方向(中央円の向き)
    const u = angleToDir(m);
    const cm = { x: u.x * (CR + 1), y: u.y * (CR + 1) }; // 中央円の中心(外周へ+1)
    const pNear = angleToDir(m - sign * 90); // ケフカ寄りの垂直方向 = 1番目
    const pFar = angleToDir(m + sign * 90); // 反対の垂直方向 = 3番目
    this.pushHazard("circle", { cx: cm.x + pNear.x * Rc, cy: cm.y + pNear.y * Rc, r: Rc }, 5.0, 5.0);
    this.pushHazard("circle", { cx: cm.x, cy: cm.y, r: Rc }, 5.5, 5.5);
    this.pushHazard("circle", { cx: cm.x + pFar.x * Rc, cy: cm.y + pFar.y * Rc, r: Rc }, 6.0, 6.0);

    // 中央円(半径1/4)は共通。予兆なし・即着弾(7.5s)。右手は複合判定のため silent(個別集計しない)。
    this.pushHazard("circle", { cx: 0, cy: 0, r: this.radius * 0.25 }, 7.5, 7.5, "avoid", side === "right");

    if (side === "left") this.bintaLeftFinal(kd, sign);
    else this.bintaRightFinal(kd);
  }

  /** 左手: 安全側(kefkaを北に見て右)へ全員散開し、ランダム1名への30°頭割り扇(stand)。 */
  private bintaLeftFinal(kd: number, sign: number): void {
    const safeDir = kd - sign * 90; // 左手(sign=-1)→ kd+90 = 東(ケフカを北に見て右)
    const d = angleToDir(safeDir);
    const rr = this.radius * 0.5;
    const spot = { x: d.x * rr, y: d.y * rr }; // 全員同じ場所に重なる
    this.allies.forEach((a) => { a.target = { ...spot }; }); // pos は中央のまま = 中央から集合
    // 頭割り(全員で踏む)= stand。向きは着弾直前(bintafan onLock)に対象位置で確定。
    const ti = 1 + Math.floor(Math.random() * this.allies.length);
    this.pushHazard("bintafan", { targetIdx: ti, angle: angleTo(this.actorPos(ti)), spread: 30, radius: this.radius }, 7.5, 7.5, "stand");
  }

  /** 右手: ロール別に北西(T)/西(H)/南西(D)へ散開し、各ロール1名へ70°扇×3。中央円+3扇を「2つ以上で失敗」で複合判定。 */
  private bintaRightFinal(kd: number): void {
    // ケフカを北に見た frame方向 → world角(world = kd + frame)。北西315/西270/南西225。
    const groupWorld: Record<string, number> = { tank: kd + 315, healer: kd + 270, dps: kd + 225 };
    const spreadR = this.radius * 0.5;
    this.allies.forEach((a) => {
      const cat = a.role ? ROLE_CATEGORY[a.role] : "dps";
      const d = angleToDir(groupWorld[cat]); // 同ロールは同じ場所に重なる
      a.target = { x: d.x * spreadR, y: d.y * spreadR };
    });
    // 各ロールからランダム1名(AI)へ70°扇。向きは着弾直前に確定。
    const fanMechs: Mechanic[] = [];
    for (const cat of ["tank", "healer", "dps"] as const) {
      const ids = this.allies.map((a, i) => (a.role && ROLE_CATEGORY[a.role] === cat ? i + 1 : -1)).filter((i) => i > 0);
      const ti = ids[Math.floor(Math.random() * ids.length)];
      this.pushHazard("bintafan", { targetIdx: ti, angle: angleTo(this.actorPos(ti)), spread: 70, radius: this.radius }, 7.5, 7.5, "avoid", true);
      fanMechs.push(this.mechanics[this.mechanics.length - 1]);
    }
    // 複合判定: 中央円 + 3扇のうち2つ以上を踏んだら失敗。着弾時刻(7.5)に1回。
    const centerCircle = this.mechanics[this.mechanics.length - 4]; // 中央円(3扇の直前にpush)
    this.bintaMulti = { at: this.tLoop + 7.5, mechs: [centerCircle, ...fanMechs], judged: false };
  }

  /** 円/扇の時限攻撃を mechanic として追加。時刻は現在 tLoop からの相対秒。mode 既定 avoid。
   *  silent=true は個別集計しない(複合判定で別途数える)。描画は mode の色で行う。 */
  private pushHazard(shape: string, params: Params, appearRel: number, detoRel: number, mode: GimmickMode = "avoid", silent = false, name = "びんびんビンタ"): void {
    this.mechanics.push({
      name, shape, mode, params, silent,
      startAt: this.tLoop + appearRel,
      detonateAt: this.tLoop + detoRel,
      appeared: false, assigned: false, called: false, locked: false, judged: false, cleared: false,
    });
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
    this.assignRoles();
    return selfDice;
  }

  /** 自キャラ=playerRole、AI7人=残り7ロール(固定順)を割り当てる。 */
  private assignRoles(): void {
    const others = ROLES.filter((r) => r !== this.playerRole);
    this.allies.forEach((a, i) => { a.role = others[i]; });
  }

  /** 現在のロール→優先度マーカー対応を退避する(パーティ再生成の前に呼ぶ)。 */
  private snapshotPriorities(): Map<Role, Priority> {
    const m = new Map<Role, Priority>();
    if (this.playerPriority) m.set(this.playerRole, this.playerPriority);
    for (const a of this.allies) if (a.priority && a.role) m.set(a.role, a.priority);
    return m;
  }

  /**
   * 退避した優先度をロール対応で再適用する(assignRoles の後に呼ぶ)。
   * 退避が空(まだ誰も持っていない=単体プレビュー)なら新規に割り当てる。
   * これで個別ギミックがパーティを作り直してもマーカーが消えない。
   */
  private restorePriorities(snap: Map<Role, Priority>): void {
    if (snap.size === 0) { this.effects.assignPriorities(); return; }
    this.playerPriority = snap.get(this.playerRole) ?? null;
    for (const a of this.allies) a.priority = a.role ? snap.get(a.role) : undefined;
  }

  /**
   * 優先度マーカー付きのパーティを用意する(散開はしない: AIの動きは検証対象外)。
   * 既存パーティはそのまま(位置を保ち優先度のみ維持)、無ければ中央に生成する。
   * ダミング/ヴァーホリ/ボクチンのように自機の動きだけ検証するギミック用。
   */
  private ensureMarkedParty(): void {
    const snap = this.snapshotPriorities();
    if (this.allies.length === 0) {
      this.allies = Array.from({ length: 7 }, () => ({ pos: { x: 0, y: 0 }, dice: 0, target: { x: 0, y: 0 } }));
    }
    this.assignRoles();
    this.restorePriorities(snap);
  }

  /** 線取り(ブラックホール)ギミックが処理中か。出現済み〜黒円消去(cleared)前。 */
  private blackholeActive(): boolean {
    return this.mechanics.some((m) => BLACKHOLE_SHAPES.has(m.shape) && m.appeared && !m.cleared);
  }

  /**
   * パーティの再配置を実行する。ブラックホール処理中は延期し(散開はブラックホール優先)、
   * ブラックホール終了後に実行する。重なっていなければ即実行。
   */
  private repositionParty(fn: () => void): void {
    if (this.blackholeActive()) this.pendingPartyAction = fn;
    else fn();
  }

  /** UIから自キャラのロールを変更し、現在のパーティへ即再割当する。 */
  setPlayerRole(role: Role): void {
    this.playerRole = role;
    this.assignRoles();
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
    this.kefkaArm = null;
    this.bintaMulti = null;
    this.thunderSwap = null;
    this.pendingPartyAction = null;
    this.boss = null;
    this.bossFacingHold = false;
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
      case "bossShow": { // 中央にボス「カオス」出現(初期向きは ST 方向、無ければ南)
        const st = this.stPos();
        this.boss = { facing: st && (st.x !== 0 || st.y !== 0) ? angleTo(st) : 180 };
        break;
      }
      case "bossHide":
        this.boss = null;
        break;
      case "bossHoldFacing": // 向き変更をホールド(ST追従を止める)
        this.bossFacingHold = true;
        break;
      case "bossReleaseFacing": // ホールド解除(ST追従を再開)
        this.bossFacingHold = false;
        break;
      case "stGuide": // ST を「ケフカ北西」へ誘導(ヴァーホリの向き誘導)
        this.guideST();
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

    // タイムラインイベント(マーカー付与/ケフカ表示/バナー/ボス)を時刻到達で発火
    for (const ev of this.events) {
      if (!ev.fired && this.tLoop >= ev.at) {
        ev.fired = true;
        this.fireEvent(ev);
      }
    }

    // ボスの向きを ST 追従で更新(ホールド中は据え置き)
    this.updateBossFacing();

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
            closestToCenter: () => this.closestActorPos(),
          });
        }
      }
      if (!m.judged && this.tLoop >= m.detonateAt) {
        if (m.mode === "visual" || m.silent) {
          m.judged = true; // 演出のみ / 複合判定で別途集計: 個別カウントしない
          if (m.shape === "binta") this.kefkaArm = null; // びんびんビンタ終了で腕マーク消去
          if (m.shape === "verthori") this.bossFacingHold = false; // 詠唱ロック終了→ST追従再開
          continue;
        }
        const inside = SHAPES[m.shape].isHit(this.player, m.params);
        const failed = m.mode === "stand" ? !inside : inside;
        if (failed) this.fails++;
        else this.successes++;
        this.lastResult = { name: m.name, failed, mode: m.mode, at: this.now };
        m.judged = true;
        if (m.shape === "damming") this.bossFacingHold = false; // 詠唱ロック終了→ST追従再開
      }
      // フェーズ終了(黒円が消える瞬間 = detonate 表示終了)にテザー線も消去
      if (m.judged && !m.cleared && this.tLoop >= m.detonateAt + 0.45) {
        m.cleared = true;
        this.tethers = [];
        this.tetherAoE = null;
        this.tetherLines = [];
      }
    }

    // 延期していたパーティ再配置: ブラックホールが終わったら実行(散開はブラックホール優先)。
    if (this.pendingPartyAction && !this.blackholeActive()) {
      const fn = this.pendingPartyAction;
      this.pendingPartyAction = null;
      fn();
    }

    // びんびんビンタ右手: 中央円+3扇のうち2つ以上を踏んだら失敗(着弾時に1回)。
    // 扇の向きは各 mechanic の onLock で確定済み。
    if (this.bintaMulti && !this.bintaMulti.judged && this.tLoop >= this.bintaMulti.at) {
      this.bintaMulti.judged = true;
      const count = this.bintaMulti.mechs.filter((m) => SHAPES[m.shape].isHit(this.player, m.params)).length;
      const failed = count >= 2;
      if (failed) this.fails++;
      else this.successes++;
      this.lastResult = { name: "びんびんビンタ", failed, mode: "avoid", at: this.now };
    }

    // サンダガ: 1回目着弾後に MT が中央から出て ST が中央へ入れ替わる。
    if (this.thunderSwap && !this.thunderSwap.done && this.tLoop >= this.thunderSwap.at) {
      this.thunderSwap.done = true;
      const rr = this.radius * 0.5;
      const mt = this.allyIndexWithRole("MT");
      const st = this.allyIndexWithRole("ST");
      if (mt != null) this.allies[mt - 1].target = this.spreadHome(mt - 1, rr); // MT は元の散開位置へ
      if (st != null) this.allies[st - 1].target = { x: 0, y: 0 }; // ST が中央へ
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
