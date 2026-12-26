import type { CameraMode, ScoreModel } from '../core/types';
import { beatToSeconds, secondsToBeat } from '../core/time';

export interface Layout {
  width: number;
  height: number;
  scale: number;
  marginL: number;
  marginR: number;
  marginTop: number;
  marginBottom: number;
  plotW: number;
  plotTop: number;
  plotBottom: number;
}

export interface CameraConfig {
  mode: CameraMode;
  /** 分段翻页：每页多少拍（四分音符），默认 2 小节 */
  pageBeats?: number;
  /** 跟镜：每拍多少 px（1080p 基准），默认 180 */
  followPxPerBeat?: number;
  /**
   * 音高纵向幅度倍率（默认 1）：放大/压缩曲线上下摆动。
   * 1 = 原来自动适配（半音上限 28px@1080p）；>1 在高度允许范围内放大到铺满，<1 压扁。
   */
  pitchZoom?: number;
}

export interface PitchAxis {
  top: number;
  bottom: number;
  pxPerSemitone: number;
  pitchCenter: number;
  yCenter: number;
  yAtPitch(p: number): number;
}

/** 纵向音高轴：把音高（MIDI 半音，可小数）映射到屏幕 y。泳道模式下每条泳道各算一个。 */
export function makePitchAxis(
  top: number,
  bottom: number,
  scale: number,
  pitchRange: { min: number; max: number },
  zoom = 1,
): PitchAxis {
  const availH = Math.max(24, bottom - top);
  const rangeSemis = Math.max(4, pitchRange.max - pitchRange.min) + 3; // 上下留 1.5 半音
  const fit = availH / rangeSemis;
  const pxPerSemitone = Math.min(fit, 28 * scale * Math.max(0.05, zoom));
  const pitchCenter = (pitchRange.min + pitchRange.max) / 2;
  const yCenter = top + availH / 2;
  return {
    top,
    bottom,
    pxPerSemitone,
    pitchCenter,
    yCenter,
    yAtPitch: (p: number) => yCenter - (p - pitchCenter) * pxPerSemitone,
  };
}

/** 1080p 设计基准下的像素 → 任意分辨率的缩放系数 */
export function makeLayout(width: number, height: number): Layout {
  const scale = height / 1080;
  const marginL = 84 * scale;
  const marginR = 84 * scale;
  const marginTop = 72 * scale;
  const marginBottom = 92 * scale;
  return {
    width,
    height,
    scale,
    marginL,
    marginR,
    marginTop,
    marginBottom,
    plotW: Math.max(10, width - marginL - marginR),
    plotTop: marginTop,
    plotBottom: height - marginBottom,
  };
}

export interface CamView extends Layout {
  totalBeats: number;
  beatsPerBar: number;
  pxPerBeat: number;
  /** x = 0 处对应的拍数 */
  beatZeroX: number;
  /** 拍数 = beatZeroX + x * beatsPerPx */
  beatsPerPx: number;
  beatAtX(x: number): number;
  xAtBeat(b: number): number;
  xAtTime(t: number): number;
  timeAtX(x: number): number;
  playheadX: number;
  playheadBeat: number;
  /** 当前拍点脉冲强度 0..1（闭式衰减，帧纯净） */
  playheadPulse: number;
  visibleT0: number;
  visibleT1: number;
  pitchCenter: number;
  pxPerSemitone: number;
  yAtPitch(p: number): number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (u: number) => {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
};

/**
 * 计算某一时刻 t 的相机状态。
 * 三档镜头（全景 / 跟镜 / 分段翻页）共用同一套 `拍数 ↔ 屏幕 x` 线性映射：
 *   拍(x) = beatZeroX + x * beatsPerPx
 * 背景网格、曲线、播放头都从这一个映射里取位置，因此拍点与画面严格对齐。
 */
export function makeCamView(
  model: ScoreModel,
  pitchRange: { min: number; max: number },
  t: number,
  layout: Layout,
  config: CameraConfig,
): CamView {
  const { width, height, scale, marginL, plotW } = layout;

  // ---- 纵向（音高）----
  const axis = makePitchAxis(layout.plotTop, layout.plotBottom, scale, pitchRange, config.pitchZoom ?? 1);
  const pxPerSemitone = axis.pxPerSemitone;
  const pitchCenter = axis.pitchCenter;

  // ---- 横向（时间）----
  const totalBeats = Math.max(1e-6, model.totalBeats);
  const beatsPerBar = model.beatsPerBar > 0 ? model.beatsPerBar : 4;
  const tempos = model.tempos;
  const playBeatRaw = secondsToBeat(tempos, t);

  let pxPerBeat: number;
  let beatZeroX: number;
  let playheadX: number;

  const mode = config.mode;
  if (mode === 'follow') {
    pxPerBeat = (config.followPxPerBeat ?? 180) * scale;
    const beatsPerPx = 1 / pxPerBeat;
    playheadX = marginL + plotW * 0.28;
    beatZeroX = playBeatRaw - playheadX * beatsPerPx;
  } else if (mode === 'paged') {
    const pageBeats = Math.max(1, config.pageBeats ?? beatsPerBar * 2);
    pxPerBeat = plotW / pageBeats;
    const beatsPerPx = 1 / pxPerBeat;
    const pageFloat = playBeatRaw / pageBeats;
    const pageIdx = Math.floor(pageFloat);
    const frac = pageFloat - pageIdx;
    const SLIDE_START = 0.86;
    const slide =
      frac > SLIDE_START ? smooth((frac - SLIDE_START) / (1 - SLIDE_START)) * pageBeats : 0;
    const pageStart = pageIdx * pageBeats + slide;
    beatZeroX = pageStart - marginL * beatsPerPx;
    playheadX = clamp(marginL + (playBeatRaw - pageStart) * pxPerBeat, marginL, marginL + plotW);
  } else {
    // overview：整曲铺满一屏
    pxPerBeat = plotW / totalBeats;
    const beatsPerPx = 1 / pxPerBeat;
    beatZeroX = -marginL * beatsPerPx;
    playheadX = clamp(marginL + playBeatRaw * pxPerBeat, marginL, marginL + plotW);
  }

  const beatsPerPx = 1 / pxPerBeat;
  const beatAtX = (x: number) => beatZeroX + x * beatsPerPx;
  const xAtBeat = (b: number) => (b - beatZeroX) / beatsPerPx;
  const xAtTime = (tt: number) => xAtBeat(secondsToBeat(tempos, tt));
  const timeAtX = (x: number) => beatToSeconds(tempos, beatAtX(x));

  // 拍点脉冲：与拍点时间严格挂钩的闭式衰减
  const beatIdx = Math.floor(playBeatRaw + 1e-9);
  const beatTime = beatToSeconds(tempos, beatIdx);
  const phase = t - beatTime;
  let playheadPulse = 0;
  if (beatIdx >= -0.5 && phase >= 0 && phase < 0.5) {
    const m = beatIdx - beatsPerBar * Math.floor(beatIdx / beatsPerBar);
    const down = Math.abs(m) < 0.01;
    playheadPulse = Math.exp(-phase / 0.16) * (down ? 1 : 0.62);
  }

  return {
    ...layout,
    totalBeats,
    beatsPerBar,
    pxPerBeat,
    beatZeroX,
    beatsPerPx,
    beatAtX,
    xAtBeat,
    xAtTime,
    timeAtX,
    playheadX,
    playheadBeat: playBeatRaw,
    playheadPulse,
    visibleT0: timeAtX(0),
    visibleT1: timeAtX(width),
    pitchCenter,
    pxPerSemitone,
    yAtPitch: axis.yAtPitch,
  };
}