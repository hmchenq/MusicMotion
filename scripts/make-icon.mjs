// 生成 1024x1024 应用图标源图 app-icon.png（深色圆角底 + 音符式折线），供 `npx tauri icon` 派生各尺寸/ico。
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const S = 1024;
const px = new Uint8Array(S * S * 4);
const set = (x, y, r, g, b, a = 1) => {
  if (x < 0 || y < 0 || x >= S || y >= S) return;
  const i = (y * S + x) * 4;
  const ia = 1 - a;
  px[i] = px[i] * ia + r * a;
  px[i + 1] = px[i + 1] * ia + g * a;
  px[i + 2] = px[i + 2] * ia + b * a;
  px[i + 3] = 255;
};
// 背景：圆角方形 + 垂直渐变
const R = 220;
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const dx = Math.max(R - x, 0, x - (S - 1 - R));
    const dy = Math.max(R - y, 0, y - (S - 1 - R));
    const d = Math.hypot(dx, dy);
    if (d > R) continue;
    const cov = Math.min(1, R - d + 0.5);
    const t = y / S;
    const r = 7 + (13 - 7) * t;
    const g = 12 + (24 - 12) * t;
    const b = 26 + (52 - 26) * t;
    set(x, y, r, g, b, cov);
  }
}
// 折线（音高轮廓）：坐标按 1024 画布设计
const pts = [
  [150, 690], [270, 690], [270, 560], [400, 560], [400, 420], [520, 420],
  [520, 300], [630, 300], [630, 470], [740, 470], [740, 610], [870, 610],
];
function seg(ax, ay, bx, by, w, col) {
  const len = Math.hypot(bx - ax, by - ay);
  const n = Math.ceil(len);
  for (let i = 0; i <= n; i++) {
    const x = ax + ((bx - ax) * i) / n;
    const y = ay + ((by - ay) * i) / n;
    const rr = Math.ceil(w / 2 + 2);
    for (let yy = Math.floor(y - rr); yy <= y + rr; yy++) {
      for (let xx = Math.floor(x - rr); xx <= x + rr; xx++) {
        const dd = Math.hypot(xx - x, yy - y);
        const a = Math.max(0, Math.min(1, w / 2 - dd + 0.5));
        if (a <= 0) continue;
        set(xx, yy, col[0], col[1], col[2], a * col[3]);
      }
    }
  }
}
// 外发光
for (let k = 26; k >= 4; k -= 4) {
  for (let i = 0; i < pts.length - 1; i++) {
    const g = i < 3 ? [62, 230, 255] : i < 6 ? [150, 200, 255] : [255, 98, 210];
    seg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], k, [g[0], g[1], g[2], 0.05]);
  }
}
// 主线
for (let i = 0; i < pts.length - 1; i++) {
  const t = i / (pts.length - 2);
  const c = [62 + (255 - 62) * t, 230 + (98 - 230) * t, 255 + (210 - 255) * t];
  seg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 44, [...c, 1]);
}
// 节拍竖线
for (const x of [270, 520, 740]) seg(x, 250, x, 800, 6, [160, 200, 255, 0.35]);

// PNG 编码
const raw = Buffer.alloc((S * 4 + 1) * S);
for (let y = 0; y < S; y++) {
  raw[y * (S * 4 + 1)] = 0;
  Buffer.from(px.buffer, y * S * 4, S * 4).copy(raw, y * (S * 4 + 1) + 1);
}
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = fileURLToPath(new URL('../app-icon.png', import.meta.url));
writeFileSync(out, png);
console.log('icon source ->', out, png.length);