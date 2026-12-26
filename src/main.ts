import type { CameraMode, LayoutMode, NoteEvent, ScoreModel } from './core/types';
import { parseMidi, pickDefaultTrackIndex } from './io/midi';
import { modelToMidiBytes, trackSpec, buildLiveModel, type MidiTrackSpec } from './io/modelToMidi';
import { buildPitchCurve, type PitchCurve } from './model/pitchCentroid';
import { smoothCurve } from './model/smoothCurve';
import { createDynamics, type DynamicsFn } from './model/dynamics';
import { THEMES, THEME_LIST, hex, type RGB, type ThemeId } from './render/themes';
import { makeLayout, makeCamView, type CamView } from './render/camera';
import { Renderer, type SceneState, type SceneTrack } from './render/renderer';
import { synthesizeMidi, pcmToAudioBuffer } from './audio/synth';
import { GsPlayer } from './audio/gsPlayer';
import { createMidiBackend, type MidiBackend, type MidiPortInfo } from './midi/io';
import { exportMp4, downloadBlob } from './export/mp4';

/* ------------------------------------------------------------------ */
/* DOM                                                                 */
/* ------------------------------------------------------------------ */

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const viewCanvas = $<HTMLCanvasElement>('view');
const stageEl = $<HTMLElement>('stage');
const statusEl = $<HTMLDivElement>('status');
const hintEl = $<HTMLDivElement>('hint');
const legendEl = $<HTMLDivElement>('legend');
const fileInput = $<HTMLInputElement>('fileInput');
const fileMeta = $<HTMLSpanElement>('fileMeta');
const cameraSeg = $<HTMLDivElement>('cameraSeg');
const cameraNote = $<HTMLParagraphElement>('cameraNote');
const themeListEl = $<HTMLDivElement>('themeList');
const trackListEl = $<HTMLDivElement>('trackList');
const tracksAllBtn = $<HTMLButtonElement>('tracksAll');
const tracksOneBtn = $<HTMLButtonElement>('tracksOne');
const layoutSeg = $<HTMLDivElement>('layoutSeg');
const soundSourceSel = $<HTMLSelectElement>('soundSource');
const soundNote = $<HTMLParagraphElement>('soundNote');
const midiEnableBtn = $<HTMLButtonElement>('midiEnable');
const midiInputSel = $<HTMLSelectElement>('midiInput');
const midiOutputSel = $<HTMLSelectElement>('midiOutput');
const liveModeSeg = $<HTMLDivElement>('liveModeSeg');
const liveFinishBtn = $<HTMLButtonElement>('liveFinish');
const liveClearBtn = $<HTMLButtonElement>('liveClear');
const midiNote = $<HTMLParagraphElement>('midiNote');
const pitchZoomInput = $<HTMLInputElement>('pitchZoom');
const pitchZoomOut = $<HTMLOutputElement>('pitchZoomOut');
const smoothOnInput = $<HTMLInputElement>('smoothOn');
const smoothMsRow = $<HTMLLabelElement>('smoothMsRow');
const smoothMsInput = $<HTMLInputElement>('smoothMs');
const smoothMsOut = $<HTMLOutputElement>('smoothMsOut');
const compressInput = $<HTMLInputElement>('compress');
const compressOut = $<HTMLOutputElement>('compressOut');
const widthScaleInput = $<HTMLInputElement>('widthScale');
const widthOut = $<HTMLOutputElement>('widthOut');
const showBandInput = $<HTMLInputElement>('showBand');
const showGridInput = $<HTMLInputElement>('showGrid');
const resSelect = $<HTMLSelectElement>('resSelect');
const fpsSelect = $<HTMLSelectElement>('fpsSelect');
const exportBtn = $<HTMLButtonElement>('exportBtn');
const exportBar = $<HTMLDivElement>('exportBar');
const exportInfo = $<HTMLParagraphElement>('exportInfo');
const playBtn = $<HTMLButtonElement>('playBtn');
const seekInput = $<HTMLInputElement>('seek');
const timeNow = $<HTMLSpanElement>('timeNow');
const timeTotal = $<HTMLSpanElement>('timeTotal');

const params = new URLSearchParams(location.search);
let pendingInitialT: number | null = params.get('t') ? Number(params.get('t')) : null;
const pendingTracksParam = params.get('tracks');
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** 单文件 HTML 构建时会把资源以 base64 塞进这些 <script type="text/plain"> 节点 */
function inlineBase64(id: string): string | null {
  const el = document.getElementById(id);
  if (!el) return null;
  const t = (el.textContent ?? '').replace(/\s+/g, '');
  return t.length > 32 ? t : null;
}
function b64ToBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}
const inlineSf2B64 = inlineBase64('mm-inline-sf2');
const inlineDemoB64 = inlineBase64('mm-inline-demo');
const SINGLE_FILE = !!(inlineSf2B64 || inlineDemoB64) || location.protocol === 'file:';
const assetUrl = (p: string) => new URL(p, document.baseURI).href;

/* ------------------------------------------------------------------ */
/* 状态                                                                */
/* ------------------------------------------------------------------ */

interface TrackUi {
  visible: boolean;
  solo: boolean;
  mute: boolean;
  /** 自定义颜色 '#rrggbb'；null = 用当前主题的自动调色板 */
  color: string | null;
}

type LiveMode = 'off' | 'solo' | 'overlay';
type SoundSource = 'gs' | 'sf2';

const CAMERA_NOTES: Record<CameraMode, string> = {
  overview: '整曲铺满一屏，播放头沿线行进；左侧全亮、右侧为预读（半透明）。',
  follow: '播放头固定在左侧约 28%，线条向左滚动，右侧保留约 3–4 秒预读。',
  paged: '每 2 小节一屏，接近屏尾时平滑推入下一屏。',
};

const QWERTY: Record<string, number> = {
  KeyA: 60, KeyW: 61, KeyS: 62, KeyE: 63, KeyD: 64, KeyF: 65, KeyT: 66, KeyG: 67,
  KeyY: 68, KeyH: 69, KeyU: 70, KeyJ: 71, KeyK: 72, KeyO: 73, KeyL: 74, KeyP: 75, Semicolon: 76,
};

const state = {
  model: null as ScoreModel | null,
  trackUi: [] as TrackUi[],
  rawCurves: new Map<number, PitchCurve>(),

  // 映射参数
  cameraMode: 'overview' as CameraMode,
  themeId: 'night' as ThemeId,
  layoutMode: 'lanes' as LayoutMode,
  pitchZoom: 1.0,
  smoothOn: false,
  smoothMs: 150,
  compress: 0.7,
  widthScale: 1.0,
  showBand: true,
  showGrid: true,

  // 离线合成音频（内置音色）
  audio: null as AudioBuffer | null,
  audioKey: '',

  // 声音
  soundSource: 'sf2' as SoundSource,
  sf2Name: SINGLE_FILE ? 'TimGM6mb（精简版）' : 'GeneralUser GS',

  // MIDI 设备
  midi: {
    enabled: false,
    inputs: [] as MidiPortInfo[],
    outputs: [] as MidiPortInfo[],
    inputId: '',
    outputId: '',
    outputOpen: false,
  },

  // MIDI 键盘 / 实时演奏 / 跟弹
  live: {
    mode: 'off' as LiveMode,
    bpm: 90,
    soloActive: false,
    soloStartPerf: 0,
    soloNotes: [] as NoteEvent[],
    soloPending: new Map<number, { start: number; vel: number }>(),
    overlayNotes: [] as NoteEvent[],
    overlayPending: new Map<number, { start: number; vel: number }>(),
    keysHeld: new Map<string, number>(),
  },

  // 播放
  currentTime: 0,
  playing: false,
  audioCtx: null as AudioContext | null,
  sourceNode: null as AudioBufferSourceNode | null,
  startCtxTime: 0,
  startOffset: 0,
  useAudioClock: false,
  audioLatency: 0,
  startPerf: 0,

  exporting: false,
  exportOverride: null as { w: number; h: number; fps: number } | null,
  exportLimitSec: null as number | null,
};

