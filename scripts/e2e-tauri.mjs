// Tauri exe 端到端验证：启动 release/MusicMotion.exe（WebView2 开远程调试端口），
// 用 puppeteer-core 连接：确认 Tauri 环境、内嵌前端加载、Rust midir 命令可用、导出 MP4、截图。
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXE = process.env.MM_EXE || fileURLToPath(new URL('../src-tauri/target/release/MusicMotion.exe', import.meta.url));
const OUT = fileURLToPath(new URL('../scratch/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!existsSync(EXE)) throw new Error('exe not found: ' + EXE);

const child = spawn(EXE, [], {
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222 --remote-allow-origins=* --autoplay-policy=no-user-gesture-required',
  },
  detached: false,
  stdio: 'ignore',
});

const report = { exe: EXE, exeBytes: statSync(EXE).size, problems: [] };
let browser = null;
try {
  let connected = false;
  for (let i = 0; i < 40 && !connected; i++) {
    await sleep(750);
    try {
      browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
      connected = true;
    } catch {
      /* retry */
    }
  }
  if (!connected) throw new Error('could not connect to WebView2 remote debugging port');

  // 找到主页面
  let page = null;
  for (let i = 0; i < 30 && !page; i++) {
    const pages = await browser.pages();
    page = pages.find((p) => /tauri\.localhost|localhost/.test(p.url()) && !p.url().startsWith('devtools')) || null;
    if (!page) await sleep(400);
  }
  if (!page) throw new Error('app page not found: ' + (await browser.pages()).map((p) => p.url()).join(', '));
  report.url = page.url();

  page.on('console', (m) => m.type() === 'error' && report.problems.push('console: ' + m.text()));
  page.on('pageerror', (e) => report.problems.push('pageerror: ' + e.message));

  await page.waitForFunction(() => !!(window.__mm && window.__mm.state.model), { timeout: 30000 });
  await sleep(500);
  await page.screenshot({ path: OUT + 'tauri_01_open.png' });

  // 等内嵌音色离线合成
  try {
    await page.waitForFunction(() => !!window.__mm.state.audio, { timeout: 90000 });
  } catch {
    report.problems.push('audio not ready within 90s');
  }

  // Rust midir：列端口 / 打开 GS 输出发一个 note-off（不发声）再关闭 / 打开输入再关闭
  report.midi = await page.evaluate(async () => {
    const inv = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
    const out = {};
    try {
      out.list = await inv('midi_list');
    } catch (e) {
      out.listError = String(e);
      return out;
    }
    const gs = (out.list.outputs || []).find((p) => /gs\s*wavetable/i.test(p.name)) || (out.list.outputs || [])[0];
    if (gs) {
      try {
        out.openedOut = await inv('midi_open_output', { id: gs.id });
        await inv('midi_send', { bytes: [0x80, 60, 0] });
        await inv('midi_close_output');
        out.outOk = true;
      } catch (e) {
        out.outError = String(e);
      }
    }
    const inp = (out.list.inputs || [])[0];
    if (inp) {
      try {
        out.openedIn = await inv('midi_open_input', { id: inp.id });
        await new Promise((r) => setTimeout(r, 300));
        await inv('midi_close_input');
        out.inOk = true;
      } catch (e) {
        out.inError = String(e);
      }
    }
    return out;
  });

  // 通过前端封装再点一次「连接 MIDI 设备 / 系统音源」，验证 TauriMidiBackend 全链路
  report.enableMidi = await page.evaluate(async () => {
    const mm = window.__mm;
    const ok = await mm.enableMidi();
    const s = mm.state;
    return {
      ok,
      isTauri: '__TAURI_INTERNALS__' in window,
      inputs: s.midi.inputs.map((p) => p.name),
      outputs: s.midi.outputs.map((p) => p.name),
      soundSource: s.soundSource,
      note: document.getElementById('midiNote').textContent,
    };
  });

  // 多轨 + 泳道 + 跟镜渲染检查
  report.render = await page.evaluate(() => {
    const mm = window.__mm;
    mm.setTrackUi(1, { visible: true });
    mm.seekTo(10);
    return { labels: mm.getTrackLabels(), audible: mm.audibleTrackIndexes(), glError: mm.glError() };
  });
  await sleep(600);
  await page.screenshot({ path: OUT + 'tauri_02_tracks.png' });

  // 实时演奏（电脑键盘事件，验证 WebView2 键盘路径）
  await page.click('#liveModeSeg button[data-mode="solo"]');
  await sleep(150);
  for (const k of ['KeyA', 'KeyD', 'KeyG']) {
    await page.keyboard.down(k);
    await sleep(220);
    await page.keyboard.up(k);
    await sleep(60);
  }
  await sleep(200);
  report.liveSolo = await page.evaluate(() => ({ notes: window.__mm.state.live.soloNotes.length, active: window.__mm.state.live.soloActive }));
  await page.click('#liveFinish');
  await sleep(500);
  report.liveKeep = await page.evaluate(() => ({ file: window.__mm.state.model.fileName, notes: window.__mm.state.model.tracks[0].notes.length }));

  // 导出 960x540@30fps 3 秒（WebView2 的 WebCodecs + 内嵌 SoundFont）
  const res = await page.evaluate(async () => {
    const mm = window.__mm;
    mm.state.exportOverride = { w: 960, h: 540, fps: 30 };
    mm.state.exportLimitSec = 3;
    try {
      const blob = await mm.doExport();
      if (!blob) return { ok: false };
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      const CH = 0x8000;
      for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
      return { ok: true, size: blob.size, type: blob.type, b64: btoa(s) };
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  });
  if (res.b64) {
    const mp4 = Buffer.from(res.b64, 'base64');
    writeFileSync(OUT + 'tauri_selftest.mp4', mp4);
    const a = mp4.toString('latin1');
    report.export = { ok: res.ok, bytes: mp4.length, type: res.type, hasFtyp: a.includes('ftyp'), hasMoov: a.includes('moov'), hasAvc1: a.includes('avc1'), hasMp4a: a.includes('mp4a') };
  } else report.export = res;
} catch (e) {
  report.problems.push('fatal: ' + String(e && e.stack ? e.stack : e));
} finally {
  try {
    if (browser) await browser.disconnect();
  } catch {}
  try {
    child.kill();
  } catch {}
}

writeFileSync(OUT + 'e2e-tauri-report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(0);