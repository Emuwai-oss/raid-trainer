import "./style.css";
import gimmicksData from "./data/gimmicks.json";
import timelinesData from "./data/timelines.json";
import type { GimmickLibrary, SequenceStep, Timeline, Vec2 } from "./types";
import { Engine } from "./engine";
import { Renderer } from "./render";
import { Input } from "./input";
import { ROLES, roleColor } from "./role";

const library = gimmicksData as GimmickLibrary;
const timelines = timelinesData as unknown as Record<string, Timeline>;

const ARENA_RADIUS = 20;
const PREVIEW_START: Vec2 = { x: 0, y: 0 };

const canvas = document.getElementById("arena") as HTMLCanvasElement;
const select = document.getElementById("content") as HTMLSelectElement;
const engine = new Engine(ARENA_RADIUS, library);
const renderer = new Renderer(canvas, engine);

const input = new Input((key) => {
  if (key === " ") engine.togglePause();
  else if (key === "r") engine.resetStats();
});

// ── コンテンツ選択(タイムライン全体 / 個別ギミック)──────────────
function loadTimeline(t: Timeline): void {
  engine.setContent(t.title, t.sequence, t.loopCooldown, {
    x: t.player.start[0],
    y: t.player.start[1],
  });
}

function loadGimmick(name: string): void {
  const steps: SequenceStep[] = [{ at: 1.0, gimmick: name }];
  engine.setContent(name, steps, 1.0, PREVIEW_START);
}

function populateSelect(): void {
  const tlGroup = document.createElement("optgroup");
  tlGroup.label = "タイムライン";
  for (const [key, t] of Object.entries(timelines)) {
    const o = document.createElement("option");
    o.value = `tl:${key}`;
    o.textContent = t.title;
    tlGroup.appendChild(o);
  }
  const gGroup = document.createElement("optgroup");
  gGroup.label = "個別ギミック";
  for (const name of Object.keys(library)) {
    const o = document.createElement("option");
    o.value = `gm:${name}`;
    o.textContent = name;
    gGroup.appendChild(o);
  }
  select.append(tlGroup, gGroup);
}

function applySelection(value: string): void {
  const [kind, key] = [value.slice(0, 2), value.slice(3)];
  if (kind === "tl") loadTimeline(timelines[key]);
  else loadGimmick(key);
}

populateSelect();
select.addEventListener("change", () => applySelection(select.value));
applySelection(select.value); // 初期表示

// ピクミン無効モード(AI非表示)トグル
const hideAllies = document.getElementById("hide-allies") as HTMLInputElement;
hideAllies.addEventListener("change", () => {
  renderer.hideAllies = hideAllies.checked;
});

// スタートボタン(押すとギミック開始 / 実行中は最初からやり直し)
const startBtn = document.getElementById("start-btn") as HTMLButtonElement;
startBtn.addEventListener("click", () => engine.start());

// ── ロール選択ボタン(自機ロール。AIは残り7ロール)──────────────
const roleSelect = document.getElementById("role-select") as HTMLDivElement;
const roleButtons = ROLES.map((role) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = role;
  b.style.setProperty("--role-color", roleColor(role));
  b.classList.toggle("active", role === engine.playerRole);
  b.addEventListener("click", () => {
    engine.setPlayerRole(role);
    roleButtons.forEach((btn) => btn.classList.toggle("active", btn === b));
  });
  roleSelect.appendChild(b);
  return b;
});

// ── マウスドラッグ(横方向)でカメラを無段階回転 ──────────────────
const DRAG_SENS = 0.3; // deg / px
let dragging = false;
let lastX = 0;
canvas.style.cursor = "grab";
canvas.addEventListener("pointerdown", (e) => {
  dragging = true;
  lastX = e.clientX;
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor = "grabbing";
});
canvas.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  engine.rotateCameraRight((e.clientX - lastX) * DRAG_SENS);
  lastX = e.clientX;
});
const endDrag = (): void => {
  dragging = false;
  canvas.style.cursor = "grab";
};
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);

// デバッグ用フック(開発時のみ)
if (import.meta.env.DEV) {
  Object.assign(window as object, { engine, renderer });
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  engine.update(dt, input);
  renderer.draw();
  startBtn.textContent = engine.running ? "リスタート" : "スタート";
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