let renderer: Renderer | null = null;
try {
  renderer = new Renderer(viewCanvas);
} catch (err) {
  setStatus('WebGL2 初始化失败：' + errMsg(err), 'error');
}

let midiBackend: MidiBackend | null = null;
let gsPlayer: GsPlayer | null = null;

const smoothCache = new WeakMap<PitchCurve, { ms: number; curve: PitchCurve }>();

/* ------------------------------------------------------------------ */
/* 状态提示                                                            */
/* ------------------------------------------------------------------ */

let statusTimer = 0;
function setStatus(text: string, kind: 'info' | 'busy' | 'ok' | 'error' = 'info', hideAfterMs = 0) {
  statusEl.textContent = text;
  statusEl.className = `status show ${kind}`;
  window.clearTimeout(statusTimer);
  if (hideAfterMs > 0) {
    statusTimer = window.setTimeout(() => statusEl.classList.remove('show'), hideAfterMs);
  }
}

let lastHint = '';
function setHint(text: string) {
  if (text === lastHint) return;
  lastHint = text;
  hintEl.textContent = text;
  hintEl.classList.toggle('show', text.length > 0);
}

/* ------------------------------------------------------------------ */
/* 音轨配置                                                            */
/* ------------------------------------------------------------------ */

function rgbToHex(c: RGB): string {
  return '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** 轨道的最终颜色：自定义优先，否则取当前主题调色板（按轨道序号稳定分配） */
function resolvedColor(ti: number): RGB {
  const ui = state.trackUi[ti];
  if (ui?.color) return hex(ui.color);
  const pal = THEMES[state.themeId].trackColors;
  return pal[ti % pal.length];
}

/** 实际参与显示 / 发声 / 导出的轨道：可见、未静音、有音符；有独奏时只留独奏轨 */
function audibleTrackIndexes(model: ScoreModel | null = state.model): number[] {
  if (!model) return [];
  const all: number[] = [];
  for (const tr of model.tracks) {
    const ui = state.trackUi[tr.index];
    if (!ui || !ui.visible || ui.mute || tr.notes.length === 0) continue;
    all.push(tr.index);
  }
  const solos = all.filter((i) => state.trackUi[i].solo);
  return solos.length ? solos : all;
}

function initTrackUi(model: ScoreModel) {
  const def = pickDefaultTrackIndex(model);
  state.trackUi = model.tracks.map((tr, i) => ({
    visible: i === def && tr.notes.length > 0,
    solo: false,
    mute: false,
    color: null,
  }));
  if (pendingTracksParam != null && pendingTracksParam !== '') {
    const list = pendingTracksParam.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n < model.tracks.length);
    if (list.length) {
      for (const ui of state.trackUi) ui.visible = false;
      for (const i of list) if (model.tracks[i].notes.length > 0) state.trackUi[i].visible = true;
    }
  }
  if (pendingTracksParam === 'all') {
    for (const ui of state.trackUi) ui.visible = true;
  }
}

function setTrackUi(ti: number, patch: Partial<TrackUi>) {
  const ui = state.trackUi[ti];
  if (!ui) return;
  Object.assign(ui, patch);
  onTrackUiChanged(false);
}

function renderTrackList() {
  const model = state.model;
  trackListEl.replaceChildren();
  if (!model) return;
  const theme = THEMES[state.themeId];
  model.tracks.forEach((tr, i) => {
    const ui = state.trackUi[i];
    if (!ui) return;
    const row = document.createElement('div');
    row.className = 'track-row' + (!ui.visible || ui.mute ? ' off' : '');
    row.dataset.track = String(i);
    row.title = `${tr.name} · ${tr.instrument} · ${tr.notes.length} 音符${tr.isDrum ? ' · 鼓轨' : ''}`;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = ui.visible;
    cb.title = '参与显示与生成';
    cb.disabled = tr.notes.length === 0;
    cb.addEventListener('change', () => setTrackUi(i, { visible: cb.checked }));

    const autoHex = rgbToHex(theme.trackColors[i % theme.trackColors.length]);
    const col = document.createElement('input');
    col.type = 'color';
    col.value = ui.color ?? autoHex;
    col.title = '自定义轨道颜色';
    col.addEventListener('input', () => {
      ui.color = col.value;
      // 取色过程中不重建列表（否则会打断系统取色器）
      onTrackUiChanged(true);
    });

    const autoBtn = document.createElement('button');
    autoBtn.className = 'tbtn auto' + (ui.color ? '' : ' on');
    autoBtn.textContent = '↺';
    autoBtn.title = '恢复主题自动配色';
    autoBtn.addEventListener('click', () => setTrackUi(i, { color: null }));

    const name = document.createElement('span');
    name.className = 'tname';
    name.textContent = tr.name;

    const cnt = document.createElement('span');
    cnt.className = 'tcount';
    cnt.textContent = String(tr.notes.length);

    const sBtn = document.createElement('button');
    sBtn.className = 'tbtn' + (ui.solo ? ' on' : '');
    sBtn.textContent = 'S';
    sBtn.title = '独奏：只显示 / 只发声这一条';
    sBtn.disabled = tr.notes.length === 0;
    sBtn.addEventListener('click', () => setTrackUi(i, { solo: !ui.solo, visible: ui.solo ? ui.visible : true }));

    const mBtn = document.createElement('button');
    mBtn.className = 'tbtn' + (ui.mute ? ' on' : '');
    mBtn.textContent = 'M';
    mBtn.title = '静音：不显示也不发声';
    mBtn.disabled = tr.notes.length === 0;
    mBtn.addEventListener('click', () => setTrackUi(i, { mute: !ui.mute }));

    row.append(cb, col, autoBtn, name, cnt, sBtn, mBtn);
    trackListEl.append(row);
  });
}

let previewSynthTimer = 0;
function onTrackUiChanged(skipList = false) {
  if (!skipList) renderTrackList();
  updateLegend();
  refreshGsScore();
  schedulePreviewSynth(180);
}

function updateLegend() {
  const model = state.model;
  if (!model) return;
  let show = false;
  let text = '';
  let color = '#ffffff';
  if (isLiveSoloMode()) {
    const notes = liveSoloAllNotes(liveSoloTime());
    if (notes.length || state.live.soloActive) {
      show = true;
      text = '键盘 · 实时演奏';
      color = '#ffd166';
    }
  } else {
    const aud = audibleTrackIndexes(model);
    if (aud.length === 1) {
      show = true;
      const tr = model.tracks[aud[0]];
      text = tr.name;
      color = rgbToHex(resolvedColor(aud[0]));
    }
  }
  legendEl.style.display = show ? 'flex' : 'none';
  if (!show) return;
  legendEl.replaceChildren();
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = color;
  dot.style.color = color;
  legendEl.append(dot, document.createTextNode(text));
}

/* ------------------------------------------------------------------ */
/* 曲线（原始 200Hz 采样 + 可选平滑）                                   */
/* ------------------------------------------------------------------ */

