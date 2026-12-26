/** 统一的内部数据模型：渲染器只认这里的结构，不关心输入来自 MIDI 还是音频分析。 */

export interface NoteEvent {
  /** 起始时间（秒） */
  start: number;
  /** 结束时间（秒） */
  end: number;
  /** MIDI 音高（半音数，允许小数） */
  midi: number;
  /** 力度 0..1 */
  velocity: number;
}

export interface TempoPoint {
  /** 该速度生效的时间（秒） */
  time: number;
  /** 每分钟四分音符数 */
  bpm: number;
  /** 该时刻对应的累计拍数（四分音符计） */
  beat: number;
}

export interface BeatPoint {
  time: number;
  beat: number;
  bar: number;
  beatInBar: number;
  isDownbeat: boolean;
}

export interface TrackData {
  index: number;
  name: string;
  channel: number;
  /** General MIDI 音色号 0..127（鼓轨忽略） */
  program: number;
  instrument: string;
  isDrum: boolean;
  notes: NoteEvent[];
}

export type CameraMode = 'overview' | 'follow' | 'paged';

/** 多轨同屏时的排布：lanes = 上下泳道分排；overlay = 同一音高坐标叠加 */
export type LayoutMode = 'lanes' | 'overlay';

export interface ScoreModel {
  fileName: string;
  /** 可视化总时长（秒），含尾部余量 */
  duration: number;
  /** 乐谱总拍数（四分音符计） */
  totalBeats: number;
  tracks: TrackData[];
  tempos: TempoPoint[];
  beats: BeatPoint[];
  /** 每小节占几个四分音符 */
  beatsPerBar: number;
  timeSigNumerator: number;
  timeSigDenominator: number;
}