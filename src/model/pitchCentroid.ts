import type { NoteEvent } from '../core/types';

export interface CentroidOptions {
  /** 曲线采样率（Hz），默认 200Hz（5ms 一点） */
  sampleRate?: number;
  /** 力度权重指数：0 = 等权（纯均值），默认 0.6 */
  velocityExponent?: number;
  /** 软包络起音时长（秒），默认 25ms */
  attackSec?: number;
  /** 软包络收音时长（秒），默认 60ms */
  releaseSec?: number;
}

export interface CurveSample {
  pitch: number;
  spread: number;
  velocity: number;
  gate: number;
}

export interface PitchCurve {
  sampleRate: number;
  duration: number;
  count: number;
  /** 加权音高质心（MIDI 半音，浮点），静音处为 NaN */
  pitch: Float32Array;
  /** 和弦展开度：半音标准差 */
  spread: Float32Array;
  /** 加权平均力度 0..1 */
  velocity: Float32Array;
  /** 软包络最大值 0..1（静音为 0），决定线宽收敛和断开 */
  gate: Float32Array;
  /** 力度 1% / 99% 分位（用于动态范围压缩） */
  velLow: number;
  velHigh: number;
  pitchMin: number;
  pitchMax: number;
  at(t: number): CurveSample;
}

const smoothstep = (u: number) => {
  const x = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return x * x * (3 - 2 * x);
};

/**
 * 把任意复音的音符集合变成一条连续曲线：
 *   - 每个音符带软包络（起音/收音平滑），任意时刻都不会跳变；
 *   - 音高 = 当前发声音符的半音数加权平均（速度加权质心）；
 *   - 展开度 = 加权标准差，单音为 0，和弦越大越宽；
 *   - gate   = 当前最大包络值，静音时为 0。
 * 单声部输入时，此规则自然退化为“原音高曲线 + 阶梯式滑音”。
 */