function applySmooth(raw: PitchCurve): PitchCurve {
  if (!state.smoothOn || state.smoothMs <= 0) return raw;
  const hit = smoothCache.get(raw);
  if (hit && hit.ms === state.smoothMs) return hit.curve;
  const sm = smoothCurve(raw, { windowSec: state.smoothMs / 1000 });
  smoothCache.set(raw, { ms: state.smoothMs, curve: sm });
  return sm;
}

function rawCurveFor(model: ScoreModel, ti: number): PitchCurve {
  let c = state.rawCurves.get(ti);
  if (!c) {
    c = buildPitchCurve(model.tracks[ti].notes, model.duration);
    state.rawCurves.set(ti, c);
  }
  return c;
}

function makeSceneTrack(
  key: string,
  label: string,
  notes: NoteEvent[],
  duration: number,
  color: RGB,
  pitchClassColors: boolean,
  cachedRaw?: PitchCurve,
): SceneTrack {
  const raw = cachedRaw ?? buildPitchCurve(notes, duration);
  const curve = applySmooth(raw);
  const dynamics = createDynamics(raw.velLow, raw.velHigh, state.compress);
  return { key, label, curve, notes, dynamics, color, pitchClassColors };
}

/** 收集当前要画的轨道（静态文件轨 + 现场/跟弹轨），预览与导出共用 */
function collectSceneTracks(model: ScoreModel, nowT: number, liveSoloNotes: NoteEvent[] | null): SceneTrack[] {
  const theme = THEMES[state.themeId];
  if (liveSoloNotes) {
    const dur = liveSoloDuration(nowT);
    return [makeSceneTrack('live', '键盘 · 实时演奏', liveSoloNotes, dur, hex('#ffd166'), false)];
  }
  const out: SceneTrack[] = [];
  for (const ti of audibleTrackIndexes(model)) {
    const tr = model.tracks[ti];
    const custom = !!state.trackUi[ti]?.color;
    out.push(
      makeSceneTrack(`t${ti}`, tr.name, tr.notes, model.duration, resolvedColor(ti), !custom, rawCurveFor(model, ti)),
    );
  }
  const ov = overlayAllNotes(nowT);
  if (ov.length) {
    out.push(makeSceneTrack('live-ov', '键盘 · 跟弹', ov, model.duration, hex('#ffb347'), false));
  }
  // 只有 1 条静态轨且没有现场轨时，彩虹主题的颜色规则交给 renderer 的 theme.colorByPitchClass 处理
  if (out.length === 1 && out[0].key.startsWith('t') && theme.colorByPitchClass && !state.trackUi[audibleTrackIndexes(model)[0]]?.color) {
    out[0].pitchClassColors = true;
  }
  return out;
}

function sceneUnionRange(tracks: SceneTrack[]): { min: number; max: number } {
  let mn = Infinity;
  let mx = -Infinity;
  for (const t of tracks) {
    mn = Math.min(mn, t.curve.pitchMin);
    mx = Math.max(mx, t.curve.pitchMax);
  }
  if (!Number.isFinite(mn)) return { min: 60, max: 64 };
  return { min: mn, max: mx };
}

/* ------------------------------------------------------------------ */
/* 现场演奏 / 跟弹：音符与时钟                                         */
/* ------------------------------------------------------------------ */

function isLiveSoloMode(): boolean {
  return state.live.mode === 'solo';
}

function liveSoloTime(): number {
  if (!state.live.soloActive) return 0;
  return Math.max(0, (performance.now() - state.live.soloStartPerf) / 1000);
}

function liveSoloAllNotes(nowT: number): NoteEvent[] {
  if (!state.live.soloNotes.length && state.live.soloPending.size === 0) return [];
  const out = state.live.soloNotes.slice();
  state.live.soloPending.forEach((p, midi) => {
    out.push({ start: p.start, end: Math.max(nowT, p.start + 0.03), midi, velocity: p.vel });
  });
  return out;
}

function liveSoloDuration(nowT: number): number {
  let last = 0;
  const notes = liveSoloAllNotes(nowT);
  for (const n of notes) last = Math.max(last, n.end);
  return Math.max(4, Math.max(last, nowT) + 2);
}

function liveSoloModel(nowT: number): ScoreModel {
  const notes = liveSoloAllNotes(nowT);
  return buildLiveModel(notes, state.live.bpm, liveSoloDuration(nowT), '现场演奏');
}

function overlayAllNotes(nowT: number): NoteEvent[] {
  if (!state.live.overlayNotes.length && state.live.overlayPending.size === 0) return [];
  const out = state.live.overlayNotes.slice();
  state.live.overlayPending.forEach((p, midi) => {
    out.push({ start: p.start, end: Math.max(nowT, p.start + 0.03), midi, velocity: p.vel });
  });
  return out;
}

function closeOverlayPending(t: number) {
  if (!state.live.overlayPending.size) return;
  state.live.overlayPending.forEach((p, midi) => {
    state.live.overlayNotes.push({ start: p.start, end: Math.max(t, p.start + 0.03), midi, velocity: p.vel });
  });
  state.live.overlayPending.clear();
}

function closeSoloPending(t: number) {
  if (!state.live.soloPending.size) return;
  state.live.soloPending.forEach((p, midi) => {
    state.live.soloNotes.push({ start: p.start, end: Math.max(t, p.start + 0.03), midi, velocity: p.vel });
  });
  state.live.soloPending.clear();
}

function liveNoteOn(midi: number, vel = 0.82) {
  const mode = state.live.mode;
  if (mode === 'off') return;
  const key = clamp(Math.round(midi), 0, 127);
  const v = clamp(vel, 0.05, 1);
  if (mode === 'solo') {
    if (!state.live.soloActive) {
      state.live.soloActive = true;
      state.live.soloStartPerf = performance.now();
      state.currentTime = 0;
      updateLegend();
    }
    const t = liveSoloTime();
    const prev = state.live.soloPending.get(key);
    if (prev) state.live.soloNotes.push({ start: prev.start, end: Math.max(t, prev.start + 0.03), midi: key, velocity: prev.vel });
    state.live.soloPending.set(key, { start: t, vel: v });
  } else if (mode === 'overlay') {
    const t = getPlayTime();
    const prev = state.live.overlayPending.get(key);
    if (prev) state.live.overlayNotes.push({ start: prev.start, end: Math.max(t, prev.start + 0.03), midi: key, velocity: prev.vel });
    state.live.overlayPending.set(key, { start: t, vel: v });
  }
  if (state.midi.outputOpen) sendOut([0x90 | 15, key, Math.max(1, Math.round(v * 127))]);
}

function liveNoteOff(midi: number) {
  const key = clamp(Math.round(midi), 0, 127);
  const mode = state.live.mode;
  if (mode === 'solo') {
    const p = state.live.soloPending.get(key);
    if (p) {
      const t = liveSoloTime();
      state.live.soloNotes.push({ start: p.start, end: Math.max(t, p.start + 0.03), midi: key, velocity: p.vel });
      state.live.soloPending.delete(key);
    }
  } else if (mode === 'overlay') {
    const p = state.live.overlayPending.get(key);
    if (p) {
      const t = getPlayTime();
      state.live.overlayNotes.push({ start: p.start, end: Math.max(t, p.start + 0.03), midi: key, velocity: p.vel });
      state.live.overlayPending.delete(key);
    }
  }
  if (state.midi.outputOpen) sendOut([0x80 | 15, key, 0]);
}

