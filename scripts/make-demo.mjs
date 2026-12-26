// 生成示例 MIDI：右手旋律（含三度叠置/断奏/休止/收尾大和弦）+ 左手柱式和弦，96→126 BPM 变速。
// 纯手写 SMF（Format 1），不依赖第三方库：node scripts/make-demo.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(__dirname, '../public/demo/demo.mid');

const PPQ = 480;
const BPM1 = 96;
const BPM2 = 126;
const BEAT2_START = 32; // 第 9 小节换速

const n = (name) => {
  const map = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
  const m = /^([A-G]#?)(-?\d)$/.exec(name);
  if (!m) throw new Error('bad note ' + name);
  return 12 * (Number(m[2]) + 1) + map[m[1]];
};

function vlq(v) {
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}
const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u16 = (v) => [(v >>> 8) & 255, v & 255];

function chunk(id, data) {
  return [...Buffer.from(id, 'ascii'), ...u32(data.length), ...data];
}
function metaText(type, text) {
  const b = [...Buffer.from(text, 'utf8')];
  return [0xff, type, ...vlq(b.length), ...b];
}

/** events: [{tick, order, bytes}] → 轨道字节（含 End of Track） */
function encodeTrack(events) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const out = [];
  let prev = 0;
  for (const ev of events) {
    out.push(...vlq(ev.tick - prev), ...ev.bytes);
    prev = ev.tick;
  }
  out.push(0x00, 0xff, 0x2f, 0x00);
  return out;
}

const beatToTick = (b) => Math.round(b * PPQ);

// ---------------- 乐曲数据 ----------------
// 右手：[起始拍, 时值(拍), 音高, 力度]
const melody = [
  // bar 1 (C)
  [0, 1, n('E4'), 70], [1, 1, n('G4'), 75], [2, 1.5, n('C5'), 86], [3.5, 0.5, n('E5'), 94],
  // bar 2 (Am)
  [4, 0.5, n('D5'), 80], [4.5, 0.5, n('C5'), 72], [5, 1, n('A4'), 68], [6, 0.5, n('A4'), 58],
  [6.5, 0.5, n('C5'), 66], [7, 1, n('E4'), 62],
  // bar 3 (F)
  [8, 1, n('F4'), 70], [9, 1, n('A4'), 74], [10, 1.5, n('C5'), 82], [11.5, 0.5, n('A4'), 70],
  // bar 4 (G) —— 三度叠置
  [12, 0.5, n('G4'), 68], [12.5, 0.5, n('A4'), 72], [13, 1, n('B4'), 78],
  [14, 2, n('D5'), 86], [14, 2, n('B4'), 72],
  // bar 5 (C)
  [16, 1, n('E5'), 92], [17, 0.5, n('D5'), 82], [17.5, 0.5, n('C5'), 78], [18, 1, n('G4'), 70], [19, 1, n('C5'), 80],
  // bar 6 (Em) —— 中间两个断奏
  [20, 0.5, n('B4'), 76], [20.5, 0.5, n('G4'), 66], [21, 0.3, n('E4'), 62], [22, 0.3, n('G4'), 64],
  [22.5, 0.5, n('B4'), 70], [23, 1, n('E5'), 84],
  // bar 7 (F)
  [24, 1, n('A4'), 72], [25, 1, n('C5'), 80], [26, 0.5, n('A4'), 68], [26.5, 0.5, n('F4'), 62], [27, 1, n('A4'), 72],
  // bar 8 (G)
  [28, 0.5, n('B4'), 74], [28.5, 0.5, n('D5'), 80], [29, 1, n('G5'), 94], [29, 1, n('B4'), 70],
  [30, 1, n('G5'), 90], [31, 1, n('F5'), 84],
  // ---- 第 9 小节起 126 BPM ----
  // bar 9 (C)
  [32, 1, n('E5'), 88], [33, 0.5, n('E5'), 76], [33.5, 0.5, n('D5'), 72], [34, 1, n('C5'), 80], [35, 1, n('G4'), 68],
  // bar 10 (Am)
  [36, 0.5, n('A4'), 70], [36.5, 0.5, n('C5'), 76], [37, 1, n('E5'), 86], [38, 1, n('C5'), 76], [39, 1, n('A4'), 68],
  // bar 11 (F)
  [40, 1, n('F4'), 66], [41, 0.5, n('A4'), 72], [41.5, 0.5, n('C5'), 80], [42, 1, n('F5'), 90], [43, 1, n('E5'), 84],
  // bar 12 (G) —— 第 4 拍休止
  [44, 1, n('D5'), 78], [45, 1, n('B4'), 72], [46, 1, n('G4'), 64],
  // bar 13 (C)
  [48, 1.5, n('C5'), 84], [49.5, 0.5, n('E5'), 88], [50, 1, n('G5'), 96], [50, 1, n('E5'), 72], [51, 1, n('E5'), 82],
  // bar 14 (Em)
  [52, 0.5, n('D5'), 76], [52.5, 0.5, n('E5'), 80], [53, 1, n('B4'), 72], [54, 1, n('G4'), 64], [55, 1, n('B4'), 70],
  // bar 15 (F)
  [56, 0.5, n('A4'), 68], [56.5, 0.5, n('C5'), 74], [57, 1, n('F5'), 88], [58, 1, n('E5'), 82], [59, 1, n('C5'), 78],
  // bar 16 (G) 前两拍，随后休止进入收尾
  [60, 1, n('D5'), 78], [61, 1, n('B4'), 72], [61, 1, n('G4'), 62],
  // bar 17 收尾大和弦（质心展开带会显示得很宽）
  [64, 4, n('C4'), 100], [64, 4, n('E4'), 96], [64, 4, n('G4'), 96], [64, 4, n('C5'), 104], [64, 4, n('E5'), 100],
];

