// パーティロール: タンク(MT/ST)/ヒーラー(H1/H2)/DPS(D1-D4)。
// FF14の8人PT構成。自機は1ロールを選び、AI7人が残りを担当する。

export type Role = "MT" | "ST" | "H1" | "H2" | "D1" | "D2" | "D3" | "D4";
export type RoleCategory = "tank" | "healer" | "dps";

/** 8人分のロール(固定順)。 */
export const ROLES: Role[] = ["MT", "ST", "H1", "H2", "D1", "D2", "D3", "D4"];

/** ロール → カテゴリ。 */
export const ROLE_CATEGORY: Record<Role, RoleCategory> = {
  MT: "tank", ST: "tank",
  H1: "healer", H2: "healer",
  D1: "dps", D2: "dps", D3: "dps", D4: "dps",
};

/** カテゴリ → アイコンカラー。 */
export const CATEGORY_COLOR: Record<RoleCategory, string> = {
  tank: "#4aa3ff", // 青
  healer: "#54d18a", // 緑
  dps: "#e5484d", // 赤
};

/** ロールの表示色。 */
export function roleColor(role: Role): string {
  return CATEGORY_COLOR[ROLE_CATEGORY[role]];
}
