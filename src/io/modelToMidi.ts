import type { NoteEvent, ScoreModel, TrackData } from '../core/types';
import { secondsToBeat } from '../core/time';

const PPQ = 480;

/** MIDI 可变长数（delta time） */
function vlq(n: number): number[] {
  const v = Math.max(0, Math.round(n));
  const out = [v & 0x7f];
  let x = v >> 7;
  while (x > 0) {
    out.unshift((x & 0x7f) | 0x80);
    x >>= 7;
  }
  return out;
}

function be32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function be16(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

const utf8 = new TextEncoder();
function str(s: string): number[] {
  return Array.from(utf8.encode(s));
}

export interface MidiTrackSpec {
  name: string;
  program?: number;
  isDrum?: boolean;
  notes: NoteEvent[];
}

const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];

/**
 * 把内部模型写回标准 MIDI 文件（Format 1，480 PPQ）。
 * 用途：按“参与/独奏/静音”过滤后的轨道离线合成 MP4 声轨，也用于把现场演奏轨并进导出。
 */
export function modelToMidiBytes(model: ScoreModel, tracks: MidiTrackSpec[]): ArrayBuffer {
  // ---------- 轨道 0：速度与拍号 ----------
  const t0: number[] = [];
  t0.push(...vlq(0), 0xff, 0x58, 0x04, model.timeSigNumerator || 4, Math.round(Math.log2(model.timeSigDenominator || 4)), 24, 8);
  let lastTick = 0;
  const tempos = (model.tempos.length ? model.tempos : [{ time: 0, bpm: 120, beat: 0 }]).slice().sort((a, b) => a.beat - b.beat);
  for (const tp of tempos) {
    const tick = Math.max(lastTick, Math.round(tp.beat * PPQ));
    const us = Math.round(60_000_000 / tp.bpm);
    t0.push(...vlq(tick - lastTick), 0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff);
    lastTick = tick;
  }
  t0.push(...vlq(0), 0xff, 0x2f, 0x00);

  const chunks: number[][] = [
    [...str('MTrk'), ...be32(t0.length), ...t0],
  ];

  let melodicCursor = 0;
  for (const tr of tracks) {
    const ch = tr.isDrum ? 9 : MELODIC_CHANNELS[melodicCursor++ % MELODIC_CHANNELS.length];
    const program = Math.max(0, Math.min(127, Math.round(tr.program ?? 0)));
    const evs: { tick: number; prio: number; bytes: number[] }[] = [];
    evs.push({ tick: 0, prio: 0, bytes: [0xc0 | ch, program] });
    evs.push({ tick: 0, prio: 0, bytes: [0xb0 | ch, 7, 110] });
    for (const n of tr.notes) {
      if (!Number.isFinite(n.midi) || n.end <= n.start) continue;
      const startTick = Math.max(0, Math.round(secondsToBeat(model.tempos, n.start) * PPQ));
      const endTick = Math.max(startTick + 1, Math.round(secondsToBeat(model.tempos, n.end) * PPQ));
      const key = Math.max(0, Math.min(127, Math.round(n.midi)));
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
      evs.push({ tick: startTick, prio: 1, bytes: [0x90 | ch, key, vel] });
      evs.push({ tick: endTick, prio: 0, bytes: [0x80 | ch, key, 0] });
    }
    evs.sort((a, b) => a.tick - b.tick || a.prio - b.prio);
    const data: number[] = [];
    // 轨道名
    const nameBytes = str(tr.name).slice(0, 60);
    data.push(...vlq(0), 0xff, 0x03, nameBytes.length, ...nameBytes);
    let prev = 0;
    for (const e of evs) {
      data.push(...vlq(e.tick - prev), ...e.bytes);
      prev = e.tick;
    }
    data.push(...vlq(0), 0xff, 0x2f, 0x00);
    chunks.push([...str('MTrk'), ...be32(data.length), ...data]);
  }

  const header = [...str('MThd'), ...be32(6), ...be16(1), ...be16(chunks.length), ...be16(PPQ)];
  const all: number[] = [...header];
  for (const c of chunks) all.push(...c);
  return new Uint8Array(all).buffer;
}

/** 把可见轨（ScoreModel 的 TrackData）转成 MidiTrackSpec */
export function trackSpec(tr: TrackData): MidiTrackSpec {
  return { name: tr.name, program: tr.program ?? 0, isDrum: tr.isDrum, notes: tr.notes };
}

/**
 * 现场演奏 / 跟弹录下来的音符 → 一个可回放、可导出的常量速度 ScoreModel。
 * 网格只用于显示节拍；时间严格等于音符的秒数。
 */
export function buildLiveModel(notes: NoteEvent[], bpm: number, duration: number, fileName = '现场演奏'): ScoreModel {
  const safeBpm = Math.max(20, Math.min(300, bpm));
  const dur = Math.max(1, duration);
  return {
    fileName,
    duration: dur,
    totalBeats: (dur * safeBpm) / 60,
    tracks: [
      {
        index: 0,
        name: '键盘演奏',
        channel: 0,
        program: 0,
        instrument: '键盘',
        isDrum: false,
        notes: notes.slice().sort((a, b) => a.start - b.start || a.midi - b.midi),
      },
    ],
    tempos: [{ time: 0, bpm: safeBpm, beat: 0 }],
    beats: [],
    beatsPerBar: 4,
    timeSigNumerator: 4,
    timeSigDenominator: 4,
  };
}