// 单文件 HTML（file:// 双击）端到端验证：内嵌示例曲载入、内嵌音色合成、导出 MP4、截图。
import puppeteer from 'puppeteer-core';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EDGE = process.env.MM_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = fileURLToPath(new URL('../scratch/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const html = fileURLToPath(new URL('../release/MusicMotion.html', import.meta.url));
const fileUrl = pathToFileURL(html).href;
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
const report = { fileUrl };

// 1) 打开：默认曲目、内嵌音色合成、播放推进
{
  const page = await browser.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push('console: ' + m.text()));
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => {
    // 只关心资源请求；模块动态 import 的 tauri 分块在浏览器路径下不会触发
    if (!r.url().startsWith('data:')) problems.push('requestfailed: ' + r.url() + ' ' + (r.failure()?.errorText || ''));
  });
  await page.goto(fileUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.__mm && window.__mm.state.model), { timeout: 30000 });
  await sleep(600);
  await page.screenshot({ path: OUT + 'file_01_open.png' });
  try {
    await page.waitForFunction(() => !!window.__mm.state.audio, { timeout: 60000 });
  } catch {
    problems.push('audio not ready within 60s');
  }
  await page.click('#playBtn');
  await sleep(1500);
  const t = await page.evaluate(() => window.__mm.state.currentTime);
  await page.click('#playBtn');
  report.open = await page.evaluate((t) => {
    const s = window.__mm.state;
    return {
      secure: window.isSecureContext,
      origin: location.origin,
      protocol: location.protocol,
      file: s.model.fileName,
      tracks: s.model.tracks.map((x) => `${x.name}(${x.notes.length})`),
      soundSource: s.soundSource,
      sf2Name: s.sf2Name,
      audio: !!s.audio,
      audioDur: s.audio ? +s.audio.duration.toFixed(2) : null,
      glError: window.__mm.glError(),
      tAfterPlay: t,
      midiApi: typeof navigator.requestMIDIAccess === 'function',
    };
  }, t);
  // 多轨 + 泳道 + 平滑 + 自定义色 + 跟镜截图
  await page.evaluate(() => {
    const mm = window.__mm;
    mm.setTrackUi(0, { visible: true });
    mm.setTrackUi(1, { visible: true, color: '#ff6b9d' });
    mm.seekTo(10);
  });
  await sleep(1500);
  await page.screenshot({ path: OUT + 'file_02_tracks.png' });
  await page.close();
}

// 2) 导出（file:// 下 WebCodecs + 内嵌音色）
{
  const page = await browser.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push('export console: ' + m.text()));
  page.on('pageerror', (e) => problems.push('export pageerror: ' + e.message));
  await page.goto(fileUrl + '?selftest=export&w=960&h=540&fps=30&limit=3&tracks=0,1&layout=lanes', {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(() => !!window.__exportResult, { timeout: 180000 });
  const res = await page.evaluate(async () => {
    const b = window.__exportBlob;
    if (!b) return { r: window.__exportResult, b64: null };
    const buf = new Uint8Array(await b.arrayBuffer());
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
    return { r: window.__exportResult, b64: btoa(s) };
  });
  if (res.b64) {
    const mp4 = Buffer.from(res.b64, 'base64');
    writeFileSync(OUT + 'file_selftest.mp4', mp4);
    const a = mp4.toString('latin1');
    report.export = {
      ...res.r,
      bytes: mp4.length,
      hasFtyp: a.includes('ftyp'),
      hasMoov: a.includes('moov'),
      hasAvc1: a.includes('avc1'),
      hasMp4a: a.includes('mp4a'),
    };
  } else report.export = res;
  await page.close();
}

await browser.close();
report.problems = problems;
writeFileSync(OUT + 'e2e-file-report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));