import type { LayoutMode, NoteEvent, ScoreModel } from '../core/types';
import { beatToSeconds } from '../core/time';
import type { PitchCurve } from '../model/pitchCentroid';
import type { DynamicsFn } from '../model/dynamics';
import type { CamView, PitchAxis } from './camera';
import { makePitchAxis } from './camera';
import type { Theme } from './themes';
import { rgb01, type RGB } from './themes';

/** 一条要画出来的轨道（已解析好颜色、曲线与力度映射） */
export interface SceneTrack {
  key: string;
  label: string;
  curve: PitchCurve;
  /** 音符（用于起音节点） */
  notes: NoteEvent[];
  dynamics: DynamicsFn;
  /** 轨道颜色（sRGB 0..255）；彩虹主题且 pitchClassColors=true 时按音级上色 */
  color: RGB;
  pitchClassColors: boolean;
}

export interface SceneState {
  model: ScoreModel;
  tracks: SceneTrack[];
  theme: Theme;
  /** 当前播放/渲染时刻（秒） */
  currentTime: number;
  /** 线宽倍率 */
  widthScale: number;
  showBand: boolean;
  showGrid: boolean;
  /** lanes = 上下泳道；overlay = 同一音高坐标叠加（只有 1 条轨时两者等价） */
  layoutMode: LayoutMode;
  /** 音高纵向幅度倍率 */
  pitchZoom: number;
}

/* ------------------------------------------------------------------ */
/* 着色器                                                              */
/* ------------------------------------------------------------------ */

const FULLSCREEN_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const BG_FS = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec3 uBgTop;
uniform vec3 uBgBottom;
uniform vec3 uGridColor;
uniform float uGridMinor;
uniform float uGridMajor;
uniform float uShowGrid;
uniform float uBeatZeroX;
uniform float uBeatsPerPx;
uniform float uPxPerBeat;
uniform float uBeatMax;
uniform float uBeatsPerBar;
uniform float uScale;
uniform float uLaneCount;
uniform float uPlotTop;
uniform float uLaneH;
uniform float uLaneGap;
out vec4 o;
void main() {
  vec2 frag = gl_FragCoord.xy;
  float gy = 1.0 - frag.y / uRes.y;
  vec3 col = mix(uBgTop, uBgBottom, smoothstep(0.0, 1.0, gy));

  bool inPlot = true;
  if (uLaneCount > 1.5) {
    float plotY = (uRes.y - uPlotTop) - frag.y; // 从绘图区顶边向下的像素距离
    float stride = uLaneH + uLaneGap;
    float total = uLaneCount * uLaneH + (uLaneCount - 1.0) * uLaneGap;
    inPlot = plotY >= 0.0 && plotY <= total;
    if (inPlot) {
      float laneIdx = floor(min(plotY / stride, uLaneCount - 0.001));
      float within = plotY - laneIdx * stride;
      if (within > uLaneH) {
        inPlot = false; // 泳道之间的空隙：留白 + 不画网格，形成清晰分隔
      } else if (mod(laneIdx, 2.0) > 0.5) {
        col = mix(col, uGridColor, 0.035); // 交替泳道淡淡底色
      }
    }
  }

  if (uShowGrid > 0.5 && inPlot) {
    float beatPos = uBeatZeroX + frag.x * uBeatsPerPx;
    float nearest = floor(beatPos + 0.5);
    float d = abs(beatPos - nearest) * uPxPerBeat;
    float m = nearest - uBeatsPerBar * floor(nearest / uBeatsPerBar);
    float down = 1.0 - step(0.25, min(m, uBeatsPerBar - m));
    float inRange = step(-0.5, nearest) * step(nearest, uBeatMax + 0.5);
    float wm = 0.5 * uScale;
    float wa = 0.95 * uScale;
    float lMinor = 1.0 - smoothstep(wm - 0.6, wm + 0.6, d);
    float lMajor = 1.0 - smoothstep(wa - 0.6, wa + 0.6, d);
    float a = lMinor * uGridMinor * (1.0 - down) + lMajor * uGridMajor * down;
    col = mix(col, uGridColor, clamp(a, 0.0, 1.0) * inRange);
  }
  o = vec4(col, 1.0);
}`;

const BAND_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in float aAcross;
layout(location = 2) in float aAlpha;
layout(location = 3) in vec3 aColor;
uniform vec2 uRes;
out float vAcross;
out float vAlpha;
out vec3 vColor;
out float vX;
void main() {
  vec2 c = vec2(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0);
  gl_Position = vec4(c, 0.0, 1.0);
  vAcross = aAcross;
  vAlpha = aAlpha;
  vColor = aColor;
  vX = aPos.x;
}`;

