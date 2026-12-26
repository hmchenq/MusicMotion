import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildPitchCurve } from '../src/model/pitchCentroid';
import { smoothCurve } from '../src/model/smoothCurve';
import { makeCamView, makeLayout, makePitchAxis } from '../src/render/camera';
import { parseMidi } from '../src/io/midi';
import { buildGsEvents } from '../src/audio/gsPlayer';
import { buildLiveModel, modelToMidiBytes, trackSpec } from '../src/io/modelToMidi';
import type { NoteEvent } from '../src/core/types';

const demoPath = fileURLToPath(new URL('../public/demo/demo.mid', import.meta.url));
const demoBuffer = () => {
  const b = readFileSync(demoPath);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

const n = (start: number, end: number, midi: number, velocity = 0.8): NoteEvent => ({ start, end, midi, velocity });

describe('平滑曲线（折线 → 圆滑过渡）', () => {
  const notes = [n(0.0, 1.0, 60), n(1.0, 2.0, 64)];
  const raw = buildPitchCurve(notes, 3.0);

  it('windowSec = 0 原样返回', () => {
    expect(smoothCurve(raw, { windowSec: 0 })).toBe(raw);
  });

  it('平滑后交界两侧被“拉圆”：边界前高于原值、边界后低于原值', () => {
    const sm = smoothCurve(raw, { windowSec: 0.15 });
    const a = raw.at(0.93).pitch;
    const b = sm.at(0.93).pitch;
    const a2 = raw.at(1.07).pitch;
    const b2 = sm.at(1.07).pitch;
    expect(b).toBeGreaterThan(a + 0.05); // 起音前被下一音“提前吸引”
    expect(b2).toBeLessThan(a2 - 0.05); // 过界后仍被前一音“拖住”
    expect(b).toBeGreaterThan(60);
    expect(b2).toBeLessThan(64);
  });

  it('长音持续段回到原音高；静音处仍为 NaN（不污染间隙）', () => {
    const sm = smoothCurve(raw, { windowSec: 0.15 });
    expect(sm.at(0.5).pitch).toBeCloseTo(60, 2);
    expect(sm.at(1.6).pitch).toBeCloseTo(64, 2);
    expect(Number.isNaN(sm.at(2.6).pitch)).toBe(true);
    expect(sm.at(2.6).gate).toBe(0);
  });

  it('窗口越大过渡越平缓：长音末尾更早被下一音拉起、新音开头被拖得更低', () => {
    const s1 = smoothCurve(raw, { windowSec: 0.05 });
    const s2 = smoothCurve(raw, { windowSec: 0.25 });
    expect(s1.at(0.85).pitch).toBeCloseTo(60, 2); // 小窗口够不到下一个音
    expect(s2.at(0.85).pitch).toBeGreaterThan(60.1); // 大窗口已提前“上坡”
    expect(s2.at(1.15).pitch).toBeLessThan(s1.at(1.15).pitch); // 过界后被前一音拖得更久
  });
});

describe('音高纵向幅度（pitchZoom）', () => {
  const model = parseMidi(demoBuffer(), 'demo.mid');
  const range = { min: 60, max: 72 };
  const layout = makeLayout(1920, 1080);

  it('zoom 1 与 0.5：半音像素减半；zoom 放大不超过绘图区高度', () => {
    const v1 = makeCamView(model, range, 0, layout, { mode: 'overview', pitchZoom: 1 });
    const vHalf = makeCamView(model, range, 0, layout, { mode: 'overview', pitchZoom: 0.5 });
    expect(vHalf.pxPerSemitone).toBeCloseTo(v1.pxPerSemitone * 0.5, 5);
    const vBig = makeCamView(model, range, 0, layout, { mode: 'overview', pitchZoom: 3 });
    expect(vBig.pxPerSemitone).toBeLessThanOrEqual((vBig.plotBottom - vBig.plotTop) / (range.max - range.min + 3) + 1e-6);
    expect(vBig.pxPerSemitone).toBeGreaterThan(v1.pxPerSemitone);
  });

  it('makePitchAxis：中心对称，音高越高 y 越小', () => {
    const ax = makePitchAxis(100, 500, 1, { min: 60, max: 72 }, 1);
    expect(ax.yAtPitch(66)).toBeCloseTo(300, 6);
    expect(ax.yAtPitch(67)).toBeLessThan(ax.yAtPitch(65));
  });
});

describe('模型 → MIDI 回写（导出/过滤多轨用）', () => {
  const model = parseMidi(demoBuffer(), 'demo.mid');

  it('示例曲回写后再解析：音符数、轨道名、分段速度都保留', () => {
    const specs = model.tracks.map((t) => trackSpec(t));
    const bytes = modelToMidiBytes(model, specs);
    const back = parseMidi(bytes, 'roundtrip.mid');
    expect(back.tracks.length).toBe(model.tracks.length);
    for (let i = 0; i < model.tracks.length; i++) {
      expect(back.tracks[i].notes.length).toBe(model.tracks[i].notes.length);
      expect(back.tracks[i].name).toBe(model.tracks[i].name);
    }
    // 两段速度 96 → 126
    expect(back.tempos.length).toBe(2);
    expect(back.tempos[0].bpm).toBeCloseTo(96, 2);
    expect(back.tempos[1].bpm).toBeCloseTo(126, 1);
    expect(back.tempos[1].time).toBeCloseTo(20, 1);
    // 首尾音时间误差 < 5ms
    const a = model.tracks[0].notes;
    const b = back.tracks[0].notes;
    expect(Math.abs(a[0].start - b[0].start)).toBeLessThan(0.005);
    expect(Math.abs(a[a.length - 1].end - b[b.length - 1].end)).toBeLessThan(0.005);
  });

  it('只导出选中轨（+ 一条跟弹轨）：轨道数正确，跟弹轨音符保留', () => {
    const m = buildLiveModel([n(0.2, 0.6, 62), n(0.4, 0.9, 67, 0.5)], 90, 3, '现场演奏');
    expect(m.tempos[0].bpm).toBe(90);
    expect(m.totalBeats).toBeCloseTo(3 * 90 / 60, 6);
    const bytes = modelToMidiBytes(m, [
      { name: '键盘演奏', program: 0, notes: m.tracks[0].notes },
      { name: '键盘跟弹', program: 0, notes: [n(1.0, 1.5, 72)] },
    ]);
    const back = parseMidi(bytes, 'live.mid');
    expect(back.tracks.length).toBe(2);
    expect(back.tracks[1].name).toBe('键盘跟弹');
    expect(back.tracks[1].notes[0].midi).toBe(72);
    expect(back.tracks[1].notes[0].start).toBeCloseTo(1.0, 2);
  });
});

describe('MIDI 键盘音符 → 事件表（系统音源播放）', () => {
  const model = parseMidi(demoBuffer(), 'demo.mid');

  it('每条旋律轨独立通道，鼓轨固定通道 9，事件按时间排序', () => {
    const evs = buildGsEvents(model, [0, 1]);
    const chans = new Set<number>();
    for (const e of evs) {
      const st = e.bytes[0] & 0xf0;
      if (st === 0x90 || st === 0x80) chans.add(e.bytes[0] & 0x0f);
    }
    expect(chans.size).toBe(2);
    // 排序检查
    for (let i = 1; i < evs.length; i++) expect(evs[i].t).toBeGreaterThanOrEqual(evs[i - 1].t);
    // 音符开关成对
    const ons = evs.filter((e) => (e.bytes[0] & 0xf0) === 0x90);
    const offs = evs.filter((e) => (e.bytes[0] & 0xf0) === 0x80 || ((e.bytes[0] & 0xf0) === 0x90 && e.bytes[2] === 0));
    expect(ons.length).toBe(model.tracks[0].notes.length + model.tracks[1].notes.length);
    expect(offs.length).toBe(ons.length);
  });

  it('只选中的轨才有事件（静音/不参与的轨不发声）', () => {
    const evs1 = buildGsEvents(model, [1]);
    const notes1 = model.tracks[1].notes.length;
    expect(evs1.filter((e) => (e.bytes[0] & 0xf0) === 0x90).length).toBe(notes1);
  });

  it('鼓轨使用通道 9', () => {
    const dr = { ...model, tracks: [{ ...model.tracks[0], isDrum: true, index: 0 }] };
    const evs = buildGsEvents(dr, [0]);
    const note = evs.find((e) => (e.bytes[0] & 0xf0) === 0x90)!;
    expect(note.bytes[0] & 0x0f).toBe(9);
  });
});