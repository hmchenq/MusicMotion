import type { ScoreModel } from '../core/types';

/** 只需要“能发一串 MIDI 字节”的输出口（Web MIDI 端口或 Tauri/midir） */
export interface MidiOutSink {
  send(bytes: number[]): void | Promise<void>;
}

interface GsEvent {
  t: number;
  order: number;
  bytes: number[];
}

const MELODIC = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const ALL_NOTES_OFF: number[][] = [];
for (let ch = 0; ch < 16; ch++) {
  ALL_NOTES_OFF.push([0xb0 | ch, 123, 0], [0xb0 | ch, 120, 0]);
}

/** 把模型里选中的轨道编成按时间排序的 MIDI 事件（每轨独立通道，保证音色/静音互不影响） */
export function buildGsEvents(model: ScoreModel, trackIndexes: number[]): GsEvent[] {
  const events: GsEvent[] = [];
  let cursor = 0;
  for (const ti of trackIndexes) {
    const tr = model.tracks[ti];
    if (!tr || tr.notes.length === 0) continue;
    const ch = tr.isDrum ? 9 : MELODIC[cursor++ % MELODIC.length];
    events.push({ t: -2, order: 0, bytes: [0xc0 | ch, clamp(Math.round(tr.program ?? 0), 0, 127)] });
    events.push({ t: -2, order: 1, bytes: [0xb0 | ch, 7, 110] });
    events.push({ t: -2, order: 2, bytes: [0xb0 | ch, 10, 64] });
    events.push({ t: -2, order: 3, bytes: [0xb0 | ch, 91, 28] }); // 轻微混响，GS 上更润
    for (const n of tr.notes) {
      const key = clamp(Math.round(n.midi), 0, 127);
      const vel = clamp(Math.round(n.velocity * 127), 1, 127);
      events.push({ t: n.start, order: 1, bytes: [0x90 | ch, key, vel] });
      events.push({ t: n.end, order: 0, bytes: [0x80 | ch, key, 0] });
    }
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order);
  return events;
}

/**
 * 实时把 MIDI 事件按时间表发给系统音源（Windows 的 Microsoft GS Wavetable Synth 等）。
 * 由主循环每帧调用 tick(now)：提前 lookahead 秒把即将到来（含已过期）的事件发出去，
 * 声音的“时间”由传入的 now 决定，与画面使用同一个起点，因此音画对齐。
 */
export class GsPlayer {
  private events: GsEvent[] = [];
  private setup: number[][] = [];
  private cursor = 0;
  private playing = false;
  private anchorPerf = 0;
  private anchorT = 0;
  private lookahead = 0.09;
  private on: boolean[] = new Array(16).fill(false);

  constructor(private out: MidiOutSink) {}

  private rawSend(bytes: number[]) {
    try {
      const r = this.out.send(bytes);
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
    } catch {
      /* 输出口异常不影响画面 */
    }
  }

  private resetAll() {
    for (const m of ALL_NOTES_OFF) this.rawSend(m);
    this.on.fill(false);
  }

  /** 换曲/换轨（会停止当前播放并重建事件表） */
  setScore(model: ScoreModel, trackIndexes: number[], keepPlaying = false): void {
    const t = keepPlaying && this.playing ? this.timeAt(performance.now()) : 0;
    const wasPlaying = this.playing;
    if (wasPlaying) this.stop();
    this.events = buildGsEvents(model, trackIndexes);
    this.setup = this.events.filter((e) => e.t < -1).map((e) => e.bytes);
    this.cursor = this.events.findIndex((e) => e.t >= 0);
    if (this.cursor < 0) this.cursor = this.events.length;
    if (keepPlaying && wasPlaying) this.start(t, performance.now());
  }

  hasScore(): boolean {
    return this.events.length > 0;
  }

  start(t: number, nowMs = performance.now()): void {
    this.resetAll();
    for (const s of this.setup) this.rawSend(s);
    // 二分找第一个 t >= 起点的事件
    let lo = 0;
    let hi = this.events.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.events[mid].t < t - 1e-4) lo = mid + 1;
      else hi = mid;
    }
    this.cursor = lo;
    this.anchorT = t;
    this.anchorPerf = nowMs;
    this.playing = true;
    this.tick(nowMs);
  }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    this.resetAll();
  }

  pause(): void {
    this.stop();
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  timeAt(nowMs: number): number {
    if (!this.playing) return this.anchorT;
    return this.anchorT + (nowMs - this.anchorPerf) / 1000;
  }

  /** 主循环每帧调用：把 target 之前的事件全部发出 */
  tick(nowMs: number): void {
    if (!this.playing) return;
    const target = this.anchorT + (nowMs - this.anchorPerf) / 1000 + this.lookahead;
    const evs = this.events;
    while (this.cursor < evs.length && evs[this.cursor].t <= target) {
      const e = evs[this.cursor++];
      // 跳过明显过期的事件（例如卡顿后的大量补发）
      if (e.t < target - 0.6 && e.order === 1) continue;
      this.rawSend(e.bytes);
    }
  }
}