const BAND_FS = `#version 300 es
precision highp float;
in float vAcross;
in float vAlpha;
in vec3 vColor;
in float vX;
uniform float uPlayX;
uniform float uFutureDim;
uniform float uScale;
out vec4 o;
void main() {
  float edge = 1.0 - abs(vAcross);
  float a = smoothstep(0.0, 0.6, edge) * vAlpha;
  float fut = smoothstep(uPlayX - 2.0 * uScale, uPlayX + 160.0 * uScale, vX);
  a *= mix(1.0, uFutureDim, fut);
  o = vec4(vColor, a);
}`;

const RIBBON_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in float aAcross;
layout(location = 2) in float aHalfW;
layout(location = 3) in float aAlpha;
layout(location = 4) in float aIntensity;
layout(location = 5) in vec3 aColor;
uniform vec2 uRes;
out float vAcross;
out float vHalfW;
out float vAlpha;
out float vIntensity;
out vec3 vColor;
out float vX;
void main() {
  vec2 c = vec2(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0);
  gl_Position = vec4(c, 0.0, 1.0);
  vAcross = aAcross;
  vHalfW = aHalfW;
  vAlpha = aAlpha;
  vIntensity = aIntensity;
  vColor = aColor;
  vX = aPos.x;
}`;

const RIBBON_FS = `#version 300 es
precision highp float;
in float vAcross;
in float vHalfW;
in float vAlpha;
in float vIntensity;
in vec3 vColor;
in float vX;
uniform float uPlayX;
uniform float uFutureDim;
uniform float uScale;
out vec4 o;
void main() {
  float dPx = (1.0 - abs(vAcross)) * vHalfW;
  float cov = clamp(dPx + 0.5, 0.0, 1.0);
  float core = smoothstep(0.35, 1.0, 1.0 - abs(vAcross));
  vec3 col = mix(vColor, vec3(1.0), core * 0.42);
  col *= 0.82 + 0.42 * vIntensity;
  float fut = smoothstep(uPlayX - 2.0 * uScale, uPlayX + 160.0 * uScale, vX);
  float a = vAlpha * cov * mix(1.0, uFutureDim, fut);
  o = vec4(min(col, vec3(1.0)), a);
}`;

const POINT_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCenter;
layout(location = 1) in vec2 aCorner;
layout(location = 2) in float aRadius;
layout(location = 3) in float aAlpha;
layout(location = 4) in vec3 aColor;
uniform vec2 uRes;
out vec2 vCorner;
out float vAlpha;
out vec3 vColor;
void main() {
  vec2 p = aCenter + aCorner * aRadius;
  vec2 c = vec2(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0);
  gl_Position = vec4(c, 0.0, 1.0);
  vCorner = aCorner;
  vAlpha = aAlpha;
  vColor = aColor;
}`;

const POINT_FS = `#version 300 es
precision highp float;
in vec2 vCorner;
in float vAlpha;
in vec3 vColor;
out vec4 o;
void main() {
  float d = length(vCorner);
  if (d > 1.0) discard;
  float a = pow(1.0 - d, 2.2) * vAlpha;
  vec3 col = mix(vColor, vec3(1.0), pow(1.0 - d, 4.0) * 0.5);
  o = vec4(col, a);
}`;

const LABEL_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
uniform vec2 uRes;
out vec2 vUv;
void main() {
  vec2 c = vec2(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0);
  gl_Position = vec4(c, 0.0, 1.0);
  vUv = aUv;
}`;

const LABEL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 o;
void main() {
  vec4 c = texture(uTex, vUv);
  if (c.a < 0.02) discard;
  o = c;
}`;

const BLOOM_COPY_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uThreshold;
out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  float k = smoothstep(uThreshold, uThreshold + 0.35, l);
  o = vec4(c * k, 1.0);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uStep;