function finishLiveSolo() {
  if (state.live.mode !== 'solo' && !state.live.soloActive) return;
  const t = liveSoloTime();
  closeSoloPending(t);
  const notes = state.live.soloNotes.slice();
  state.live.soloActive = false;
  state.live.soloNotes = [];
  state.live.soloPending.clear();
  state.live.keysHeld.clear();
  if (!notes.length) {
    setStatus('还没有录到音符：先弹几个音再点「结束并保留」', 'info', 2500);
    if (state.live.mode === 'solo') {
      state.live.mode = 'off';
      syncLiveModeUI();
    }
    updateLegend();
    return;
  }
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  let last = 0;
  for (const n of notes) last = Math.max(last, n.end);
  const model = buildLiveModel(notes, state.live.bpm, Math.max(2, last + 1.2), '现场演奏');
  state.live.mode = 'off';
  syncLiveModeUI();
  adoptModel(model);
  setStatus(`已保留现场演奏（${notes.length} 个音）· 可回放 / 导出`, 'ok', 2600);
}

function setLiveMode(mode: LiveMode) {
  if (mode === state.live.mode) return;
  const prev = state.live.mode;
  if (prev === 'solo' && (state.live.soloNotes.length || state.live.soloPending.size)) {
    finishLiveSolo();
    if (mode === 'off') return;
  }
  if (prev === 'solo') {
    state.live.soloActive = false;
    state.live.soloNotes = [];
    state.live.soloPending.clear();
    state.live.keysHeld.clear();
  }
  state.live.mode = mode;
  syncLiveModeUI();
  updateLegend();
  if (mode !== 'off' && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (mode === 'solo') {
    if (state.playing) stopPlayback();
    state.currentTime = 0;
    state.live.soloActive = false;
    state.live.soloNotes = [];
    state.live.soloPending.clear();
    setStatus('实时演奏：弹下第一个音开始计时（没接琴可用电脑键盘 A W S E D F T G Y H U J K）', 'info', 4000);
  } else if (mode === 'overlay') {
    setStatus('跟弹对比：点播放后再弹琴，你的弹奏会叠加成一条金色线（并一起导出）', 'info', 3800);
  }
  updateTransport();
}

function syncLiveModeUI() {
  for (const b of liveModeSeg.querySelectorAll<HTMLButtonElement>('button')) {
    b.classList.toggle('on', b.dataset.mode === state.live.mode);
  }
  liveFinishBtn.disabled = state.live.mode !== 'solo';
}

/* ------------------------------------------------------------------ */
/* MIDI 设备 / 系统音源 / 内置音色                                      */
/* ------------------------------------------------------------------ */

function sendOut(bytes: number[]) {
  if (!midiBackend || !state.midi.outputOpen) return;
  try {
    const r = midiBackend.send(bytes);
    if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
  } catch {
    /* ignore */
  }
}

function sendLiveChannelSetup() {
  sendOut([0xc0 | 15, 0]);
  sendOut([0xb0 | 15, 7, 112]);
  sendOut([0xb0 | 15, 10, 64]);
}

function outputName(id: string): string {
  return state.midi.outputs.find((o) => o.id === id)?.name ?? id;
}

function fillMidiSelects() {
  midiInputSel.replaceChildren();
  const o0 = document.createElement('option');
  o0.value = '';
  o0.textContent = state.midi.inputs.length ? 'MIDI 输入：不启用' : 'MIDI 输入：未发现设备';
  midiInputSel.append(o0);
  for (const p of state.midi.inputs) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = `输入：${p.name}`;
    midiInputSel.append(o);
  }
  midiInputSel.value = state.midi.inputId;

  midiOutputSel.replaceChildren();
  const p0 = document.createElement('option');
  p0.value = '';
  p0.textContent = state.midi.outputs.length ? 'MIDI 输出：不启用' : 'MIDI 输出：未发现设备';
  midiOutputSel.append(p0);
  for (const p of state.midi.outputs) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = `输出：${p.name}`;
    midiOutputSel.append(o);
  }
  midiOutputSel.value = state.midi.outputId;
}

function updateSoundNote() {
  const src = state.soundSource;
  if (src === 'gs') {
    if (state.midi.outputOpen) {
      soundNote.textContent = `系统音源：${outputName(state.midi.outputId)}（预览与键盘实时发声）。导出 MP4 时声轨改用${state.sf2Name}离线合成——系统音源的输出无法被直接录制。`;
    } else {
      soundNote.textContent = '尚未连接系统音源：点下方「连接 MIDI 设备 / 系统音源」，或改用内置音色。';
    }
  } else {
    soundNote.textContent = `内置音色：${state.sf2Name}；预览与导出共用同一份离线合成（${
      SINGLE_FILE ? '已内嵌在 HTML 里，无需联网' : '来自 public/soundfonts'
    }）。`;
  }
}

function refreshGsScore() {
  const model = state.model;
  if (!model) return;
  if (!gsPlayer && midiBackend) {
    gsPlayer = new GsPlayer({
      send: (bytes) => {
        if (midiBackend && state.midi.outputOpen) return midiBackend.send(bytes);
      },
    });
  }
  if (gsPlayer && !isLiveSoloMode()) gsPlayer.setScore(model, audibleTrackIndexes(model), false);
}

function onMidiMessage(bytes: Uint8Array) {
  if (bytes.length < 2) return;
  const st = bytes[0] & 0xf0;
  if (st === 0x90 && bytes.length >= 3) {
    if (bytes[2] > 0) liveNoteOn(bytes[1], bytes[2] / 127);
    else liveNoteOff(bytes[1]);
  } else if (st === 0x80) {
    liveNoteOff(bytes[1]);
  }
}

async function selectMidiInput(id: string) {
  if (!midiBackend) return;
  try {
    await midiBackend.closeInput();
    state.midi.inputId = '';
    if (id) {
      await midiBackend.openInput(id, onMidiMessage);
      state.midi.inputId = id;
      midiNote.textContent = `已连接输入：${state.midi.inputs.find((p) => p.id === id)?.name ?? id}。选「实时演奏」或「跟弹对比」开始弹。`;
    }
  } catch (err) {
    midiNote.textContent = '打开 MIDI 输入失败：' + errMsg(err);
  }
  fillMidiSelects();
}

async function selectMidiOutput(id: string) {
  if (!midiBackend) return;
  try {
    await midiBackend.closeOutput();
    state.midi.outputOpen = false;
    state.midi.outputId = '';
    if (id) {
      await midiBackend.openOutput(id);
      state.midi.outputId = id;
      state.midi.outputOpen = true;
      sendLiveChannelSetup();
    }
  } catch (err) {
    state.midi.outputOpen = false;
    midiNote.textContent = '打开 MIDI 输出失败：' + errMsg(err);
  }
  fillMidiSelects();
  updateSoundNote();
  refreshGsScore();
}

