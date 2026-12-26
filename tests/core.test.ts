import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  beatToSeconds,
  buildBeatGrid,
  buildTempoPoints,
  secondsToBeat,
  ticksToSeconds,
} from '../src/core/time';
import { buildPitchCurve } from '../src/model/pitchCentroid';
import { createDynamics } from '../src/model/dynamics';
import { makeCamView, makeLayout } from '../src/render/camera';
import { parseMidi, pickDefaultTrackIndex } from '../src/io/midi';
import type { ScoreModel, TempoPoint } from '../src/core/types';

const makeModel = (tempo: TempoPoint[], totalBeats: number, duration: number): ScoreModel => ({
  fileName: 'synthetic.mid',
  duration,
  totalBeats,
  tracks: [],
  tempos: tempo,
  beats: buildBeatGrid(tempo, totalBeats, 4),
  beatsPerBar: 4,
  timeSigNumerator: 4,
  timeSigDenominator: 4,
});

describe('时间换算（拍 ↔ 秒）', () => {
  it('分段速度表换算正确且可逆', () => {
    const tempos = buildTempoPoints(
      [
        { ticks: 0, bpm: 120 },
        { ticks: 960, bpm: 60 }, // 第 2 拍后换速
      ],
      480,
    );
    expect(tempos).toHaveLength(2);
    expect(tempos[1].beat).toBe(2);
    expect(tempos[1].time).toBeCloseTo(1.0, 9);

    expect(beatToSeconds(tempos, 0)).toBeCloseTo(0, 9);
    expect(beatToSeconds(tempos, 1)).toBeCloseTo(0.5, 9);
    expect(beatToSeconds(tempos, 2)).toBeCloseTo(1.0, 9);
    expect(beatToSeconds(tempos, 3)).toBeCloseTo(2.0, 9);
    expect(secondsToBeat(tempos, 1.5)).toBeCloseTo(2.5, 9);
    expect(ticksToSeconds(tempos, 480, 1440)).toBeCloseTo(2.0, 9);

    for (const b of [0, 0.37, 1.999, 2, 5.25, 16]) {
      expect(secondsToBeat(tempos, beatToSeconds(tempos, b))).toBeCloseTo(b, 9);
    }
  });

  it('没有速度事件时默认 120 BPM', () => {
    const tempos = buildTempoPoints([], 480);
    expect(tempos[0].bpm).toBe(120);
    expect(beatToSeconds(tempos, 4)).toBeCloseTo(2.0, 9);
  });

  it('拍点网格：4/4 下每 4 拍一个小节重拍', () => {
    const tempos = buildTempoPoints([{ ticks: 0, bpm: 120 }], 480);
    const grid = buildBeatGrid(tempos, 8.5, 4);
    expect(grid).toHaveLength(9);
    expect(grid.filter((b) => b.isDownbeat).map((b) => b.beat)).toEqual([0, 4, 8]);
    expect(grid[3].time).toBeCloseTo(1.5, 9);
    expect(grid[5].bar).toBe(1);
    expect(grid[5].beatInBar).toBe(1);
  });
});

