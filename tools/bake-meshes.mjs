// Records every character mesh into public/meshes.bin, so the game loads them instead of building
// them in the browser (see src/three/chars/meshBake.ts). Run it after changing a character's shape:
//
//   npm run bake
//
// It starts its own dev server, opens the game with ?bake=1 in headless Chrome, waits until the
// main cast and the whole background cast are built, and writes the dump.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const port = 5179;
const out = resolve('public/meshes.bin');
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { shell: true, stdio: 'ignore' });
try {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  for (let i = 0; ; i++) {
    try {
      await page.goto(`http://localhost:${port}/?bake=1`);
      break;
    } catch (e) {
      if (i > 60) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  // vite may reload the page once while it optimises dependencies on a first run: just wait again
  let bytes;
  for (let tries = 0; !bytes; tries++) {
    try {
      await page.waitForFunction(() => window.__bakeDone, null, { timeout: 600_000, polling: 1000 });
      // base64 in pieces: one big array would be too much for the page-to-node bridge
      bytes = Buffer.from(
        await page.evaluate(async () => {
          const d = await window.__bakeDump();
          let s = '';
          for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
          return btoa(s);
        }),
        'base64',
      );
    } catch (e) {
      if (tries >= 3) throw e;
    }
  }
  writeFileSync(out, bytes);
  console.log(`wrote ${out} (${(bytes.length / 1024 / 1024).toFixed(2)} MB)`);
  await browser.close();
} finally {
  // shell: true on Windows means killing the shell leaves vite running, so kill the whole tree
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else server.kill();
}