export function buildPitchCurve(
  notes: NoteEvent[],
  duration: number,
  opts: CentroidOptions = {},
): PitchCurve {
  const sampleRate = Math.max(50, opts.sampleRate ?? 200);
  const exp = Math.max(0, opts.velocityExponent ?? 0.6);
  const attackBase = Math.max(0.001, opts.attackSec ?? 0.025);
  const releaseBase = Math.max(0.001, opts.releaseSec ?? 0.06);

  const count = Math.max(1, Math.ceil(duration * sampleRate) + 1);
  const pitch = new Float32Array(count).fill(NaN);
  const spread = new Float32Array(count);
  const velocity = new Float32Array(count);
  const gate = new Float32Array(count);

  interface Prepared {
    start: number;
    end: number;
    midi: number;
    vel: number;
    weight: number;
    attack: number;
    release: number;
  }
  const sorted = notes
    .filter((n) => n.end > n.start && Number.isFinite(n.midi))
    .slice()
    .sort((a, b) => a.start - b.start);

  const prepared: Prepared[] = sorted.map((n) => {
    const dur = n.end - n.start;
    return {
      start: n.start,
      end: n.end,
      midi: n.midi,
      vel: Math.min(1, Math.max(0, n.velocity)),
      weight: exp === 0 ? 1 : Math.pow(Math.max(n.velocity, 0.004), exp),
      attack: Math.min(attackBase, dur * 0.4),
      release: Math.min(releaseBase, dur * 0.4),
    };
  });

  const active: Prepared[] = [];
  let next = 0;
  const dt = 1 / sampleRate;

  for (let i = 0; i < count; i++) {
    const t = i * dt;
    while (next < prepared.length && prepared[next].start <= t) {
      active.push(prepared[next]);
      next++;
    }
    // 移除已结束的音符（包络在 end + release 处正好归零）
    for (let k = active.length - 1; k >= 0; k--) {
      if (active[k].end + active[k].release <= t) active.splice(k, 1);
    }
    if (!active.length) continue;

    // 以第一个发声音符为参考零点做加权方差，避免收音尾部权重很小时出现数值抵消噪声
    const ref = active[0].midi;
    let sw = 0;
    let swd = 0;
    let swd2 = 0;
    let swv = 0;
    let g = 0;
    for (const n of active) {
      let a: number;
      if (t < n.start + n.attack) {
        a = smoothstep((t - n.start) / n.attack);
      } else if (t > n.end) {
        // 收音放在松键之后：相邻音符（前音 end == 后音 start）在交界处交叠，
        // 质心平滑滑过去，不会在交界处出现“断点”
        a = smoothstep(1 - (t - n.end) / n.release);
      } else {
        a = 1;
      }
      if (a > g) g = a;
      const aw = a * n.weight;
      if (aw <= 0) continue;
      const d = n.midi - ref;
      sw += aw;
      swd += aw * d;
      swd2 += aw * d * d;
      swv += aw * n.vel;
    }
    gate[i] = g;
    if (sw <= 1e-7) continue;
    const mean = swd / sw;
    pitch[i] = ref + mean;
    spread[i] = Math.sqrt(Math.max(0, swd2 / sw - mean * mean));
    velocity[i] = swv / sw;
  }

  // 统计范围
  let pMin = Infinity;
  let pMax = -Infinity;
  const velSamples: number[] = [];
  for (let i = 0; i < count; i++) {
    if (!Number.isNaN(pitch[i])) {
      if (pitch[i] < pMin) pMin = pitch[i];
      if (pitch[i] > pMax) pMax = pitch[i];
      if (gate[i] > 0.1) velSamples.push(velocity[i]);
    }
  }
  if (!Number.isFinite(pMin)) {
    pMin = 60;
    pMax = 64;
  }
  velSamples.sort((a, b) => a - b);
  const q = (f: number) => {
    if (!velSamples.length) return 0.5;
    const idx = Math.min(velSamples.length - 1, Math.max(0, Math.floor(f * (velSamples.length - 1))));
    return velSamples[idx];
  };
  const velLow = Math.min(q(0.01), q(0.99));
  const velHigh = Math.max(q(0.01), q(0.99), velLow + 0.02);

  const at = (t: number): CurveSample => {
    if (t < 0 || t > duration) return { pitch: NaN, spread: 0, velocity: 0, gate: 0 };
    const x = t * sampleRate;
    const i0 = Math.floor(x);
    if (i0 >= count) return { pitch: NaN, spread: 0, velocity: 0, gate: 0 };
    const i1 = Math.min(count - 1, i0 + 1);
    const f = x - i0;
    const lerp = (arr: Float32Array) => arr[i0] + (arr[i1] - arr[i0]) * f;
    const p0 = pitch[i0];
    const p1 = pitch[i1];
    const g = lerp(gate);
    const a = Number.isNaN(p0) ? 0 : 1 - f;
    const b = Number.isNaN(p1) ? 0 : f;
    const wsum = a + b;
    if (wsum <= 1e-6) return { pitch: NaN, spread: 0, velocity: 0, gate: g };
    const p = ((Number.isNaN(p0) ? 0 : p0 * a) + (Number.isNaN(p1) ? 0 : p1 * b)) / wsum;
    const sp = ((Number.isNaN(p0) ? 0 : spread[i0] * a) + (Number.isNaN(p1) ? 0 : spread[i1] * b)) / wsum;
    const v = ((Number.isNaN(p0) ? 0 : velocity[i0] * a) + (Number.isNaN(p1) ? 0 : velocity[i1] * b)) / wsum;
    return { pitch: p, spread: sp, velocity: v, gate: g };
  };

  return {
    sampleRate,
    duration,
    count,
    pitch,
    spread,
    velocity,
    gate,
    velLow,
    velHigh,
    pitchMin: pMin,
    pitchMax: pMax,
    at,
  };
}