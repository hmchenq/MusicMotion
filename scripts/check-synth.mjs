// 在 Node 里验证 spessasynth_core 离线合成链路是否可用（不进入交付物）：node scripts/check-synth.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BasicMIDI,
  SoundBankLoader,
  SpessaSynthProcessor,
  SpessaSynthSequencer,
} from 'spessasynth_core';

const sfPath = fileURLToPath(new URL('../public/soundfonts/GeneralUser-GS.sf2', import.meta.url));
const midiPath = fileURLToPath(new URL('../public/demo/demo.mid', import.meta.url));

const t0 = performance.now();
const sfBuf = readFileSync(sfPath);
const midBuf = readFileSync(midiPath);
const sfAb = sfBuf.buffer.slice(sfBuf.byteOffset, sfBuf.byteOffset + sfBuf.byteLength);
const midiAb = midBuf.buffer.slice(midBuf.byteOffset, midBuf.byteOffset + midBuf.byteLength);

const midi = BasicMIDI.fromArrayBuffer(midiAb);
const soundBank = SoundBankLoader.fromArrayBuffer(sfAb);
const sampleRate = 48000;
const synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false });
synth.soundBankManager.addSoundBank(soundBank, 'main');
await synth.ready;
synth.setSystemParameter('autoAllocateVoices', true);
const seq = new SpessaSynthSequencer(synth);
seq.loadNewSongList([midi]);
seq.play();

const dur = midi.duration + 2;
const n = Math.ceil(sampleRate * dur);
const left = new Float32Array(n);
const right = new Float32Array(n);
let filled = 0;
const CHUNK = 128;
while (filled < n) {
  seq.processTick();
  const k = Math.min(CHUNK, n - filled);
  synth.process(left, right, filled, k);
  filled += k;
}
let peak = 0;
let sum = 0;
for (let i = 0; i < n; i++) {
  const a = Math.abs(left[i]);
  if (a > peak) peak = a;
  sum += left[i] * left[i];
}
const rms = Math.sqrt(sum / n);
console.log(`synth ok in ${(performance.now() - t0).toFixed(0)} ms; samples=${n} (${dur.toFixed(2)}s) peak=${peak.toFixed(3)} rms=${rms.toFixed(4)}`);
if (peak < 0.01) throw new Error('rendered audio is silent');
// 可选：导出成 WAV 试听（node scripts/check-synth.mjs --wav）
if (process.argv.includes('--wav')) {
  const out = fileURLToPath(new URL('./synth-check.wav', import.meta.url));
  const pcm = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(left[i] * 32767))), i * 4);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(right[i] * 32767))), i * 4 + 2);
  }
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + pcm.length, 4); hdr.write('WAVE', 8);
  hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(2, 22);
  hdr.writeUInt32LE(sampleRate, 24); hdr.writeUInt32LE(sampleRate * 4, 28); hdr.writeUInt16LE(4, 32); hdr.writeUInt16LE(16, 34);
  hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40);
  writeFileSync(out, Buffer.concat([hdr, pcm]));
  console.log('wav written:', out);
}