// 左手：[起始拍, 时值, 音高, 力度]
const left = [];
const chords = [
  ['C3', 'E3', 'G3'], ['A2', 'C3', 'E3'], ['F2', 'A2', 'C3'], ['G2', 'B2', 'D3'],
  ['C3', 'E3', 'G3'], ['E2', 'G2', 'B2'], ['F2', 'A2', 'F3'], ['G2', 'B2', 'D3', 'F3'],
  ['C3', 'E3', 'G3'], ['A2', 'C3', 'E3'], ['F2', 'A2', 'C3'], ['G2', 'B2', 'D3'],
  ['C3', 'E3', 'G3'], ['E2', 'G2', 'B2'], ['F2', 'A2', 'C3'], ['G2', 'B2', 'D3'],
];
chords.forEach((ch, i) => {
  for (const beat of [0, 2]) {
    const v1 = 56 + i * 2.4; // 前半渐强
    const v2 = v1 * 0.86;
    for (const name of ch) {
      const p = n(name);
      left.push([i * 4 + beat, 1.9, p, Math.min(116, beat === 0 ? v1 : v2)]);
    }
  }
});
// 收尾 C 大三和弦（左手）
for (const name of ['C2', 'G2', 'C3', 'E3', 'G3']) left.push([64, 4, n(name), 104]);

// ---------------- 组装 SMF ----------------
const track0 = encodeTrack([
  { tick: 0, order: 0, bytes: metaText(0x03, 'MusicMotion Demo') },
  { tick: 0, order: 1, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] }, // 4/4
  { tick: 0, order: 2, bytes: [0xff, 0x51, 0x03, ...u24(Math.round(60e6 / BPM1))] },
  { tick: beatToTick(BEAT2_START), order: 2, bytes: [0xff, 0x51, 0x03, ...u24(Math.round(60e6 / BPM2))] },
]);

function u24(v) {
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function noteTrack(name, channel, program, notes) {
  const ev = [
    { tick: 0, order: 0, bytes: metaText(0x03, name) },
    { tick: 0, order: 1, bytes: [0xc0 | channel, program] },
  ];
  for (const [startBeat, durBeats, pitch, vel] of notes) {
    const t0 = beatToTick(startBeat);
    const t1 = beatToTick(startBeat + durBeats);
    ev.push({ tick: t0, order: 3, bytes: [0x90 | channel, pitch, Math.max(1, Math.min(127, Math.round(vel)))] });
    ev.push({ tick: t1, order: 2, bytes: [0x80 | channel, pitch, 0] });
  }
  return encodeTrack(ev);
}

const track1 = noteTrack('右手 · 旋律', 0, 0, melody);
const track2 = noteTrack('左手 · 伴奏', 1, 0, left);

const header = chunk('MThd', [...u16(1), ...u16(3), ...u16(PPQ)]);
const midi = Buffer.from([
  ...header,
  ...chunk('MTrk', track0),
  ...chunk('MTrk', track1),
  ...chunk('MTrk', track2),
]);

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, midi);
console.log(`demo MIDI written: ${OUT} (${midi.length} bytes, melody ${melody.length} notes, left ${left.length} notes)`);