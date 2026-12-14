import '@fontsource/mitr/400.css';
import '@fontsource/mitr/500.css';
import '@fontsource/mitr/600.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/fredoka/700.css';
import './ui/style.css';
import { Engine } from './three/engine';
import { go, initFlow } from './game/flow';
import { registerAll } from './screens';
import { loadMiyu, preloadExtras } from './three/models/miyu';
import { dumpRecorded, loadBakedMeshes, startRecording } from './three/chars/meshBake';
import { LOOKS } from './three/chars/extra/character/looks';
import { G, setMenus } from './sim/GameState';
import { initSound } from './ui/sfx';
import { initCoopUI } from './screens/coopLobby';

async function start() {
  try {
    // never hold the page for more than 1.5s on fonts
    await Promise.race([
      new Promise((r) => setTimeout(r, 1500)),
      Promise.all([document.fonts.load('400 20px Mitr', 'ก'), document.fonts.load('600 20px Mitr', 'ก'), document.fonts.load('700 20px Fredoka', 'B'), document.fonts.load('600 20px Fredoka', 'B')]),
    ]);
  } catch {
    // fall back to system fonts
  }
  initSound();
  // the characters take a while to build (slower still on phones); doing it here, behind the loading
  // screen and one at a time, keeps the page responsive instead of freezing on a blank title screen
  const boot = document.getElementById('boot');
  // pre-built meshes (tools/bake-meshes.mjs) make this nearly instant; ?bake=1 records them instead
  const baking = import.meta.env.DEV && new URLSearchParams(location.search).has('bake');
  if (baking) startRecording();
  else await loadBakedMeshes((f, mb) => boot && (boot.textContent = f === null ? `🧋 กำลังโหลด... ${mb.toFixed(1)} MB` : `🧋 กำลังโหลด... ${Math.round(f * 60)}%`));
  await loadMiyu((done, total) => {
    if (boot) boot.textContent = `🧋 กำลังโหลด... ${60 + Math.round((done / total) * 40)}%`;
  });
  const app = document.getElementById('app')!;
  boot?.remove();
  const engine = new Engine(app);
  const ui = document.createElement('div');
  ui.id = 'ui';
  app.appendChild(ui);
  initFlow(engine);
  registerAll();
  initCoopUI();
  if (import.meta.env.DEV) {
    Object.assign(window, { __engine: engine, __go: go, __state: () => G, __setMenus: setMenus });
    void import('./dev/fixtures').then((f) => Object.assign(window, { __fixtures: f }));
  }
  // the title (cover) screen is the first thing shown
  go(new URLSearchParams(location.search).get('screen') ?? 'title');
  // the background cast is built after the title is up, one at a time
  const extras = preloadExtras(Object.values(LOOKS));
  if (baking) void extras.then(() => Object.assign(window, { __bakeDone: true, __bakeDump: dumpRecorded }));
}

start();