out vec4 o;
void main() {
  vec3 sum = texture(uTex, vUv).rgb * 0.227027;
  sum += (texture(uTex, vUv + uStep * 1.384615).rgb + texture(uTex, vUv - uStep * 1.384615).rgb) * 0.316216;
  sum += (texture(uTex, vUv + uStep * 3.230769).rgb + texture(uTex, vUv - uStep * 3.230769).rgb) * 0.070270;
  o = vec4(sum, 1.0);
}`;

const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uRes;
uniform float uBloomStrength;
uniform float uHasBloom;
uniform float uVignette;
uniform float uGrain;
uniform float uSeed;
uniform float uScale;
uniform float uPlayX;
uniform float uPulse;
uniform vec3 uPlayColor;
out vec4 o;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  vec3 col = texture(uScene, vUv).rgb;
  if (uHasBloom > 0.5) {
    col += texture(uBloom, vUv).rgb * uBloomStrength;
  }
  // 暗角
  vec2 q = (vUv - 0.5) * vec2(1.0, 0.9);
  col *= 1.0 - uVignette * smoothstep(0.3, 0.8, length(q) * 1.15);
  // 播放头：细线 + 光晕 + 拍点脉冲
  float dx = abs(gl_FragCoord.x - uPlayX);
  float line = 1.0 - smoothstep(0.75 * uScale, 1.65 * uScale, dx);
  float halo = exp(-dx / (22.0 * uScale)) * (0.14 + 0.4 * uPulse) + exp(-dx / (3.5 * uScale)) * 0.24;
  float ph = clamp(line * 0.93 + halo * 0.62, 0.0, 0.94);
  col = mix(col, uPlayColor, ph);
  // 颗粒 / 抖动，兼作深色渐变的抗色带
  float n = hash(gl_FragCoord.xy + vec2(uSeed * 17.0, uSeed * 31.0)) - 0.5;
  col += n * uGrain;
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

/* ------------------------------------------------------------------ */
/* WebGL 辅助                                                          */
/* ------------------------------------------------------------------ */

interface Prog {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

interface Run {
  first: number;
  count: number;
}

const RIBBON_STRIDE = 9; // x,y,across,halfW,alpha,intensity,r,g,b
const BAND_STRIDE = 7; // x,y,across,alpha,r,g,b
const LABEL_STRIDE = 4; // x,y,u,v

function createTarget(gl: WebGL2RenderingContext, w: number, h: number): Target {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h };
}

function deleteTarget(gl: WebGL2RenderingContext, t: Target | null) {
  if (!t) return;
  gl.deleteFramebuffer(t.fbo);
  gl.deleteTexture(t.tex);
}

interface LabelRow {
  text: string;
  color: RGB;
  /** 屏幕像素坐标（标签框左上角） */
  x: number;
  y: number;
}

/* ------------------------------------------------------------------ */
/* 渲染器                                                              */
/* ------------------------------------------------------------------ */

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;

  private progs: Record<string, Prog> = {};
  private emptyVao: WebGLVertexArrayObject;

  private sceneTarget: Target | null = null;
  private bloomA: Target | null = null;
  private bloomB: Target | null = null;

  private ribbonVao: WebGLVertexArrayObject;
  private ribbonBuf: WebGLBuffer;
  private bandVao: WebGLVertexArrayObject;
  private bandBuf: WebGLBuffer;
  private pointVao: WebGLVertexArrayObject;
  private pointBuf: WebGLBuffer;
  private labelVao: WebGLVertexArrayObject;
  private labelBuf: WebGLBuffer;

  // 文字图集（轨道名等画布内标签）
  private labelTex: WebGLTexture | null = null;
  private labelSig = '';
  private labelW = 0;
  private labelH = 0;
  private labelRects: { x: number; y: number; w: number; h: number }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('当前环境不支持 WebGL2');
    this.gl = gl;

    this.progs.bg = this.compile(FULLSCREEN_VS, BG_FS, [
      'uRes', 'uBgTop', 'uBgBottom', 'uGridColor', 'uGridMinor', 'uGridMajor',
      'uShowGrid', 'uBeatZeroX', 'uBeatsPerPx', 'uPxPerBeat', 'uBeatMax', 'uBeatsPerBar', 'uScale',
      'uLaneCount', 'uPlotTop', 'uLaneH', 'uLaneGap',
    ]);
    this.progs.band = this.compile(BAND_VS, BAND_FS, ['uRes', 'uPlayX', 'uFutureDim', 'uScale']);
    this.progs.ribbon = this.compile(RIBBON_VS, RIBBON_FS, ['uRes', 'uPlayX', 'uFutureDim', 'uScale']);
    this.progs.point = this.compile(POINT_VS, POINT_FS, ['uRes']);
    this.progs.label = this.compile(LABEL_VS, LABEL_FS, ['uRes', 'uTex']);
    this.progs.bloomCopy = this.compile(FULLSCREEN_VS, BLOOM_COPY_FS, ['uTex', 'uThreshold']);
    this.progs.blur = this.compile(FULLSCREEN_VS, BLUR_FS, ['uTex', 'uStep']);
    this.progs.composite = this.compile(FULLSCREEN_VS, COMPOSITE_FS, [
      'uScene', 'uBloom', 'uRes', 'uBloomStrength', 'uHasBloom', 'uVignette', 'uGrain',
      'uSeed', 'uScale', 'uPlayX', 'uPulse', 'uPlayColor',
    ]);

    this.emptyVao = gl.createVertexArray()!;

    // ribbon
    this.ribbonVao = gl.createVertexArray()!;
    this.ribbonBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.ribbonVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuf);
    {
      const stride = RIBBON_STRIDE * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 16);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 20);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 3, gl.FLOAT, false, stride, 24);
    }
    // band
    this.bandVao = gl.createVertexArray()!;
    this.bandBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.bandVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bandBuf);
    {
      const stride = BAND_STRIDE * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 3, gl.FLOAT, false, stride, 16);
    }
    // point
    this.pointVao = gl.createVertexArray()!;
    this.pointBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.pointVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf);
    {
      const stride = RIBBON_STRIDE * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 16);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 20);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 3, gl.FLOAT, false, stride, 24);
    }
    // label quad
    this.labelVao = gl.createVertexArray()!;
    this.labelBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.labelVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.labelBuf);
    {
      const stride = LABEL_STRIDE * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  private compile(vsSrc: string, fsSrc: string, uniforms: string[]): Prog {
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error(`着色器编译失败: ${log}`);
      }
      return sh;
    };
    const vs = mk(gl.VERTEX_SHADER, vsSrc);
    const fs = mk(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`着色器链接失败: ${gl.getProgramInfoLog(prog)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
    return { prog, u };
  }

  private u1(p: Prog, name: string, v: number) {
    const loc = p.u[name];
    if (loc) this.gl.uniform1f(loc, v);
  }
  private u1i(p: Prog, name: string, v: number) {
    const loc = p.u[name];
    if (loc) this.gl.uniform1i(loc, v);
  }
  private u2(p: Prog, name: string, a: number, b: number) {
    const loc = p.u[name];
    if (loc) this.gl.uniform2f(loc, a, b);
  }
  private u3(p: Prog, name: string, v: ArrayLike<number>) {
    const loc = p.u[name];
    if (loc) this.gl.uniform3f(loc, v[0], v[1], v[2]);
  }

  private ensureTargets(w: number, h: number) {
    const gl = this.gl;
    if (!this.sceneTarget || this.sceneTarget.w !== w || this.sceneTarget.h !== h) {
      deleteTarget(gl, this.sceneTarget);
      this.sceneTarget = createTarget(gl, w, h);
      const bw = Math.max(2, Math.floor(w / 4));
      const bh = Math.max(2, Math.floor(h / 4));
      deleteTarget(gl, this.bloomA);
      deleteTarget(gl, this.bloomB);
      this.bloomA = createTarget(gl, bw, bh);
      this.bloomB = createTarget(gl, bw, bh);
    }
  }

  private drawFullscreen() {
    const gl = this.gl;
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** 计算每条轨道的纵向音高轴：叠加 = 共用坐标系；泳道 = 各自一条 */
  private makeAxes(view: CamView, scene: SceneState): PitchAxis[] {
    const s = view.scale;
    const n = scene.tracks.length;
    const overlay = scene.layoutMode === 'overlay' || n <= 1;
    if (overlay) {
      let mn = Infinity;
      let mx = -Infinity;
      for (const t of scene.tracks) {
        mn = Math.min(mn, t.curve.pitchMin);
        mx = Math.max(mx, t.curve.pitchMax);
      }
      if (!Number.isFinite(mn)) {
        mn = 60;
        mx = 64;
      }
      const axis = makePitchAxis(view.plotTop, view.plotBottom, s, { min: mn, max: mx }, scene.pitchZoom);
      return scene.tracks.map(() => axis);
    }
    const plotH = view.plotBottom - view.plotTop;
    const gap = Math.min(14 * s, plotH * 0.02 + 4 * s) * (n > 1 ? 1 : 0);
    const laneH = Math.max(10, (plotH - gap * (n - 1)) / n);
    return scene.tracks.map((t, i) => {
      const top = view.plotTop + i * (laneH + gap);
      return makePitchAxis(top, top + laneH, s, { min: t.curve.pitchMin, max: t.curve.pitchMax }, scene.pitchZoom);
    });
  }

  /** 泳道几何参数（供背景着色器画分隔/底色） */
  private laneMetrics(view: CamView, scene: SceneState) {
    const n = scene.tracks.length;
    if (scene.layoutMode === 'overlay' || n <= 1) {
      return { count: 1, laneH: view.plotBottom - view.plotTop, gap: 0 };
    }
    const plotH = view.plotBottom - view.plotTop;
    const gap = Math.min(14 * view.scale, plotH * 0.02 + 4 * view.scale);
    const laneH = Math.max(10, (plotH - gap * (n - 1)) / n);
    return { count: n, laneH, gap };
  }

  /** 生成画布内标签（文字图集）：轨道名 + 颜色圆点 */
  private buildLabelAtlas(rows: LabelRow[], scale: number): boolean {
    const gl = this.gl;
    const fontPx = Math.max(9, Math.round(15 * scale));
    const rowH = Math.round(fontPx * 1.75);
    const padX = Math.round(6 * scale);
    const dotR = Math.max(3, 4.5 * scale);
    const font = `600 ${fontPx}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
    const sig = `${fontPx}|${rows.map((r) => `${r.text}#${r.color.join(',')}`).join('||')}`;
    if (sig === this.labelSig && this.labelTex) return true;

    const measure = document.createElement('canvas').getContext('2d')!;
    measure.font = font;
    const widths = rows.map((r) => Math.ceil(measure.measureText(r.text).width) + dotR * 2 + 10 + padX * 2);
    this.labelW = Math.max(2, Math.max(1, ...widths));
    this.labelH = Math.max(2, rowH * Math.max(1, rows.length));

    const cv = document.createElement('canvas');
    cv.width = this.labelW;
    cv.height = this.labelH;
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.textBaseline = 'middle';
    ctx.font = font;
    this.labelRects = [];
    rows.forEach((r, i) => {
      const y0 = i * rowH;
      const cy = y0 + rowH / 2;
      ctx.fillStyle = `rgb(${r.color[0]},${r.color[1]},${r.color[2]})`;
      ctx.beginPath();
      ctx.arc(padX + dotR, cy, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(245,248,255,0.92)`;
      ctx.fillText(r.text, padX + dotR * 2 + 8, cy + 0.5);
      this.labelRects.push({ x: 0, y: y0, w: this.labelW, h: rowH });
    });

    if (!this.labelTex) this.labelTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.labelTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.labelSig = sig;
    return true;
  }

  render(view: CamView, scene: SceneState) {
    const gl = this.gl;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (W <= 0 || H <= 0) return;
    this.ensureTargets(W, H);
    const theme = scene.theme;
    const s = view.scale;

    // ---------------- 1. 背景 + 拍点网格 + 泳道分隔 ----------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneTarget!.fbo);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    const bg = this.progs.bg;
    const lm = this.laneMetrics(view, scene);
    gl.useProgram(bg.prog);
    this.u2(bg, 'uRes', W, H);
    this.u3(bg, 'uBgTop', rgb01(theme.bgTop));
    this.u3(bg, 'uBgBottom', rgb01(theme.bgBottom));
    this.u3(bg, 'uGridColor', rgb01(theme.gridColor));
    const minorAlpha = view.pxPerBeat >= 7 * s ? theme.gridAlpha : 0;
    const majorAlpha = view.pxPerBeat * view.beatsPerBar >= 5 * s ? theme.gridMajorAlpha : 0;
    this.u1(bg, 'uGridMinor', minorAlpha);
    this.u1(bg, 'uGridMajor', majorAlpha);
    this.u1(bg, 'uShowGrid', scene.showGrid && (minorAlpha > 0 || majorAlpha > 0) ? 1 : 0);
    this.u1(bg, 'uBeatZeroX', view.beatZeroX);
    this.u1(bg, 'uBeatsPerPx', view.beatsPerPx);
    this.u1(bg, 'uPxPerBeat', view.pxPerBeat);
    this.u1(bg, 'uBeatMax', view.totalBeats);
    this.u1(bg, 'uBeatsPerBar', view.beatsPerBar);
    this.u1(bg, 'uScale', s);
    this.u1(bg, 'uLaneCount', lm.count);
    this.u1(bg, 'uPlotTop', view.plotTop);
    this.u1(bg, 'uLaneH', lm.laneH);
    this.u1(bg, 'uLaneGap', lm.gap);
    this.drawFullscreen();

    // ---------------- 2. 生成几何 ----------------
    const geo = this.buildGeometry(view, scene);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // 2a. 和弦展开带
    if (scene.showBand && geo.bandData.length > 0) {
      const p = this.progs.band;
      gl.useProgram(p.prog);
      this.u2(p, 'uRes', W, H);
      this.u1(p, 'uPlayX', view.playheadX);
      this.u1(p, 'uFutureDim', theme.futureDim);
      this.u1(p, 'uScale', s);
      gl.bindVertexArray(this.bandVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bandBuf);
      gl.bufferData(gl.ARRAY_BUFFER, geo.bandData, gl.DYNAMIC_DRAW);
      for (const r of geo.bandRuns) gl.drawArrays(gl.TRIANGLE_STRIP, r.first, r.count);
    }

    // 2b. 音高线
    if (geo.ribbonData.length > 0) {
      const p = this.progs.ribbon;
      gl.useProgram(p.prog);
      this.u2(p, 'uRes', W, H);
      this.u1(p, 'uPlayX', view.playheadX);
      this.u1(p, 'uFutureDim', theme.futureDim);
      this.u1(p, 'uScale', s);
      gl.bindVertexArray(this.ribbonVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuf);
      gl.bufferData(gl.ARRAY_BUFFER, geo.ribbonData, gl.DYNAMIC_DRAW);
      for (const r of geo.ribbonRuns) gl.drawArrays(gl.TRIANGLE_STRIP, r.first, r.count);
    }

    // 2c. 起音节点
    if (geo.pointData.length > 0) {
      const p = this.progs.point;
      gl.useProgram(p.prog);
      this.u2(p, 'uRes', W, H);
      gl.bindVertexArray(this.pointVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf);
      gl.bufferData(gl.ARRAY_BUFFER, geo.pointData, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, geo.pointData.length / RIBBON_STRIDE);
    }

    gl.bindVertexArray(null);

    // ---------------- 3. 泛光 ----------------
    let bloomTex: WebGLTexture | null = null;
    const hasBloom = theme.bloom > 0.01 && !!this.bloomA && !!this.bloomB;
    if (hasBloom) {
      const A = this.bloomA!;
      const B = this.bloomB!;
      gl.disable(gl.BLEND);

      gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
      gl.viewport(0, 0, A.w, A.h);
      const cp = this.progs.bloomCopy;
      gl.useProgram(cp.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTarget!.tex);
      this.u1i(cp, 'uTex', 0);
      this.u1(cp, 'uThreshold', theme.bloomThreshold);
      this.drawFullscreen();

      gl.bindFramebuffer(gl.FRAMEBUFFER, B.fbo);
      const bl = this.progs.blur;
      gl.useProgram(bl.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, A.tex);
      this.u1i(bl, 'uTex', 0);
      this.u2(bl, 'uStep', 1 / A.w, 0);
      this.drawFullscreen();

      gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
      gl.bindTexture(gl.TEXTURE_2D, B.tex);
      this.u2(bl, 'uStep', 0, 1 / A.h);
      this.drawFullscreen();

      bloomTex = A.tex;
    }

    // ---------------- 4. 合成到画布 ----------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    const comp = this.progs.composite;
    gl.useProgram(comp.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTarget!.tex);
    this.u1i(comp, 'uScene', 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex ?? this.sceneTarget!.tex);
    this.u1i(comp, 'uBloom', 1);
    this.u2(comp, 'uRes', W, H);
    this.u1(comp, 'uBloomStrength', hasBloom ? theme.bloom : 0);
    this.u1(comp, 'uHasBloom', hasBloom ? 1 : 0);
    this.u1(comp, 'uVignette', theme.vignette);
    this.u1(comp, 'uGrain', theme.grain);
    this.u1(comp, 'uSeed', Math.floor(scene.currentTime * 60));
    this.u1(comp, 'uScale', s);
    this.u1(comp, 'uPlayX', view.playheadX);
    this.u1(comp, 'uPulse', view.playheadPulse);
    this.u3(comp, 'uPlayColor', rgb01(theme.playheadColor));
    this.drawFullscreen();
    gl.activeTexture(gl.TEXTURE0);

    // ---------------- 5. 画布内标签（轨道名） ----------------
    this.drawLabels(view, scene);
    gl.bindVertexArray(null);
  }

  private drawLabels(view: CamView, scene: SceneState) {
    const tracks = scene.tracks;
    if (!tracks.length) return;
    const gl = this.gl;
    const s = view.scale;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const rows: LabelRow[] = [];
    const n = tracks.length;
    const overlay = scene.layoutMode === 'overlay' || n <= 1;
    const rowH = Math.max(9, Math.round(15 * s)) * 1.75;

    if (overlay) {
      if (scene.layoutMode === 'overlay' && n > 1) {
        tracks.forEach((t, i) => {
          rows.push({
            text: t.label,
            color: t.color,
            x: view.marginL + 8 * s,
            y: view.plotTop + 2 * s + i * rowH,
          });
        });
      } else if (n === 1) {
        // 单轨沿用 HTML 图例，不在画布内重复
      }
    } else {
      const lm = this.laneMetrics(view, scene);
      tracks.forEach((t, i) => {
        const top = view.plotTop + i * (lm.laneH + lm.gap);
        // 每条泳道左上角标出轨道名（导出视频里也带着）
        rows.push({
          text: t.label,
          color: t.color,
          x: view.marginL + 8 * s,
          y: top + 4 * s,
        });
      });
    }
    if (!rows.length) return;
    if (!this.buildLabelAtlas(rows, s)) return;

    const fontPx = Math.max(9, Math.round(15 * s));
    const rH = Math.round(fontPx * 1.75);
    const verts: number[] = [];
    rows.forEach((r, i) => {
      const x0 = Math.round(r.x);
      const y0 = Math.round(r.y);
      const x1 = x0 + this.labelW;
      const y1 = y0 + rH;
      const v0 = (i * rH) / this.labelH;
      const v1 = ((i + 1) * rH) / this.labelH;
      // 两个三角形
      verts.push(
        x0, y0, 0, v0,
        x1, y0, 1, v0,
        x0, y1, 0, v1,
        x0, y1, 0, v1,
        x1, y0, 1, v0,
        x1, y1, 1, v1,
      );
    });

    const p = this.progs.label;
    gl.useProgram(p.prog);
    this.u2(p, 'uRes', W, H);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.labelTex);
    this.u1i(p, 'uTex', 0);
    gl.enable(gl.BLEND);
    // 图集是预乘 alpha
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.labelVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.labelBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, verts.length / LABEL_STRIDE);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  private buildGeometry(view: CamView, scene: SceneState) {
    const { model, theme } = scene;
    const s = view.scale;
    const W = view.width;
    const tempos = model.tempos;

    const ribbon: number[] = [];
    const ribbonRuns: Run[] = [];
    const band: number[] = [];
    const bandRuns: Run[] = [];
    const points: number[] = [];

    const pcColors = theme.pitchClassColors.map((c) => rgb01(c) as [number, number, number]);
    const axes = this.makeAxes(view, scene);

    const stepX = Math.max(1.25, 1.5 * s);
    const xStart = -10 * s;
    const xEnd = W + 10 * s;
    const t0 = view.visibleT0;
    const t1 = view.visibleT1;
    const colTmp: [number, number, number] = [0, 0, 0];

    interface RSample {
      x: number;
      y: number;
      hw: number;
      alpha: number;
      intensity: number;
      col: [number, number, number];
      bandTop: number;
      bandBot: number;
      bandAlpha: number;
    }

    scene.tracks.forEach((tr, ti) => {
      const axis = axes[ti];
      const { curve, dynamics } = tr;
      const usePc = theme.colorByPitchClass && tr.pitchClassColors;
      const baseCol = rgb01(tr.color as RGB) as [number, number, number];

      const colorAt = (pitch: number, out: [number, number, number]) => {
        if (usePc && Number.isFinite(pitch)) {
          const idx = ((Math.round(pitch) % 12) + 12) % 12;
          out[0] = pcColors[idx][0];
          out[1] = pcColors[idx][1];
          out[2] = pcColors[idx][2];
        } else {
          out[0] = baseCol[0];
          out[1] = baseCol[1];
          out[2] = baseCol[2];
        }
        return out;
      };

      let run: RSample[] = [];
      const emitRun = (samples: RSample[]) => {
        const n = samples.length;
        if (n < 2) return;
        const rFirst = ribbon.length / RIBBON_STRIDE;
        for (let i = 0; i < n; i++) {
          const cur = samples[i];
          const prev = samples[i > 0 ? i - 1 : i];
          const next = samples[i < n - 1 ? i + 1 : i];
          const dx = next.x - prev.x;
          const dy = next.y - prev.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len;
          const ny = dx / len;
          const hw = cur.hw;
          ribbon.push(
            cur.x - nx * hw, cur.y - ny * hw, -1, hw, cur.alpha, cur.intensity,
            cur.col[0], cur.col[1], cur.col[2],
          );
          ribbon.push(
            cur.x + nx * hw, cur.y + ny * hw, 1, hw, cur.alpha, cur.intensity,
            cur.col[0], cur.col[1], cur.col[2],
          );
        }
        ribbonRuns.push({ first: rFirst, count: n * 2 });

        const bFirst = band.length / BAND_STRIDE;
        for (let i = 0; i < n; i++) {
          const cur = samples[i];
          band.push(cur.x, cur.bandTop, -1, cur.bandAlpha, cur.col[0], cur.col[1], cur.col[2]);
          band.push(cur.x, cur.bandBot, 1, cur.bandAlpha, cur.col[0], cur.col[1], cur.col[2]);
        }
        bandRuns.push({ first: bFirst, count: n * 2 });
      };

      for (let x = xStart; x <= xEnd + 1e-6; x += stepX) {
        const beat = view.beatAtX(x);
        const t = beatToSeconds(tempos, beat);
        const c = curve.at(t);
        if (!(c.gate > 0.012) || !Number.isFinite(c.pitch)) {
          if (run.length) {
            emitRun(run);
            run = [];
          }
          continue;
        }
        const dyn = dynamics(c.velocity);
        const hw = 0.5 * dyn.width * s * scene.widthScale * theme.lineScale * Math.pow(c.gate, 0.65);
        const y = axis.yAtPitch(c.pitch);
        colorAt(c.pitch, colTmp);
        const alpha = 0.34 + 0.66 * dyn.intensity;

        let bandAlpha = 0;
        let bandTop = y;
        let bandBot = y;
        if (scene.showBand && c.spread > 0.04) {
          const k = Math.min(1, Math.max(0, (c.spread - 0.04) / 1.05));
          bandAlpha = c.gate * theme.bandAlpha * (k * k * (3 - 2 * k)) * (0.55 + 0.45 * dyn.intensity);
          const hh = c.spread * 1.15 + 0.5;
          bandTop = axis.yAtPitch(c.pitch + hh);
          bandBot = axis.yAtPitch(c.pitch - hh);
        }

        run.push({
          x,
          y,
          hw,
          alpha,
          intensity: dyn.intensity,
          col: [colTmp[0], colTmp[1], colTmp[2]],
          bandTop,
          bandBot,
          bandAlpha,
        });
      }
      if (run.length) emitRun(run);

      // ---------------- 起音节点 ----------------
      const corners: [number, number][] = [
        [-1, -1], [1, -1], [-1, 1],
        [-1, 1], [1, -1], [1, 1],
      ];
      const now = scene.currentTime;
      for (const nt of tr.notes) {
        if (nt.start < t0 - 0.05 || nt.start > t1 + 0.05) continue;
        const x = view.xAtTime(nt.start);
        if (x < -30 * s || x > W + 30 * s) continue;
        const y = axis.yAtPitch(nt.midi);
        const future = nt.start > now + 1e-3;
        const dt = Math.max(0, now - nt.start);
        const alpha = future ? 0.38 : 0.2 + 0.72 * Math.exp(-dt / 0.22);
        const velW = Math.pow(Math.max(0.02, nt.velocity), 0.6);
        const radius = (2.4 + 4.8 * velW) * s * theme.lineScale;
        colorAt(nt.midi, colTmp);
        const bright = 0.6 + 0.4 * velW;
        for (const [cx, cy] of corners) {
          points.push(
            x, y, cx, cy, radius, alpha,
            colTmp[0] * bright, colTmp[1] * bright, colTmp[2] * bright,
          );
        }
      }
    });

    return {
      ribbonData: new Float32Array(ribbon),
      ribbonRuns,
      bandData: new Float32Array(band),
      bandRuns,
      pointData: new Float32Array(points),
    };
  }

  dispose() {
    const gl = this.gl;
    deleteTarget(gl, this.sceneTarget);
    deleteTarget(gl, this.bloomA);
    deleteTarget(gl, this.bloomB);
    if (this.labelTex) gl.deleteTexture(this.labelTex);
    this.sceneTarget = null;
    this.bloomA = null;
    this.bloomB = null;
    this.labelTex = null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}