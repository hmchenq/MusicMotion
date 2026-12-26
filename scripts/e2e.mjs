// 无头 Edge 端到端验证：截图、交互、多轨、平滑/幅度、键盘演奏/跟弹、导出 MP4。
// 先启动预览服务器（npm run preview -- --port 4173），再运行：node scripts/e2e.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EDGE = process.env.MM_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.MM_URL || 'http://127.0.0.1:4173';
const OUT = fileURLToPath(new URL('../scratch/', import.meta.url));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: true,
  args: [
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--disable-extensions',
    '--mute-audio',
  ],
  defaultViewport: { width: 1680, height: 960, deviceScaleFactor: 1 },
});

const problems = [];
function watch(page, tag) {
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`[${tag}] console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`[${tag}] HTTP ${r.status()} ${r.url()}`);
  });
}

async function open(query, { waitAudio = false, extraWait = 900 } = {}) {
  const page = await browser.newPage();
  watch(page, query);
  await page.goto(`${BASE}/${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.__mm && window.__mm.state.model && window.__mm.state.trackUi.length), {
    timeout: 40000,
  });
  if (waitAudio) {
    try {
      await page.waitForFunction(() => !!window.__mm.state.audio, { timeout: 90000 });
    } catch {
      problems.push(`[${query}] audio not ready within 90s`);
    }
  }
  await sleep(extraWait);
  return page;
}

async function info(page) {
  return page.evaluate(() => {
    const mm = window.__mm;
    const v = mm.getView();
    const s = mm.state;
    const labels = mm.getTrackLabels();
    return {
      theme: s.themeId,
      camera: s.cameraMode,
      layout: s.layoutMode,
      t: +s.currentTime.toFixed(3),
      duration: +s.model.duration.toFixed(2),
      modelTracks: s.model.tracks.map((t) => `${t.name}(${t.notes.length})`),
      audible: mm.audibleTrackIndexes(),
      renderLabels: labels,
      canvas: [v.width, v.height],
      pxPerBeat: +v.pxPerBeat.toFixed(2),
      pxPerSemitone: +v.pxPerSemitone.toFixed(2),
      playheadX: +v.playheadX.toFixed(2),
      glError: mm.glError(),
      audio: !!s.audio,
      soundSource: s.soundSource,
    };
  });
}

const report = {};

// 1) 全景 · 夜光（单轨） + 播放/暂停
{
  const page = await open('?t=8&theme=night&camera=overview', { waitAudio: true });
  report.overviewNight = await info(page);
  await page.screenshot({ path: OUT + 'shot_01_overview_night.png' });

  await page.click('#playBtn');
  await sleep(1600);
  const t1 = await page.evaluate(() => window.__mm.state.currentTime);
  await page.click('#playBtn');
  await sleep(200);
  const t2 = await page.evaluate(() => window.__mm.state.currentTime);
  await sleep(400);
  const t3 = await page.evaluate(() => window.__mm.state.currentTime);
  report.playback = { tAfter1600ms: +t1.toFixed(2), pausedAt: +t2.toFixed(2), stillAt: +t3.toFixed(2) };
  await page.close();
}

// 2) 跟镜 · 夜光（单轨）
{
  const page = await open('?t=5&theme=night&camera=follow');
  report.followNight = await info(page);
  await page.screenshot({ path: OUT + 'shot_02_follow_night.png' });
  await page.close();
}

// 3) 多轨同屏 · 泳道分排（右手旋律 + 左手伴奏，跟镜）
{
  const page = await open('?t=10&theme=night&camera=follow&tracks=0,1&layout=lanes');
  await sleep(300);
  report.lanesMulti = await info(page);
  await page.screenshot({ path: OUT + 'shot_03_lanes_multi.png' });
  await page.close();
}

// 4) 多轨同屏 · 叠加对比 + 自定义轨道颜色
{
  const page = await open('?t=10&theme=paper&camera=follow&tracks=0,1&layout=overlay');
  await page.evaluate(() => window.__mm.setTrackUi(1, { color: '#b23a48' }));
  await sleep(500);
  report.overlayCustom = await info(page);
  await page.screenshot({ path: OUT + 'shot_04_overlay_custom.png' });
  await page.close();
}

// 5) 平滑曲线 + 音高幅度 160%
{
  const page = await open('?t=5&theme=night&camera=follow&smooth=160&pitchZoom=160');
  report.smoothZoom = await info(page);
  await page.screenshot({ path: OUT + 'shot_05_smooth_zoom.png' });
  await page.close();
}

