import { defineConfig } from "vite";

// GitHub Pages はサブパス配信(https://<user>.github.io/raid-trainer/)。
// dev は "/" のまま、build 時だけ base をリポジトリ名に合わせる。
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/raid-trainer/" : "/",
}));
