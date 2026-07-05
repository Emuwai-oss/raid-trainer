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
export interface SequenceStep {
  at: number;
  gimmick: string;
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
