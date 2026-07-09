export interface Vec2 {
  x: number;
  y: number;
}

/**
 * ギミックの処理方針。
 * avoid=範囲回避, stand=塔踏み/集合点など「入っていないと失敗」, visual=判定なし(演出のみ)。
 */
export type GimmickMode = "avoid" | "stand" | "visual";

/**
 * 名前付きの個別ギミック定義(ライブラリの1エントリ)。
 * params の値は "$rand(...)" を含みうる(読み込み時に resolveParams で解決)。
 */
export interface GimmickDef {
  /** shape レジストリのキー(circle / donut / fan / line / cross / half …)。 */
  shape: string;
  /** 詠唱時間(秒)。予兆が見えてから発動までの猶予。 */
  cast: number;
  mode?: GimmickMode;
  params: Record<string, number | string>;
}

export type GimmickLibrary = Record<string, GimmickDef>;

/** タイムライン上の1手: 時刻 at にライブラリの gimmick を発生させる。 */
export interface GimmickStep {
  at: number;
  gimmick: string;
}

/**
 * ギミック以外のタイムラインイベント。
 * markers=マーカー付与のみ, kefkaHide=ケフカ消失, kefkaShow=ケフカ出現(ランダム8方向=基準),
 * banner=画面上にテキスト表示(text を dur 秒間, 既定4秒),
 * bossShow/bossHide=中央ボス「カオス」の出現/消失,
 * bossHoldFacing/bossReleaseFacing=ボスの向き変更ホールド/解除,
 * stGuide=ST を「ケフカ北西」へ誘導(ヴァーホリの向き誘導。自機STはヒント表示)。
 */
export type TimelineEventKind =
  | "markers" | "kefkaHide" | "kefkaShow" | "banner"
  | "bossShow" | "bossHide" | "bossHoldFacing" | "bossReleaseFacing"
  | "stGuide";
export interface EventStep {
  at: number;
  event: TimelineEventKind;
  /** banner のテキスト。 */
  text?: string;
  /** banner の表示秒数(既定4)。 */
  dur?: number;
}

export type SequenceStep = GimmickStep | EventStep;

/** ギミックステップかどうかの型ガード。 */
export function isGimmickStep(s: SequenceStep): s is GimmickStep {
  return "gimmick" in s;
}

export interface Timeline {
  id: string;
  title: string;
  arena: { radius: number };
  player: { start: [number, number] };
  /** 全ギミック発動後、ループ再開までの待ち時間(秒) */
  loopCooldown: number;
  sequence: SequenceStep[];
}
