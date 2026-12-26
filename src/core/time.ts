import type { BeatPoint, TempoPoint } from './types';

export interface RawTempoEvent {
  ticks: number;
  bpm: number;
}

const EPS = 1e-9;

/**
 * 由 MIDI 的 tick 速度事件构造连续的速度表。
 * 所有换算都是“拍（四分音符）↔ 秒”的分段线性函数，避免 tick 整数累积误差。
 */
export function buildTempoPoints(events: RawTempoEvent[], ppq: number): TempoPoint[] {
  const safePpq = ppq > 0 ? ppq : 480;
  const evs = events
    .filter((e) => Number.isFinite(e.bpm) && e.bpm > 0)
    .map((e) => ({ beat: e.ticks / safePpq, bpm: e.bpm }))
    .sort((a, b) => a.beat - b.beat);

  const merged: { beat: number; bpm: number }[] = [];
  for (const e of evs) {
    if (merged.length && Math.abs(merged[merged.length - 1].beat - e.beat) < EPS) {
      merged[merged.length - 1] = e; // 同一 tick 上多个速度事件，后者生效
    } else {
      merged.push(e);
    }
  }
  if (!merged.length || merged[0].beat > EPS) {
    merged.unshift({ beat: 0, bpm: 120 });
  }
  const first = merged[0];
  const points: TempoPoint[] = [{ time: 0, bpm: first.bpm, beat: first.beat }];
  for (let i = 1; i < merged.length; i++) {
    const prev = points[i - 1];
    const beat = Math.max(merged[i].beat, prev.beat);
    const time = prev.time + ((beat - prev.beat) * 60) / prev.bpm;
    points.push({ time, bpm: merged[i].bpm, beat });
  }
  return points;
}

export function beatToSeconds(tempos: TempoPoint[], beat: number): number {
  if (!tempos.length) return beat * 0.5;
  let p = tempos[0];
  for (let i = 1; i < tempos.length; i++) {
    if (tempos[i].beat <= beat + EPS) p = tempos[i];
    else break;
  }
  return p.time + ((beat - p.beat) * 60) / p.bpm;
}

export function secondsToBeat(tempos: TempoPoint[], time: number): number {
  if (!tempos.length) return time * 2;
  let p = tempos[0];
  for (let i = 1; i < tempos.length; i++) {
    if (tempos[i].time <= time + EPS) p = tempos[i];
    else break;
  }
  return p.beat + ((time - p.time) * p.bpm) / 60;
}

export function ticksToSeconds(tempos: TempoPoint[], ppq: number, ticks: number): number {
  const safePpq = ppq > 0 ? ppq : 480;
  return beatToSeconds(tempos, ticks / safePpq);
}

/** 生成拍点表（按四分音符打点），用于测试与后续标注；画面网格由同一套换算实时算。 */
export function buildBeatGrid(
  tempos: TempoPoint[],
  totalBeats: number,
  beatsPerBar: number,
): BeatPoint[] {
  const bpb = beatsPerBar > 0 ? beatsPerBar : 4;
  const end = Math.max(0, Math.floor(totalBeats + 1e-6));
  const out: BeatPoint[] = [];
  for (let b = 0; b <= end; b++) {
    const bar = Math.floor((b + EPS) / bpb);
    const beatInBar = b - bar * bpb;
    out.push({
      time: beatToSeconds(tempos, b),
      beat: b,
      bar,
      beatInBar,
      isDownbeat: beatInBar < 1e-6,
    });
  }
  return out;
}