// 6) MIDI 键盘：实时演奏（电脑键盘事件）→ 结束并保留
{
  const page = await open('?t=0&theme=night&camera=follow');
  await page.click('#liveModeSeg button[data-mode="solo"]');
  await sleep(200);
  const seq = ['KeyA', 'KeyD', 'KeyG', 'KeyK'];
  for (let i = 0; i < seq.length; i++) {
    await page.keyboard.down(seq[i]);
    await sleep(260);
    await page.keyboard.up(seq[i]);
    await sleep(60);
  }
  await sleep(350);
  await page.screenshot({ path: OUT + 'shot_06_live_solo.png' });
  report.liveSolo = await page.evaluate(() => {
    const s = window.__mm.state.live;
    return { notes: s.soloNotes.length, active: s.soloActive, mode: s.mode };
  });
  await page.click('#liveFinish');
  await sleep(700);
  report.liveSoloAfterFinish = await page.evaluate(() => {
    const s = window.__mm.state;
    return {
      mode: s.live.mode,
      file: s.model && s.model.fileName,
      notes: s.model && s.model.tracks[0].notes.length,
      duration: s.model && +s.model.duration.toFixed(2),
    };
  });
  await page.close();
}

// 7) MIDI 键盘：跟弹对比（播放中模拟输入）
{
  const page = await open('?t=0&theme=night&camera=follow&tracks=0,1&layout=lanes');
  await page.click('#liveModeSeg button[data-mode="overlay"]');
  await sleep(150);
  await page.click('#playBtn');
  await sleep(500);
  const notes = [64, 67, 72, 67, 64];
  for (const m of notes) {
    await page.evaluate((midi) => window.__mm.liveNoteOn(midi, 0.9), m);
    await sleep(230);
    await page.evaluate((midi) => window.__mm.liveNoteOff(midi), m);
  }
  await sleep(200);
  await page.screenshot({ path: OUT + 'shot_07_live_overlay.png' });
  report.liveOverlay = await page.evaluate(() => {
    const s = window.__mm.state;
    return {
      overlayNotes: s.live.overlayNotes.length,
      labels: window.__mm.getTrackLabels(),
      t: +s.currentTime.toFixed(2),
      playing: s.playing,
    };
  });
  await page.click('#playBtn');
  await page.close();
}

// 8) Web MIDI 探测（无头环境可能没有权限，仅记录结果，不计入 problems）
{
  const page = await open('?t=0');
  report.midiProbe = await page.evaluate(async () => {
    const has = typeof navigator.requestMIDIAccess === 'function';
    if (!has) return { has: false };
    try {
      const ok = await window.__mm.enableMidi();
      const s = window.__mm.state;
      return {
        has: true,
        enabled: ok,
        inputs: s.midi.inputs.map((p) => p.name),
        outputs: s.midi.outputs.map((p) => p.name),
        soundSource: s.soundSource,
        note: document.getElementById('midiNote').textContent,
      };
    } catch (e) {
      return { has: true, error: String(e && e.message ? e.message : e) };
    }
  });
  await page.close();
}

// 9) 导出 MP4 自测（多轨泳道 960x540 30fps 3 秒，带声轨）
{
  const page = await browser.newPage();
  watch(page, 'export');
  const q = process.env.MM_EXPORT_QUERY || 'selftest=export&w=960&h=540&fps=30&limit=3&tracks=0,1&layout=lanes&camera=follow';
  await page.goto(`${BASE}/?${q}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__exportResult, { timeout: 240000 });
  const res = await page.evaluate(async () => {
    const r = window.__exportResult;
    const b = window.__exportBlob;
    if (!b) return { r, file: null };
    const buf = new Uint8Array(await b.arrayBuffer());
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
    return { r, type: b.type, b64: btoa(s) };
  });
  if (res.b64) {
    const mp4 = Buffer.from(res.b64, 'base64');
    const f = OUT + 'selftest.mp4';
    writeFileSync(f, mp4);
    const ascii = mp4.toString('latin1');
    report.export = {
      ...res.r,
      bytes: mp4.length,
      hasFtyp: ascii.includes('ftyp'),
      hasMoov: ascii.includes('moov'),
      hasAvc1: ascii.includes('avc1'),
      hasMp4a: ascii.includes('mp4a'),
      file: f,
    };
  } else {
    report.export = res;
  }
  await page.close();
}

await browser.close();
report.problems = problems;
writeFileSync(OUT + 'e2e-report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));