describe('音高质心曲线', () => {
  it('单音：平台恒定、静音断开、力度平均正确', () => {
    const curve = buildPitchCurve([{ start: 0, end: 1, midi: 60, velocity: 0.8 }], 2);
    const mid = curve.at(0.5);
    expect(mid.pitch).toBeCloseTo(60, 4);
    expect(mid.spread).toBeCloseTo(0, 4);
    expect(mid.velocity).toBeCloseTo(0.8, 4);
    expect(mid.gate).toBeCloseTo(1, 2);

    const silent = curve.at(1.3);
    expect(Number.isNaN(silent.pitch)).toBe(true);
    expect(silent.gate).toBe(0);
    expect(curve.pitchMin).toBe(60);
    expect(curve.pitchMax).toBe(60);
  });

  it('和弦：质心 = 加权均值，展开度 = 加权标准差', () => {
    const notes = [60, 64, 67].map((m) => ({ start: 0, end: 1, midi: m, velocity: 0.8 }));
    const curve = buildPitchCurve(notes, 1.5, { velocityExponent: 0 }); // 等权
    const c = curve.at(0.5);
    expect(c.pitch).toBeCloseTo((60 + 64 + 67) / 3, 4);
    const mean = (60 + 64 + 67) / 3;
    const std = Math.sqrt(((60 - mean) ** 2 + (64 - mean) ** 2 + (67 - mean) ** 2) / 3);
    expect(c.spread).toBeCloseTo(std, 3);
    expect(c.spread).toBeGreaterThan(2.5);
  });

  it('速度加权：更响的音把质心拉向自己', () => {
    const loud = buildPitchCurve(
      [
        { start: 0, end: 1, midi: 60, velocity: 0.1 },
        { start: 0, end: 1, midi: 72, velocity: 1.0 },
      ],
      1.2,
    ).at(0.5).pitch;
    const soft = buildPitchCurve(
      [
        { start: 0, end: 1, midi: 60, velocity: 1.0 },
        { start: 0, end: 1, midi: 72, velocity: 0.1 },
      ],
      1.2,
    ).at(0.5).pitch;
    expect(loud!).toBeGreaterThan(69);
    expect(soft!).toBeLessThan(63);
  });

  it('连奏衔接：交界处不出现断点，质心单调平滑滑过去', () => {
    const curve = buildPitchCurve(
      [
        { start: 0, end: 1, midi: 60, velocity: 0.8 },
        { start: 1, end: 2, midi: 67, velocity: 0.8 },
      ],
      2.2,
    );
    let prev = -Infinity;
    for (let t = 0.9; t <= 1.1; t += 0.005) {
      const c = curve.at(t);
      expect(Number.isFinite(c.pitch)).toBe(true);
      expect(c.gate).toBeGreaterThan(0.2);
      expect(c.pitch).toBeGreaterThanOrEqual(prev - 1e-4);
      prev = c.pitch;
    }
    expect(curve.at(0.5).pitch).toBeCloseTo(60, 3);
    expect(curve.at(1.5).pitch).toBeCloseTo(67, 3);
    // 交界 1.0 处仍接近前一个音（收音在松键之后），随后过渡到后一个音
    expect(curve.at(1.0).pitch!).toBeGreaterThan(59.8);
    expect(curve.at(1.03).pitch!).toBeGreaterThan(60.5);
    expect(curve.at(1.03).pitch!).toBeLessThan(67);
  });

  it('休止：长间隙 gate 归零；短断奏有间隙', () => {
    const curve = buildPitchCurve(
      [
        { start: 0, end: 0.2, midi: 60, velocity: 0.8 },
        { start: 0.8, end: 1.0, midi: 62, velocity: 0.8 },
      ],
      1.5,
    );
    expect(curve.at(0.5).gate).toBe(0);
    expect(Number.isNaN(curve.at(0.5).pitch)).toBe(true);
    expect(curve.at(0.1).gate).toBeGreaterThan(0.9);
    expect(curve.at(0.9).pitch).toBeCloseTo(62, 3);
  });
});

describe('力度 → 线宽/亮度', () => {
  it('极弱与极强可明显区分（宽度比 ≥ 2.5）', () => {
    const dyn = createDynamics(0.2, 0.9, 1.0);
    const weak = dyn(0.2);
    const strong = dyn(0.9);
    expect(strong.width / weak.width).toBeGreaterThanOrEqual(2.5);
    expect(strong.intensity - weak.intensity).toBeGreaterThan(0.5);
    expect(dyn(0.9).width).toBeGreaterThan(dyn(0.55).width);
    expect(dyn(0.55).width).toBeGreaterThan(weak.width);
  });
});

describe('镜头与拍点对齐', () => {
  const tempos = buildTempoPoints([{ ticks: 0, bpm: 137 }], 480); // 故意用非整除 BPM
  const duration = beatToSeconds(tempos, 8);
  const model = makeModel(tempos, 8, duration);
  const layout = makeLayout(1920, 1080);
  const range = { min: 55, max: 75 };

  it('全景：拍 3 的拍点线正好落在播放头处，误差为 0', () => {
    const tBeat = beatToSeconds(tempos, 3);
    const view = makeCamView(model, range, tBeat, layout, { mode: 'overview' });
    expect(view.xAtBeat(3)).toBeCloseTo(view.playheadX, 6);
    expect(view.beatAtX(view.playheadX)).toBeCloseTo(3, 6);
  });

  it('全景：离拍点最近的一帧，偏差 ≤ 0.5 帧（满足“< 1 帧”）', () => {
    const fps = 60;
    const tBeat = beatToSeconds(tempos, 1);
    const k = Math.round(tBeat * fps);
    const dt = Math.abs(k / fps - tBeat);
    expect(dt).toBeLessThanOrEqual(0.5 / fps + 1e-12);
    // 像素偏差 = 时间偏差 × 推进速度；直接验证拍线位置与播放头位置
    const frameView = makeCamView(model, range, k / fps, layout, { mode: 'overview' });
    const beatPx = frameView.xAtBeat(1);
    const pxPerSec = frameView.pxPerBeat * (137 / 60);
    expect(Math.abs(beatPx - frameView.playheadX)).toBeCloseTo(dt * pxPerSec, 6);
    expect(Math.abs(beatPx - frameView.playheadX)).toBeLessThan(pxPerSec / fps + 1e-9);

    // 换一个帧率再验一次
    const fps2 = 24;
    const k2 = Math.round(tBeat * fps2);
    expect(Math.abs(k2 / fps2 - tBeat)).toBeLessThanOrEqual(0.5 / fps2 + 1e-12);
  });

  it('跟镜：播放头固定在左侧 28%，拍点映射一致', () => {
    const t = beatToSeconds(tempos, 2.4);
    const view = makeCamView(model, range, t, layout, { mode: 'follow' });
    expect(view.playheadX).toBeCloseTo(layout.marginL + layout.plotW * 0.28, 6);
    expect(view.xAtBeat(2.4)).toBeCloseTo(view.playheadX, 6);
    expect(view.pxPerBeat).toBeCloseTo(180 * layout.scale, 6);
  });

  it('翻页：每页 8 拍，页内播放头与 xAtBeat 一致，跨页连续', () => {
    const cfg = { mode: 'paged' as const, pageBeats: 8 };
    const t1 = beatToSeconds(tempos, 3);
    const v1 = makeCamView(model, range, t1, layout, cfg);
    expect(v1.xAtBeat(3)).toBeCloseTo(v1.playheadX, 6);
    expect(v1.pxPerBeat).toBeCloseTo(layout.plotW / 8, 6);

    const tA = beatToSeconds(tempos, 7.95);
    const tB = beatToSeconds(tempos, 7.96);
    const vA = makeCamView(model, range, tA, layout, cfg);
    const vB = makeCamView(model, range, tB, layout, cfg);
    // 同一时间点在相邻两帧相机里的屏幕 x 不应跳变
    expect(Math.abs(vB.xAtTime(tA) - vA.xAtBeat(7.95))).toBeLessThan(12);
  });
});

