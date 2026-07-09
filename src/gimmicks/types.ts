import type { Vec2 } from "../types";

/** 解決済みパラメータ($rand 展開後)。 */
export type Params = Record<string, number | string>;

/** onLock 時のコンテキスト(発動瞬間の状態)。 */
export interface LockCtx {
  player: Vec2;
  radius: number;
  tethers: { src: Vec2; targetIdx: number }[];
  actorPos(idx: number): Vec2;
  /** フィールド中心に最も近いアクター(自機/AI)の現在位置。 */
  closestToCenter(): Vec2;
}

export interface ShapeStyle {
  fill: string;
  stroke: string;
}

/** 描画ヘルパ。回転グループ内(原点中心)で描くための座標変換とクリップを提供する。 */
export interface Painter {
  ctx: CanvasRenderingContext2D;
  scale: number;
  arenaPx: number;
  /** ワールド座標 → 回転グループ内ローカル座標(y下向き)。 */
  local(x: number, y: number): [number, number];
  /** アリーナ円でクリップする(要 ctx.save/restore は呼び出し側の責務)。 */
  clipArena(): void;
}

/** 描画時の時間情報。順次展開する演出系ギミック用。 */
export interface DrawInfo {
  /** 発生(startAt)からの経過秒。 */
  t: number;
  /** 詠唱進捗 0..1。 */
  progress: number;
  /** 現在フェーズ(cast=予兆中 / detonate=着弾中)。予兆なし演出の抑制に使う。 */
  phase: "cast" | "detonate";
}

/** ギミックが盤面/キャラに及ぼせる副作用(出現時などに呼ぶ)。 */
export interface Effects {
  /** 自キャラにサイコロ(数字)マーカーを付与する。 */
  assignDice(value: number): void;
  /**
   * 自+AI7人へ 1..count を重複なく割当し、各自を angleOf(dice) 方向の外周へ散開させる。
   * 戻り値は自キャラに割り当たったサイコロ値。
   */
  setupParty(count: number, angleOf: (dice: number) => number): number;
  /** 画面へのコール(基準方向 baseDeg・散開が時計回りか spreadCW)を表示する。 */
  setCallout(baseDeg: number, spreadCW: boolean): void;
  /** AI(count-1人)を中央に固定配置する。 */
  spawnAlliesAtCenter(count: number): void;
  /**
   * パーティを用意する。未生成なら中央配置+優先度付与、
   * 既に存在すれば中央へ再集合させマーカーは維持する
   * (タイムライン連戦で最初に付与したマーカーを使い回すため)。
   */
  ensureParty(count: number): void;
  /** 各 source から、ランダムなキャラへ伸びるテザーを張る。 */
  spawnTethers(sources: { x: number; y: number }[]): void;
  /** 自+AI全員へ優先度マーカー(アタック/バインド/ストップ)を重複なく付与する。 */
  assignPriorities(): void;
  /** テザーAoEを firstDelay 秒後から interval 秒間隔で count 回発火・判定するよう予約。 */
  scheduleTetherAoE(firstDelay: number, interval: number, count: number, width: number): void;
  /**
   * ダミング開始: パーティを散開させ、カオス(ボス)を用意して ST 方向を向かせ、
   * 詠唱中の向きをホールド。確定した向きを params.angle に書き込む(半面の基準)。
   */
  startDamming(params: Params): void;
  /**
   * ヴァーホリ開始: カオスを ST 方向へ向かせ全編向き固定。ランダムに縦/横パターンで
   * 前後・左右の90°扇(対向2扇)を 5.5s→7.5s に2連発。パターン名をバナー表示。
   */
  startVertHori(params: Params): void;
  /**
   * サンダガ開始: AI7人を半径半分へ散開させ MT を中央へ(1回目ベイト)。
   * 5s→8s に「最も中央に近いアクター」中心の即着弾円を2発、1回目着弾後に MT↔ST を入れ替え。
   */
  startThunder(): void;
  /** ケフカ(基準位置)を外周方向 deg に出現させる。 */
  spawnKefka(deg: number): void;
  /**
   * びんびんビンタを開始する。ケフカが side の腕を上げ、パーティを散開させ、
   * 上げた腕側に3円 → 中央円+ランダム対象への扇 を時限攻撃として仕込む。
   */
  startBinta(side: "left" | "right", params: Params): void;
  /**
   * ケフカ(基準位置)を用意する。既に出ていればそれを維持し、
   * 無ければ deg で出す(タイムラインでは kefkaShow イベントが基準を設定するため、
   * ギミック側はそれを上書きしない。単体プレビューでは deg で出る)。
   */
  ensureKefka(deg: number): void;
  /** 現在のケフカ基準方向(度)。未出現は null。線の向きを実ケフカに合わせる用。 */
  kefkaDir(): number | null;
  /**
   * 優先度マーカー付きのパーティを外周へ散開配置する(単体ギミック用)。
   * 既にマーカーがあればロール対応で維持し、無ければ新規割当する。
   */
  spawnMarkedParty(): void;
  /**
   * P1専用: フェーズ1で west から1本(アタック1・反時計誘導)、
   * フェーズ2(1回目攻撃後)で south→アタック1・east→アタック2 を時計誘導。
   */
  setupP1(
    west: { x: number; y: number },
    south: { x: number; y: number },
    east: { x: number; y: number },
    offsetDeg: number,
    guideR: number,
  ): void;
  /**
   * P4専用: フェーズ1で east→ストップ1・south→ストップ2 の2本、
   * フェーズ2(1回目攻撃後)で west→ストップ2 の1本を張る。
   */
  setupP4(
    east: { x: number; y: number },
    south: { x: number; y: number },
    west: { x: number; y: number },
    offsetDeg: number,
    guideR: number,
  ): void;
  /**
   * 正規処理: ケフカ基準の時計回り順で initialKind の1/2/3 が各テザーを取り誘導。
   * 交換(n回目攻撃後)では swapKind の n が取る。
   */
  resolveTethers(initialKind: string, swapKind: string, offsetDeg: number, guideR: number): void;
}

