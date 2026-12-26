// 在无头 Edge 里解码导出的 MP4，抽一帧存成 PNG，验证“导出的视频本身能播、画面正确”。
// 运行：node scripts/verify-mp4.mjs [mp4路径] [时间秒]
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = fileURLToPath(new URL('../scratch/', import.meta.url));
const mp4Path = process.argv[2] || OUT + 'selftest.mp4';
const at = Number(process.argv[3] || 1.2);
const b64 = readFileSync(mp4Path).toString('base64');

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-first-run'],
});
const page = await browser.newPage();
await page.goto('about:blank');
const res = await page.evaluate(async (b64, at) => {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u8], { type: 'video/mp4' }));
  const v = document.createElement('video');
  v.muted = true;
  v.src = url;
  await new Promise((ok, bad) => {
    v.onloadeddata = ok;
    v.onerror = () => bad(new Error('video decode error: ' + (v.error && v.error.message)));
  });
  const duration = v.duration;
  const size = [v.videoWidth, v.videoHeight];
  // 播一小段，确认推进正常
  await v.play();
  await new Promise((r) => setTimeout(r, 400));
  v.pause();
  const playedTo = v.currentTime;
  v.currentTime = at;
  await new Promise((ok) => (v.onseeked = ok));
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  const ctx = c.getContext('2d');
  ctx.drawImage(v, 0, 0);
  // 用像素统计粗判“不是纯黑/纯色”
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let lit = 0;
  for (let i = 0; i < d.length; i += 4 * 37) if (d[i] + d[i + 1] + d[i + 2] > 90) lit++;
  return { duration, size, playedTo, png: c.toDataURL('image/png'), lit };
}, b64, at);
writeFileSync(OUT + 'mp4_frame.png', Buffer.from(res.png.split(',')[1], 'base64'));
console.log(JSON.stringify({ duration: res.duration, size: res.size, playedTo: +res.playedTo.toFixed(2), litSamples: res.lit, frame: OUT + 'mp4_frame.png' }));
await browser.close();