/** 连接 MIDI 设备（输入 + 输出）与系统音源；网页版会弹出浏览器的 MIDI 授权请求 */
async function enableMidi(): Promise<boolean> {
  midiEnableBtn.disabled = true;
  const prevText = midiEnableBtn.textContent;
  midiEnableBtn.textContent = '正在请求 MIDI 权限…';
  try {
    if (!midiBackend) midiBackend = createMidiBackend();
    if (!midiBackend) throw new Error('当前环境不支持 MIDI（网页版请用 Chrome / Edge 桌面版；单文件 HTML 也可用，首次会询问权限）');
    const [ins, outs] = await Promise.all([midiBackend.listInputs(), midiBackend.listOutputs()]);
    state.midi.inputs = ins;
    state.midi.outputs = outs;
    state.midi.enabled = true;

    if (outs.length) {
      const prefer =
        outs.find((o) => /gs\s*wavetable/i.test(o.name)) ??
        outs.find((o) => /wavetable|synth/i.test(o.name)) ??
        outs[0];
      if (!state.midi.outputOpen || state.midi.outputId == null) await selectMidiOutput(prefer.id);
    }
    if (ins.length) {
      const keep = ins.some((p) => p.id === state.midi.inputId);
      if (!keep) await selectMidiInput(ins[0].id);
    }
    fillMidiSelects();
    midiEnableBtn.textContent = '已连接 · 点击刷新 MIDI 设备';
    const hasGs = state.midi.outputOpen;
    if (hasGs && state.soundSource !== 'gs') {
      await setSoundSource('gs');
    }
    const inOk = !!state.midi.inputId;
    midiNote.textContent =
      `输入 ${ins.length} 个` +
      (ins.length && !inOk ? '（端口打开失败，可能被其他程序占用或驱动异常）' : inOk ? '（已连接）' : '') +
      ` · 输出 ${outs.length} 个` +
      (hasGs
        ? ` · 系统音源：${outputName(state.midi.outputId)}`
        : outs.length
          ? '（打开失败，将改用内置音色）'
          : '（未发现系统音源，将使用内置音色）');
    return true;
  } catch (err) {
    state.midi.enabled = false;
    midiEnableBtn.textContent = prevText && !prevText.includes('正在') ? prevText : '连接 MIDI 设备 / 系统音源';
    midiNote.textContent = 'MIDI 初始化失败：' + errMsg(err);
    return false;
  } finally {
    midiEnableBtn.disabled = false;
  }
}

async function setSoundSource(src: SoundSource) {
  if (src === 'gs' && !state.midi.outputOpen) {
    const ok = await enableMidi();
    if (!ok || !state.midi.outputOpen) {
      state.soundSource = 'sf2';
      soundSourceSel.value = 'sf2';
      updateSoundNote();
      setStatus('没有可用的系统音源，已改用内置音色', 'info', 2800);
      return;
    }
  }
  state.soundSource = src;
  soundSourceSel.value = src;
  updateSoundNote();
  if (src === 'sf2') {
    schedulePreviewSynth(0);
  } else {
    // 切到系统音源：若正在播放则重启用 MIDI 输出
    if (state.playing) {
      const t = getPlayTime();
      stopPlayback();
      state.currentTime = t;
      startPlayback();
    }
  }
}

let sfPromise: Promise<ArrayBuffer> | null = null;
function getSoundFont(): Promise<ArrayBuffer> {
  if (!sfPromise) {
    sfPromise = (async () => {
      if (inlineSf2B64) {
        // 让出一次主线程，避免大 base64 解码卡住首帧
        await new Promise((r) => setTimeout(r, 0));
        return b64ToBuffer(inlineSf2B64);
      }
      const file = SINGLE_FILE ? 'soundfonts/TimGM6mb.sf2' : 'soundfonts/GeneralUser-GS.sf2';
      const r = await fetch(assetUrl(file));
      if (!r.ok) throw new Error('音色库下载失败 HTTP ' + r.status);
      return r.arrayBuffer();
    })();
    sfPromise.catch(() => {
      sfPromise = null;
    });
  }
  return sfPromise;
}

/* ------------------------------------------------------------------ */
/* 内置音色离线合成（预览缓冲 + 导出共用）                               */
/* ------------------------------------------------------------------ */

let previewSynthJob = 0;

function previewKey(model: ScoreModel): string {
  return `${model.fileName}|${model.duration.toFixed(2)}|${audibleTrackIndexes(model).join(',')}`;
}

/** 预览用：按当前“参与/独奏/静音”的轨道离线合成一份 AudioBuffer（仅内置音色模式需要） */
async function runPreviewSynth(quiet = false): Promise<void> {
  const model = state.model;
  if (!model || isLiveSoloMode()) return;
  const aud = audibleTrackIndexes(model);
  if (!aud.length) {
    state.audio = null;
    state.audioKey = '';
    return;
  }
  const key = previewKey(model);
  if (state.audio && state.audioKey === key) return;
  const job = ++previewSynthJob;
  try {
    if (!quiet) setStatus('正在合成声轨（内置音色离线渲染）…', 'busy');
    const sf = await getSoundFont();
    if (job !== previewSynthJob) return;
    const specs: MidiTrackSpec[] = aud.map((i) => trackSpec(model.tracks[i]));
    const bytes = modelToMidiBytes(model, specs);
    const res = await synthesizeMidi(bytes, sf, 48000, 2.0);
    if (job !== previewSynthJob) return;
    state.audio = pcmToAudioBuffer(res);
    state.audioKey = key;
    if (!quiet) setStatus(`声轨就绪 · ${(res.left.length / res.sampleRate).toFixed(1)} s（${aud.length} 轨）`, 'ok', 2200);
  } catch (err) {
    console.error(err);
    if (job === previewSynthJob) {
      state.audio = null;
      state.audioKey = '';
      setStatus('声轨合成失败，预览将无声：' + errMsg(err), 'error');
    }
  }
}

function schedulePreviewSynth(delayMs: number) {
  window.clearTimeout(previewSynthTimer);
  if (state.soundSource !== 'sf2' || isLiveSoloMode()) return;
  previewSynthTimer = window.setTimeout(() => void runPreviewSynth(false), delayMs);
}