/** 個別ギミック = 判定 + 描画 (+ 任意の副作用)。shape ごとに1実装。 */
export interface ShapeDef {
  /** 発動時、位置が形状の内側かどうか。 */
  isHit(p: Vec2, params: Params): boolean;
  draw(pt: Painter, params: Params, style: ShapeStyle, info: DrawInfo): void;
  /** 出現(startAt到達)時に1回呼ばれる副作用。 */
  onAppear?(fx: Effects, params: Params): void;
  /** onAssign を呼ぶ時刻(startAtからの相対秒)。サイコロ確定など遅延付与用。 */
  assignAt?(params: Params): number;
  /** assignAt 到達時に1回呼ばれる副作用。 */
  onAssign?(fx: Effects, params: Params): void;
  /** onCall を呼ぶ時刻(startAtからの相対秒)。画面コール表示用。 */
  callAt?(params: Params): number;
  /** callAt 到達時に1回呼ばれる副作用。 */
  onCall?(fx: Effects, params: Params): void;
  /** onLock を呼ぶ時刻(startAtからの相対秒)。狙いのスナップショット用。 */
  lockAt?(params: Params): number;
  /** lockAt 到達時に1回、その瞬間の状態で呼ばれる(狙いの固定など)。 */
  onLock?(params: Params, ctx: LockCtx): void;
}

/** save → アリーナclip → スタイル設定 → fn → restore の定型をまとめる。 */
export function withClip(
  pt: Painter,
  style: ShapeStyle,
  fn: (ctx: CanvasRenderingContext2D) => void,
): void {
  const { ctx } = pt;
  ctx.save();
  pt.clipArena();
  ctx.fillStyle = style.fill;
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = 2;
  fn(ctx);
  ctx.restore();
}
