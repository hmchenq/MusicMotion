export interface DynamicsOptions {
  /** 1080p 基准下的最小线宽（px，直径） */
  minWidth?: number;
  /** 1080p 基准下的最大线宽（px，直径） */
  maxWidth?: number;
  /** 感知曲线指数：<1 放大小力度差异，默认 0.7 */
  gamma?: number;
}

export interface DynamicValue {
  /** 1080p 基准线宽（直径 px） */
  width: number;
  /** 发光/亮度强度 0..1 */
  intensity: number;
}

export type DynamicsFn = (velocity: number) => DynamicValue;

/**
 * 力度 → 线宽/亮度的映射。
 * 用 1%/99% 分位做动态范围压缩（compress=0 用原始 0..1，compress=1 拉满该轨实际范围），
 * 避免多数 MIDI 力度集中在中段导致“看不出差别”。
 */
export function createDynamics(
  velLow: number,
  velHigh: number,
  compress: number,
  opts: DynamicsOptions = {},
): DynamicsFn {
  const minWidth = opts.minWidth ?? 2.4;
  const maxWidth = opts.maxWidth ?? 10.5;
  const gamma = opts.gamma ?? 0.7;
  const c = Math.min(1, Math.max(0, compress));
  const lo = c * velLow;
  const hi = 1 - c * (1 - velHigh);
  const span = Math.max(0.02, hi - lo);
  return (velocity: number): DynamicValue => {
    const vn = Math.min(1, Math.max(0, (velocity - lo) / span));
    const s = Math.pow(vn, gamma);
    return {
      width: minWidth + (maxWidth - minWidth) * s,
      intensity: 0.3 + 0.7 * s,
    };
  };
}