/** 导出用：按 specs（可含跟弹轨）离线合成音频；失败返回 null（导出无声） */
async function renderExportAudio(model: ScoreModel, specs: MidiTrackSpec[]): Promise<AudioBuffer | null> {
  if (!specs.length) return null;
  try {
    const sf = await getSoundFont();
    const bytes = modelToMidiBytes(model, specs);
    const res = await synthesizeMidi(bytes, sf, 48000, 2.0);
    return pcmToAudioBuffer(res);
  } catch (err) {
    console.error(err);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* 加载 / 采用模型                                                     */
/* ------------------------------------------------------------------ */

function adoptModel(model: ScoreModel) {
  stopPlayback();
  previewSynthJob++;
  state.model = model;
  state.currentTime = 0;
  state.audio = null;
  state.audioKey = '';
  state.rawCurves.clear();
  state.live.overlayNotes = [];
  state.live.overlayPending.clear();
  state.live.keysHeld.clear();

  initTrackUi(model);
  renderTrackList();
  updateLegend();
  timeTotal.textContent = fmtTime(model.duration);
  fileMeta.textContent = `${model.fileName} · ${model.tracks.length} 轨 · ${model.duration.toFixed(1)} s`;
  if (pendingInitialT != null && Number.isFinite(pendingInitialT)) {
    state.currentTime = clamp(pendingInitialT, 0, model.duration);
    pendingInitialT = null;
  }
  updateTransport();
  refreshGsScore();
  schedulePreviewSynth(0);
  void maybeRunSelfTest();
}

async function loadMidiBuffer(buffer: ArrayBuffer, name: string) {
  let model: ScoreModel;
  try {
    model = parseMidi(buffer, name);
  } catch (err) {
    setStatus('MIDI 解析失败：' + errMsg(err), 'error');
    return;
  }
  adoptModel(model);
  setStatus(`${name} · ${model.tracks.length} 轨 · ${model.duration.toFixed(1)} s`, 'info', 3000);
}

/* ------------------------------------------------------------------ */
/* 播放时钟（音频缓冲主时钟 / 系统音源 MIDI 调度 / 性能时钟）            */
/* ------------------------------------------------------------------ */

function activeModel(): ScoreModel | null {
  if (isLiveSoloMode()) return liveSoloModel(liveSoloTime());
  return state.model;
}

function ensureAudioCtx(): AudioContext {
  if (!state.audioCtx) {
    state.audioCtx = new AudioContext({ latencyHint: 'interactive' });
  }
  return state.audioCtx;
}

function getPlayTime(): number {
  if (isLiveSoloMode()) return liveSoloTime();
  const model = state.model;
  if (!model) return 0;
  let t = state.currentTime;
  if (state.playing) {
    if (state.useAudioClock && state.audioCtx) {
      t = state.startOffset + (state.audioCtx.currentTime - state.startCtxTime) - state.audioLatency;
      t = Math.max(state.startOffset, t);
    } else {
      t = state.startOffset + (performance.now() - state.startPerf) / 1000;
    }
  }
  return Math.min(model.duration, Math.max(0, t));
}

function startPlayback() {
  if (isLiveSoloMode()) {
    setStatus('实时演奏进行中：弹完点「结束并保留」再回放', 'info', 2400);
    return;
  }
  const model = state.model;
  if (!model) return;
  if (state.currentTime >= model.duration - 0.03) state.currentTime = 0;
  state.playing = true;
  state.startOffset = state.currentTime;

  if (state.soundSource === 'gs' && gsPlayer && state.midi.outputOpen) {
    gsPlayer.setScore(model, audibleTrackIndexes(model));
    const now = performance.now();
    state.useAudioClock = false;
    state.startPerf = now;
    if (gsPlayer.hasScore()) gsPlayer.start(state.currentTime, now);
  } else if (state.audio) {
    const ctx = ensureAudioCtx();
    void ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = state.audio;
    src.connect(ctx.destination);
    const startAt = ctx.currentTime + 0.035;
    src.start(startAt, state.currentTime);
    state.sourceNode = src;
    state.startCtxTime = startAt;
    state.useAudioClock = true;
    const anyCtx = ctx as AudioContext & { outputLatency?: number };
    state.audioLatency = anyCtx.outputLatency ?? ctx.baseLatency ?? 0;
  } else {
    state.useAudioClock = false;
    state.startPerf = performance.now();
    schedulePreviewSynth(0);
  }
  playBtn.textContent = '❚❚';
  playBtn.classList.add('playing');
}

function stopPlayback() {
  state.playing = false;
  if (state.sourceNode) {
    try {
      state.sourceNode.stop();
    } catch {
      /* already stopped */
    }
    state.sourceNode.disconnect();
    state.sourceNode = null;
  }
  gsPlayer?.stop();
  playBtn.textContent = '▶';
  playBtn.classList.remove('playing');
}

function pausePlayback() {
  if (!state.playing) return;
  state.currentTime = getPlayTime();
  closeOverlayPending(state.currentTime);
  stopPlayback();
  updateTransport();
}

function togglePlayback() {
  if (!state.model) return;
  if (state.playing) pausePlayback();
  else startPlayback();
}

function seekTo(t: number) {
  const model = state.model;
  if (!model || isLiveSoloMode()) return;
  const wasPlaying = state.playing;
  closeOverlayPending(state.currentTime);
  if (wasPlaying) stopPlayback();
  state.currentTime = clamp(t, 0, model.duration);
  updateTransport();
  if (wasPlaying) startPlayback();
}

/* ------------------------------------------------------------------ */
/* 渲染主循环                                                          */
/* ------------------------------------------------------------------ */

function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function updateTransport() {
  const model = activeModel();
  if (!model) return;
  const dur = Math.max(0.1, model.duration);
  const t = isLiveSoloMode() ? liveSoloTime() : state.currentTime;
  timeNow.textContent = fmtTime(t);
  timeTotal.textContent = fmtTime(dur);
  seekInput.value = String(Math.round(clamp(t / dur, 0, 1) * 1000));
}

function updateHint(view: CamView, tracks: SceneTrack[]) {
  const s = view.scale;
  if (isLiveSoloMode()) {
    if (!state.live.soloActive) setHint('实时演奏：弹下琴键开始（没接 MIDI 键盘可用电脑键盘 A W S E D F T G Y H U J K）。');
    else setHint('实时演奏中 · 弹完点右侧「结束并保留」，就能回放、导出。');
    return;
  }
  if (!tracks.length) {
    setHint('没有参与的音轨：请在右侧「音轨」列表勾选至少一条（或在左键点轨道前的复选框）。');
    return;
  }
  if (state.live.mode === 'overlay' && state.live.overlayNotes.length === 0 && state.live.overlayPending.size === 0) {
    setHint('跟弹对比：点播放后弹琴，会叠加一条金色键盘线（金色线会一起导出）。');
    return;
  }
  if (state.cameraMode === 'overview' && view.pxPerBeat < 25 * s) {
    setHint('全景下整曲比较挤：点右侧「跟镜」或「翻页」可看清每个音。');
    return;
  }
  setHint('');
}

function draw() {
  if (!renderer) return;
  const liveSolo = isLiveSoloMode();
  const nowT = liveSoloTime();
  const model = liveSolo ? liveSoloModel(nowT) : state.model;
  if (!model) return;
  const rect = viewCanvas.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(2, Math.round(rect.width * dpr));
  const h = Math.max(2, Math.round(rect.height * dpr));
  if (viewCanvas.width !== w || viewCanvas.height !== h) {
    viewCanvas.width = w;
    viewCanvas.height = h;
  }
  const layout = makeLayout(w, h);
  const tracks = collectSceneTracks(model, nowT, liveSolo ? liveSoloAllNotes(nowT) : null);
  const range = sceneUnionRange(tracks);
  const tNow = liveSolo ? nowT : state.currentTime;
  const view = makeCamView(model, range, tNow, layout, {
    mode: state.cameraMode,
    pageBeats: model.beatsPerBar * 2,
    pitchZoom: state.pitchZoom,
  });
  const scene: SceneState = {
    model,
    tracks,
    theme: THEMES[state.themeId],
    currentTime: tNow,
    widthScale: state.widthScale,
    showBand: state.showBand,
    showGrid: state.showGrid,
    layoutMode: state.layoutMode,
    pitchZoom: state.pitchZoom,
  };
  renderer.render(view, scene);
  updateHint(view, tracks);
}

function frame() {
  requestAnimationFrame(frame);
  if (isLiveSoloMode()) {
    state.currentTime = liveSoloTime();
    if (state.live.soloActive) updateTransport();
  } else if (state.playing && state.model) {
    gsPlayer?.tick(performance.now());
    const t = getPlayTime();
    if (t >= state.model.duration - 1e-3) {
      state.currentTime = state.model.duration;
      closeOverlayPending(state.currentTime);
      stopPlayback();
    } else {
      state.currentTime = t;
    }
    updateTransport();
  }
  draw();
}

/* ------------------------------------------------------------------ */
/* 导出                                                                */
/* ------------------------------------------------------------------ */

async function doExport(): Promise<Blob | null> {
  if (state.exporting) return null;
  const liveSolo = isLiveSoloMode();
  let model: ScoreModel | null = null;
  let tracks: SceneTrack[] = [];
  let audioSpecs: MidiTrackSpec[] = [];

  if (liveSolo) {
    const tNow = liveSoloTime();
    closeSoloPending(tNow);
    const notes = state.live.soloNotes.slice().sort((a, b) => a.start - b.start || a.midi - b.midi);
    if (!notes.length) {
      setStatus('还没有可导出的演奏：先弹几个音', 'info', 2200);
      return null;
    }
    let last = 0;
    for (const n of notes) last = Math.max(last, n.end);
    model = buildLiveModel(notes, state.live.bpm, Math.max(2, last + 1.2), '现场演奏');
    tracks = collectSceneTracks(model, 0, notes);
    audioSpecs = [{ name: '键盘演奏', program: 0, notes }];
  } else {
    model = state.model;
    if (!model) return null;
    closeOverlayPending(getPlayTime());
    tracks = collectSceneTracks(model, 0, null);
    if (!tracks.length) {
      setStatus('没有参与的音轨，无法导出：请先勾选至少一条音轨', 'error', 2600);
      return null;
    }
    const m = model;
    const aud = audibleTrackIndexes(m);
    audioSpecs = aud.map((i) => trackSpec(m.tracks[i]));
    if (state.live.overlayNotes.length) {
      audioSpecs.push({ name: '键盘跟弹', program: 0, notes: state.live.overlayNotes.slice().sort((a, b) => a.start - b.start) });
    }
  }

  const override = state.exportOverride;
  const [selW, selH] = resSelect.value.split('x').map(Number);
  const w = override?.w ?? selW;
  const h = override?.h ?? selH;
  const fps = override?.fps ?? Number(fpsSelect.value);
  const duration = state.exportLimitSec != null ? Math.min(model.duration, state.exportLimitSec) : model.duration;

  state.exporting = true;
  exportBtn.disabled = true;
  exportBtn.textContent = '导出中…';
  exportBar.style.width = '0%';
  exportInfo.textContent = '正在准备声轨…';
  const t0 = performance.now();

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  let exRenderer: Renderer | null = null;

  try {
    const exportAudio = await renderExportAudio(model, audioSpecs);
    exportInfo.textContent = exportAudio ? '正在逐帧渲染并编码…' : '正在逐帧渲染并编码（无声）…';
    exRenderer = new Renderer(canvas);
    const layout = makeLayout(w, h);
    const pitchRange = sceneUnionRange(tracks);
    const camCfg = { mode: state.cameraMode, pageBeats: model.beatsPerBar * 2, pitchZoom: state.pitchZoom };
    const scene: SceneState = {
      model,
      tracks,
      theme: THEMES[state.themeId],
      currentTime: 0,
      widthScale: state.widthScale,
      showBand: state.showBand,
      showGrid: state.showGrid,
      layoutMode: state.layoutMode,
      pitchZoom: state.pitchZoom,
    };
    const r = exRenderer;

    const blob = await exportMp4({
      canvas,
      width: w,
      height: h,
      fps,
      duration,
      audio: exportAudio,
      renderFrame: (t: number) => {
        const tt = Math.min(t, model!.duration);
        scene.currentTime = tt;
        const view = makeCamView(model!, pitchRange, tt, layout, camCfg);
        r.render(view, scene);
      },
      onProgress: (p) => {
        exportBar.style.width = (p * 100).toFixed(1) + '%';
      },
    });

    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    const audioTag = exportAudio ? '声轨：内置音色' : '无声';
    exportInfo.textContent = `完成 · ${(blob.size / 1048576).toFixed(1)} MB · ${w}×${h} @ ${fps}fps · ${audioTag} · 用时 ${secs}s`;
    const base = model.fileName.replace(/\.[^.]+$/, '');
    downloadBlob(blob, `${base}_${w}x${h}_${fps}fps.mp4`);
    return blob;
  } catch (err) {
    console.error(err);
    exportInfo.textContent = '导出失败：' + errMsg(err);
    setStatus('导出失败：' + errMsg(err), 'error');
    return null;
  } finally {
    exRenderer?.dispose();
    state.exporting = false;
    exportBtn.disabled = false;
    exportBtn.textContent = '导出 MP4';
  }
}

/* ------------------------------------------------------------------ */
/* 界面绑定                                                            */
/* ------------------------------------------------------------------ */

function bindUI() {
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    await loadMidiBuffer(buf, f.name);
    fileInput.value = '';
  });

  tracksAllBtn.addEventListener('click', () => {
    const model = state.model;
    if (!model) return;
    model.tracks.forEach((tr, i) => {
      if (state.trackUi[i] && tr.notes.length) state.trackUi[i].visible = true;
    });
    onTrackUiChanged(false);
  });
  tracksOneBtn.addEventListener('click', () => {
    const model = state.model;
    if (!model) return;
    const def = pickDefaultTrackIndex(model);
    state.trackUi.forEach((ui, i) => {
      ui.visible = i === def;
      ui.solo = false;
      ui.mute = false;
    });
    onTrackUiChanged(false);
  });

  layoutSeg.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest('button[data-mode]') as HTMLButtonElement | null;
    if (!btn) return;
    state.layoutMode = btn.dataset.mode as LayoutMode;
    for (const b of layoutSeg.querySelectorAll('button')) b.classList.toggle('on', b === btn);
  });

  cameraSeg.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest('button[data-mode]') as HTMLButtonElement | null;
    if (!btn) return;
    state.cameraMode = btn.dataset.mode as CameraMode;
    for (const b of cameraSeg.querySelectorAll('button')) b.classList.toggle('on', b === btn);
    cameraNote.textContent = CAMERA_NOTES[state.cameraMode];
  });
  cameraNote.textContent = CAMERA_NOTES[state.cameraMode];

  // 主题按钮
  themeListEl.replaceChildren();
  for (const th of THEME_LIST) {
    const btn = document.createElement('button');
    btn.className = 'theme-btn' + (th.id === state.themeId ? ' on' : '');
    btn.dataset.theme = th.id;
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = `linear-gradient(135deg, rgb(${th.bgTop.join(',')}) 0%, rgb(${th.bgBottom.join(',')}) 55%, rgb(${th.trackColors[0].join(',')}) 100%)`;
    btn.append(sw, document.createTextNode(th.name));
    btn.addEventListener('click', () => {
      state.themeId = th.id;
      for (const b of themeListEl.querySelectorAll('.theme-btn')) b.classList.toggle('on', b === btn);
      document.documentElement.style.setProperty('--accent', th.uiAccent);
      renderTrackList();
      updateLegend();
    });
    themeListEl.append(btn);
  }

  soundSourceSel.addEventListener('change', () => void setSoundSource(soundSourceSel.value as SoundSource));
  midiEnableBtn.addEventListener('click', () => void enableMidi());
  midiInputSel.addEventListener('change', () => void selectMidiInput(midiInputSel.value));
  midiOutputSel.addEventListener('change', () => void selectMidiOutput(midiOutputSel.value));

  liveModeSeg.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest('button[data-mode]') as HTMLButtonElement | null;
    if (!btn) return;
    setLiveMode(btn.dataset.mode as LiveMode);
  });
  liveFinishBtn.addEventListener('click', () => finishLiveSolo());
  liveClearBtn.addEventListener('click', () => {
    state.live.soloNotes = [];
    state.live.soloPending.clear();
    state.live.overlayNotes = [];
    state.live.overlayPending.clear();
    state.live.keysHeld.clear();
    state.live.soloActive = false;
    updateLegend();
    setStatus('已清空录制的键盘音符', 'info', 1800);
  });

  pitchZoomInput.addEventListener('input', () => {
    state.pitchZoom = Number(pitchZoomInput.value) / 100;
    pitchZoomOut.textContent = `${pitchZoomInput.value}%`;
  });
  smoothOnInput.addEventListener('change', () => {
    state.smoothOn = smoothOnInput.checked;
    syncSmoothUI();
  });
  smoothMsInput.addEventListener('input', () => {
    state.smoothMs = Number(smoothMsInput.value);
    smoothMsOut.textContent = `${state.smoothMs}ms`;
  });
  compressInput.addEventListener('input', () => {
    state.compress = Number(compressInput.value) / 100;
    compressOut.textContent = `${compressInput.value}%`;
  });
  widthScaleInput.addEventListener('input', () => {
    state.widthScale = Number(widthScaleInput.value) / 100;
    widthOut.textContent = `${widthScaleInput.value}%`;
  });
  showBandInput.addEventListener('change', () => (state.showBand = showBandInput.checked));
  showGridInput.addEventListener('change', () => (state.showGrid = showGridInput.checked));

  playBtn.addEventListener('click', togglePlayback);
  seekInput.addEventListener('input', () => {
    const model = state.model;
    if (!model) return;
    seekTo((Number(seekInput.value) / 1000) * model.duration);
  });

  window.addEventListener('keydown', (ev) => {
    const target = ev.target as HTMLElement | null;
    const tag = target?.tagName;
    // 演奏模式下优先把字母键当琴键（即使焦点还停在刚点过的按钮上）
    if (state.live.mode !== 'off' && QWERTY[ev.code] != null) {
      const typing =
        (tag === 'INPUT' && (target as HTMLInputElement).type !== 'range' && (target as HTMLInputElement).type !== 'checkbox') ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT';
      if (!typing) {
        ev.preventDefault();
        if (!ev.repeat && !state.live.keysHeld.has(ev.code)) {
          const midi = QWERTY[ev.code] + (ev.shiftKey ? 12 : 0);
          state.live.keysHeld.set(ev.code, midi);
          liveNoteOn(midi, 0.84);
        }
        return;
      }
    }
    if (tag === 'INPUT' && (target as HTMLInputElement).type !== 'range' && (target as HTMLInputElement).type !== 'checkbox') return;
    if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
    if (ev.code === 'Space') {
      ev.preventDefault();
      togglePlayback();
    } else if (ev.code === 'ArrowLeft') {
      seekTo(state.currentTime - 1);
    } else if (ev.code === 'ArrowRight') {
      seekTo(state.currentTime + 1);
    }
  });
  window.addEventListener('keyup', (ev) => {
    const midi = state.live.keysHeld.get(ev.code);
    if (midi != null) {
      state.live.keysHeld.delete(ev.code);
      liveNoteOff(midi);
    }
  });

  exportBtn.addEventListener('click', () => void doExport());

  // 拖放 MIDI
  stageEl.addEventListener('dragover', (ev) => ev.preventDefault());
  stageEl.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    const f = ev.dataTransfer?.files?.[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    await loadMidiBuffer(buf, f.name);
  });
}

