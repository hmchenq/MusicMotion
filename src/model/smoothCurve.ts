import type { CurveSample, PitchCurve } from './pitchCentroid';

export interface SmoothOptions {
  /** 过渡半宽（秒）。0 = 原样返回（清晰的阶梯折线） */
  windowSec: number;
  /** 三角核/余弦核：true 用升余弦（更圆润） */
  cosine?: boolean;
}

/**
 * 把“阶梯折线”平滑成“圆滑曲线”：对 200Hz 采样序列做归一化卷积。
 *
 * - 只用有效采样（pitch 非 NaN 且 gate > 0.01）参与加权，静音间隙两侧互不污染；
 * - 核宽 = 2 * windowSec，越大过渡越慢（音与音之间从“跳变”变成“滑音”）；
 * - 对称核：过渡区间大致是 [t - windowSec, t + windowSec]，高音持续段仍回到原值；
 * - 返回值与输入同构（pitch/spread/velocity 已平滑，gate 不变），可继续用 at(t) 采样。
 */
export function smoothCurve(curve: PitchCurve, opts: SmoothOptions): PitchCurve {
  const hw = Math.max(0, Math.round(opts.windowSec * curve.sampleRate));
  if (hw <= 0) return curve;

  const n = curve.count;
  const src = curve.pitch;
  const srcSpread = curve.spread;
  const srcVel = curve.velocity;
  const gate = curve.gate;

  const pitch = new Float32Array(n).fill(NaN);
  const spread = new Float32Array(n);
  const velocity = new Float32Array(n);
  const outlier = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(src[i]) && gate[i] > 0.01) outlier[i] = 1;
  }

  const w = new Float32Array(hw + 1);
  for (let k = 0; k <= hw; k++) {
    const u = k / (hw + 1);
    w[k] = opts.cosine === false ? 1 - u : 0.5 * (1 + Math.cos(Math.PI * u));
  }

  for (let i = 0; i < n; i++) {
    if (!outlier[i]) continue;
    let sw = 0;
    let sp = 0;
    let ss = 0;
    let sv = 0;
    const a = Math.max(0, i - hw);
    const b = Math.min(n - 1, i + hw);
    for (let j = a; j <= b; j++) {
      if (!outlier[j]) continue;
      const k = Math.abs(j - i);
      const ww = w[k];
      sw += ww;
      sp += ww * src[j];
      ss += ww * srcSpread[j];
      sv += ww * srcVel[j];
    }
    if (sw > 1e-4) {
      pitch[i] = sp / sw;
      spread[i] = ss / sw;
      velocity[i] = sv / sw;
    }
  }

  // 平滑后音高范围可能略收窄；对外的 pitchMin/Max 保留原值，镜头与幅度设置保持稳定
  const sampleRate = curve.sampleRate;
  const duration = curve.duration;
  const count = n;
  const at = (t: number): CurveSample => {
    if (t < 0 || t > duration) return { pitch: NaN, spread: 0, velocity: 0, gate: 0 };
    const x = t * sampleRate;
    const i0 = Math.floor(x);
    if (i0 >= count) return { pitch: NaN, spread: 0, velocity: 0, gate: 0 };
    const i1 = Math.min(count - 1, i0 + 1);
    const f = x - i0;
    const lerp = (arr: Float32Array) => arr[i0] + (arr[i1] - arr[i0]) * f;
    const g = lerp(gate);
    const p0 = pitch[i0];
    const p1 = pitch[i1];
    const a = Number.isNaN(p0) ? 0 : 1 - f;
    const b = Number.isNaN(p1) ? 0 : f;
    const wsum = a + b;
    if (wsum <= 1e-6) return { pitch: NaN, spread: 0, velocity: 0, gate: g };
    const p = ((Number.isNaN(p0) ? 0 : p0 * a) + (Number.isNaN(p1) ? 0 : p1 * b)) / wsum;
    const s = ((Number.isNaN(p0) ? 0 : spread[i0] * a) + (Number.isNaN(p1) ? 0 : spread[i1] * b)) / wsum;
    const v = ((Number.isNaN(p0) ? 0 : velocity[i0] * a) + (Number.isNaN(p1) ? 0 : velocity[i1] * b)) / wsum;
    return { pitch: p, spread: s, velocity: v, gate: g };
  };

  return {
    sampleRate,
    duration,
    count,
    pitch,
    spread,
    velocity,
    gate,
    velLow: curve.velLow,
    velHigh: curve.velHigh,
    pitchMin: curve.pitchMin,
    pitchMax: curve.pitchMax,
    at,
  };
}