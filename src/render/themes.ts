export type RGB = [number, number, number];

export type ThemeId = 'night' | 'paper' | 'board' | 'rainbow';

export interface Theme {
  id: ThemeId;
  name: string;
  /** 背景渐变色（上→下），sRGB 0..255 */
  bgTop: RGB;
  bgBottom: RGB;
  gridColor: RGB;
  gridAlpha: number;
  gridMajorAlpha: number;
  /** 多轨/分轨调色板（阶段 1 取第 0 个） */
  trackColors: RGB[];
  /** 按音级（唱名）上色，覆盖 trackColors */
  colorByPitchClass: boolean;
  pitchClassColors: RGB[];
  /** 和弦展开带基础不透明度 */
  bandAlpha: number;
  /** 泛光强度（0 = 关闭） */
  bloom: number;
  bloomThreshold: number;
  /** 胶片颗粒/纸纹强度 */
  grain: number;
  vignette: number;
  /** 播放头颜色 */
  playheadColor: RGB;
  /** 线宽倍率 */
  lineScale: number;
  /** 未来（播放头右侧）线条保留的亮度比例：预读提示 */
  futureDim: number;
  /** 界面强调色 */
  uiAccent: string;
}

export function hex(h: string): RGB {
  const s = h.replace('#', '');
  const n = parseInt(s.length === 3 ? s.split('').map((c) => c + c).join('') : s, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 12 个音级（C..B）的色相环：按唱名/音名上色时使用 */
const PC_COLORS: RGB[] = [
  hex('#ff5a5f'), // C
  hex('#ff8a3d'), // C#
  hex('#ffc53d'), // D
  hex('#b8e986'), // D#
  hex('#5ce67a'), // E
  hex('#2fe3c4'), // F
  hex('#38c9ff'), // F#
  hex('#4f8dff'), // G
  hex('#8a6bff'), // G#
  hex('#c86bff'), // A
  hex('#ff6bd0'), // A#
  hex('#ff7a8a'), // B
];

export const THEMES: Record<ThemeId, Theme> = {
  night: {
    id: 'night',
    name: '夜光（默认）',
    bgTop: hex('#04060d'),
    bgBottom: hex('#0a1224'),
    gridColor: hex('#9fc0ff'),
    gridAlpha: 0.1,
    gridMajorAlpha: 0.24,
    trackColors: [hex('#3ee6ff'), hex('#ff62d2'), hex('#ffd166'), hex('#7dff8a'), hex('#a58bff'), hex('#ff7a59')],
    colorByPitchClass: false,
    pitchClassColors: PC_COLORS,
    bandAlpha: 0.22,
    bloom: 1.15,
    bloomThreshold: 0.22,
    grain: 0.028,
    vignette: 0.38,
    playheadColor: hex('#ffffff'),
    lineScale: 1.0,
    futureDim: 0.46,
    uiAccent: '#3ee6ff',
  },
  paper: {
    id: 'paper',
    name: '纸本墨线',
    bgTop: hex('#f7f2e6'),
    bgBottom: hex('#ece3cf'),
    gridColor: hex('#5a4a2e'),
    gridAlpha: 0.12,
    gridMajorAlpha: 0.3,
    trackColors: [hex('#1f2933'), hex('#b23a48'), hex('#2a6f4e'), hex('#7a5c2e'), hex('#5a4fcf'), hex('#1f7a8c')],
    colorByPitchClass: false,
    pitchClassColors: PC_COLORS,
    bandAlpha: 0.16,
    bloom: 0,
    bloomThreshold: 0.5,
    grain: 0.055,
    vignette: 0.1,
    playheadColor: hex('#c2410c'),
    lineScale: 1.0,
    futureDim: 0.55,
    uiAccent: '#c2410c',
  },
  board: {
    id: 'board',
    name: '白板投影',
    bgTop: hex('#ffffff'),
    bgBottom: hex('#f4f6f9'),
    gridColor: hex('#334155'),
    gridAlpha: 0.14,
    gridMajorAlpha: 0.32,
    trackColors: [hex('#0b57d0'), hex('#d93025'), hex('#188038'), hex('#e37400'), hex('#7b1fa2'), hex('#00838f')],
    colorByPitchClass: false,
    pitchClassColors: PC_COLORS,
    bandAlpha: 0.14,
    bloom: 0,
    bloomThreshold: 0.5,
    grain: 0,
    vignette: 0,
    playheadColor: hex('#d93025'),
    lineScale: 1.35,
    futureDim: 0.6,
    uiAccent: '#0b57d0',
  },
  rainbow: {
    id: 'rainbow',
    name: '唱名彩虹',
    bgTop: hex('#05060d'),
    bgBottom: hex('#0d1022'),
    gridColor: hex('#c8d0ff'),
    gridAlpha: 0.09,
    gridMajorAlpha: 0.22,
    trackColors: [hex('#ffffff')],
    colorByPitchClass: true,
    pitchClassColors: PC_COLORS,
    bandAlpha: 0.2,
    bloom: 1.0,
    bloomThreshold: 0.22,
    grain: 0.028,
    vignette: 0.36,
    playheadColor: hex('#ffffff'),
    lineScale: 1.0,
    futureDim: 0.5,
    uiAccent: '#ffc53d',
  },
};

export const THEME_LIST: Theme[] = [THEMES.night, THEMES.paper, THEMES.board, THEMES.rainbow];

export function rgb01(c: RGB, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  out[0] = c[0] / 255;
  out[1] = c[1] / 255;
  out[2] = c[2] / 255;
  return out;
}