function syncSmoothUI() {
  smoothMsRow.classList.toggle('disabled', !state.smoothOn);
  smoothMsInput.disabled = !state.smoothOn;
}

/* ------------------------------------------------------------------ */
/* 自动化自测入口（无头浏览器用）                                        */
/* ------------------------------------------------------------------ */

let selfTestDone = false;
async function maybeRunSelfTest() {
  if (selfTestDone || params.get('selftest') !== 'export') return;
  selfTestDone = true;
  const w = Number(params.get('w') ?? 640);
  const h = Number(params.get('h') ?? 360);
  const fps = Number(params.get('fps') ?? 30);
  const limit = params.get('limit');
  state.exportOverride = { w, h, fps };
  state.exportLimitSec = limit ? Number(limit) : 2;
  const blob = await doExport();
  (window as unknown as Record<string, unknown>).__exportResult = blob
    ? { ok: true, size: blob.size, type: blob.type }
    : { ok: false };
  if (blob) (window as unknown as Record<string, unknown>).__exportBlob = blob;
}

async function loadDemo() {
  try {
    let buf: ArrayBuffer;
    if (inlineDemoB64) {
      buf = b64ToBuffer(inlineDemoB64);
    } else {
      const res = await fetch(assetUrl('demo/demo.mid'));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      buf = await res.arrayBuffer();
    }
    await loadMidiBuffer(buf, 'demo.mid');
  } catch (err) {
    setStatus('未找到示例曲（可点左上角「打开 MIDI」载入 .mid 文件）', 'info');
    console.warn(err);
  }
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

bindUI();
syncSmoothUI();
syncLiveModeUI();
updateSoundNote();

// URL 参数（方便截图 / 调试 / 自动化）
const qTheme = params.get('theme') as ThemeId | null;
if (qTheme && THEMES[qTheme]) {
  state.themeId = qTheme;
  for (const b of themeListEl.querySelectorAll<HTMLButtonElement>('.theme-btn')) {
    b.classList.toggle('on', b.dataset.theme === qTheme);
  }
  document.documentElement.style.setProperty('--accent', THEMES[qTheme].uiAccent);
}
const qCam = params.get('camera') as CameraMode | null;
if (qCam && (qCam === 'overview' || qCam === 'follow' || qCam === 'paged')) {
  state.cameraMode = qCam;
  for (const b of cameraSeg.querySelectorAll<HTMLButtonElement>('button')) {
    b.classList.toggle('on', b.dataset.mode === qCam);
  }
  cameraNote.textContent = CAMERA_NOTES[qCam];
}
const qLayout = params.get('layout') as LayoutMode | null;
if (qLayout === 'lanes' || qLayout === 'overlay') {
  state.layoutMode = qLayout;
  for (const b of layoutSeg.querySelectorAll<HTMLButtonElement>('button')) {
    b.classList.toggle('on', b.dataset.mode === qLayout);
  }
}
if (params.get('band') === '0') {
  state.showBand = false;
  showBandInput.checked = false;
}
if (params.get('grid') === '0') {
  state.showGrid = false;
  showGridInput.checked = false;
}
if (params.get('pitchZoom')) {
  const z = clamp(Number(params.get('pitchZoom')) || 1, 0.3, 3);
  state.pitchZoom = z;
  pitchZoomInput.value = String(Math.round(z * 100));
  pitchZoomOut.textContent = `${Math.round(z * 100)}%`;
}
if (params.get('smooth')) {
  const ms = Number(params.get('smooth'));
  if (Number.isFinite(ms) && ms > 0) {
    state.smoothOn = true;
    state.smoothMs = clamp(Math.round(ms), 20, 400);
    smoothOnInput.checked = true;
    smoothMsInput.value = String(state.smoothMs);
    smoothMsOut.textContent = `${state.smoothMs}ms`;
    syncSmoothUI();
  }
}

requestAnimationFrame(frame);
void loadDemo();

// 暴露给自动化 / 调试
(window as unknown as Record<string, unknown>).__mm = {
  state,
  loadMidiBuffer,
  adoptModel,
  setTrackUi,
  audibleTrackIndexes: () => audibleTrackIndexes(state.model),
  enableMidi,
  setSoundSource,
  setLiveMode,
  liveNoteOn,
  liveNoteOff,
  finishLiveSolo,
  seekTo,
  togglePlayback,
  doExport,
  getPlayTime,
  glError: () => renderer?.gl.getError() ?? -1,
  getView: () => {
    const model = activeModel();
    if (!model) return null;
    const liveSolo = isLiveSoloMode();
    const tracks = collectSceneTracks(model, liveSoloTime(), liveSolo ? liveSoloAllNotes(liveSoloTime()) : null);
    const rect = viewCanvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const layout = makeLayout(Math.round(rect.width * dpr), Math.round(rect.height * dpr));
    return makeCamView(model, sceneUnionRange(tracks), liveSolo ? liveSoloTime() : state.currentTime, layout, {
      mode: state.cameraMode,
      pageBeats: model.beatsPerBar * 2,
      pitchZoom: state.pitchZoom,
    });
  },
  getTrackLabels: () => {
    const model = activeModel();
    if (!model) return [];
    const liveSolo = isLiveSoloMode();
    return collectSceneTracks(model, liveSoloTime(), liveSolo ? liveSoloAllNotes(liveSoloTime()) : null).map((t) => t.label);
  },
};