describe('示例 MIDI 解析与整体一致性', () => {
  const file = fileURLToPath(new URL('../public/demo/demo.mid', import.meta.url));
  const buf = readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const model = parseMidi(ab, 'demo.mid');

  it('速度事件 96→126，第 9 小节起换速；@tonejs/midi 会略过无音符的速度轨', () => {
    // 文件里有 3 个 MTrk（速度轨 + 右手 + 左手），解析后只保留有音符的 2 轨
    expect(model.tracks).toHaveLength(2);
    const bpms = model.tempos.map((t) => Math.round(t.bpm));
    expect(bpms).toEqual([96, 126]);
    expect(model.tempos[1].beat).toBeCloseTo(32, 6);
    expect(model.tempos[1].time).toBeCloseTo(20, 1); // 32 拍 @96BPM = 20s
    expect(model.beatsPerBar).toBe(4);

    const melody = model.tracks[0];
    const left = model.tracks[1];
    expect(melody.name).toContain('旋律');
    expect(melody.notes.length).toBeGreaterThan(50);
    expect(left.notes.length).toBeGreaterThan(50);

    // 音符时间用独立换算复核
    const beatTime = beatToSeconds(model.tempos, 32);
    expect(model.tempos[1].time).toBeCloseTo(beatTime, 9);
  });

  it('旋律轨（默认轨）质心曲线：含和弦展开，最大值出现在收尾大和弦', () => {
    const idx = pickDefaultTrackIndex(model);
    expect(idx).toBe(0);
    const tr = model.tracks[idx];
    const curve = buildPitchCurve(tr.notes, model.duration);
    let maxSpread = 0;
    for (let i = 0; i < curve.count; i++) {
      if (curve.spread[i] > maxSpread) maxSpread = curve.spread[i];
    }
    expect(maxSpread).toBeGreaterThan(2.5);
    // 展开度接近最大值的区间应落在收尾大和弦（第 64~68 拍）内
    const startChord = beatToSeconds(model.tempos, 64);
    const endChord = beatToSeconds(model.tempos, 68);
    const times: number[] = [];
    for (let i = 0; i < curve.count; i++) {
      if (curve.spread[i] >= maxSpread * 0.99) times.push(i / curve.sampleRate);
    }
    expect(times.length).toBeGreaterThan(0);
    expect(Math.min(...times)).toBeGreaterThanOrEqual(startChord - 0.05);
    expect(Math.max(...times)).toBeLessThanOrEqual(endChord + 0.12);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    expect(Math.abs(avg - beatToSeconds(model.tempos, 66))).toBeLessThan(0.2);
    // 质心必然落在本轨音符的音域之内（旋律轨最高音 G5=79、最低音 E4=64）
    expect(curve.pitchMin).toBeGreaterThanOrEqual(63.9);
    expect(curve.pitchMax).toBeLessThanOrEqual(79.01);
  });

  it('示例曲全曲：任一帧（30fps）与拍点的偏差不超过半帧', () => {
    const layout = makeLayout(1920, 1080);
    const fps = 30;
    const pitch = { min: 55, max: 75 };
    let worst = 0;
    for (let b = 0; b < 64; b += 1) {
      const tBeat = beatToSeconds(model.tempos, b);
      const k = Math.round(tBeat * fps);
      const view = makeCamView(model, pitch, k / fps, layout, { mode: 'follow' });
      const dt = Math.abs(k / fps - tBeat);
      worst = Math.max(worst, dt);
      const errPx = Math.abs(view.xAtBeat(b) - view.playheadX);
      // 播放头固定；拍点线偏离量 = 时间差 × 推进速度，必须 ≤ 1 帧对应的位移
      expect(errPx).toBeLessThanOrEqual(view.pxPerBeat * (model.tempos[0].bpm / 60) / fps + 1e-6);
    }
    expect(worst).toBeLessThanOrEqual(0.5 / fps + 1e-9);
  });
});