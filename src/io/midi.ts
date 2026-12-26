import { Midi } from '@tonejs/midi';
import type { NoteEvent, ScoreModel, TrackData } from '../core/types';
import {
  buildBeatGrid,
  buildTempoPoints,
  secondsToBeat,
  ticksToSeconds,
} from '../core/time';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** 轨道名常被按 latin1 解出 UTF-8 乱码，这里做一次无损修复 */
function fixText(raw: string | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  try {
    const bytes = Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff);
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded.trim();
  } catch {
    return s;
  }
}

/** 解析多轨 MIDI，输出内部模型。任意复音/多轨输入都不会被丢弃。 */
export function parseMidi(buffer: ArrayBuffer, fileName = 'demo.mid'): ScoreModel {
  const midi = new Midi(buffer);
  const ppq = midi.header.ppq || 480;

  const tempos = buildTempoPoints(
    (midi.header.tempos ?? []).map((t) => ({ ticks: t.ticks, bpm: t.bpm })),
    ppq,
  );

  const ts = midi.header.timeSignatures?.[0]?.timeSignature ?? [4, 4];
  const numerator = ts[0] > 0 ? ts[0] : 4;
  const denominator = ts[1] > 0 ? ts[1] : 4;
  const beatsPerBar = (numerator * 4) / denominator;

  const tracks: TrackData[] = midi.tracks.map((tr, index) => {
    const notes: NoteEvent[] = [];
    for (const n of tr.notes) {
      const start = ticksToSeconds(tempos, ppq, n.ticks);
      const endRaw = ticksToSeconds(tempos, ppq, n.ticks + n.durationTicks);
      notes.push({
        start,
        end: Math.max(endRaw, start + 0.02),
        midi: n.midi,
        velocity: clamp(n.velocity, 0, 1),
      });
    }
    notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    const channel = typeof tr.channel === 'number' ? tr.channel : 0;
    const inst = tr.instrument as { name?: string; number?: number } | undefined;
    const program = typeof inst?.number === 'number' ? inst.number : 0;
    return {
      index,
      name: fixText(tr.name) || fixText(inst?.name) || `轨道 ${index + 1}`,
      channel,
      program,
      instrument: inst?.name || 'Unknown',
      isDrum: channel === 9,
      notes,
    };
  });

  let lastEnd = 0;
  for (const tr of tracks) for (const n of tr.notes) lastEnd = Math.max(lastEnd, n.end);
  const duration = Math.max(lastEnd + 0.7, 1.0);
  const totalBeats = Math.max(secondsToBeat(tempos, duration), beatsPerBar);
  const beats = buildBeatGrid(tempos, totalBeats, beatsPerBar);

  return {
    fileName,
    duration,
    totalBeats,
    tracks,
    tempos,
    beats,
    beatsPerBar,
    timeSigNumerator: numerator,
    timeSigDenominator: denominator,
  };
}

/** 默认选“第一条非鼓且有音符的轨道”；没有则选音符最多的轨道。 */
export function pickDefaultTrackIndex(model: ScoreModel): number {
  for (const tr of model.tracks) {
    if (!tr.isDrum && tr.notes.length > 0) return tr.index;
  }
  let best = 0;
  let bestCount = -1;
  for (const tr of model.tracks) {
    if (tr.notes.length > bestCount) {
      bestCount = tr.notes.length;
      best = tr.index;
    }
  }
  return best;
}