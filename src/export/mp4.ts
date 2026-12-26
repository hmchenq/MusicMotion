import {
  AudioBufferSource as MbAudioBufferSource,
  BufferTarget,
  CanvasSource,
  canEncodeAudio,
  Mp4OutputFormat,
  Output,
  Quality,
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';

export interface ExportMp4Options {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  fps: number;
  /** 视频时长（秒） */
  duration: number;
  /** 与画面共用同一时间起点的声轨；null 则导出无声视频 */
  audio: AudioBuffer | null;
  /** 把第 k 帧画到 canvas 上（t = k / fps） */
  renderFrame: (t: number) => void;
  onProgress?: (ratio: number) => void;
  signal?: AbortSignal;
}

/**
 * 逐帧离线渲染并封装为 MP4：
 *   renderFrame(t) → CanvasSource(WebCodecs H.264) → Mediabunny 封装
 * 音频用同一份 AudioBuffer 做 AAC（原生不支持时用 @mediabunny/aac-encoder 的 WASM 实现）。
 */
export async function exportMp4(opts: ExportMp4Options): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('当前浏览器不支持 WebCodecs 视频编码，请使用最新版 Chrome / Edge。');
  }
  const { canvas, width, height, fps, duration, audio, renderFrame, onProgress, signal } = opts;

  const output = new Output({
    format: new Mp4OutputFormat(),
    target: new BufferTarget(),
  });

  const bitrate = Math.round(
    Math.min(80e6, Math.max(4e6, width * height * fps * 0.12)),
  );
  const videoSource = new CanvasSource(canvas, {
    codec: 'avc',
    quality: new Quality({ bitrate }),
    keyFrameInterval: 2,
    hardwareAcceleration: 'no-preference',
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  let audioSource: MbAudioBufferSource | null = null;
  if (audio) {
    try {
      const native = await canEncodeAudio('aac');
      if (!native) registerAacEncoder();
    } catch {
      registerAacEncoder();
    }
    audioSource = new MbAudioBufferSource({
      codec: 'aac',
      quality: new Quality({ bitrate: 192e3 }),
    });
    output.addAudioTrack(audioSource);
  }

  await output.start();

  if (audioSource && audio) {
    // 声轨截到与视频等长，避免容器时长被合成尾音拉长
    await audioSource.add(trimAudio(audio, duration));
    audioSource.close();
  }

  const totalFrames = Math.max(1, Math.round(duration * fps));
  const frameDur = 1 / fps;
  const keyInterval = Math.max(1, Math.round(fps * 2));

  try {
    for (let k = 0; k < totalFrames; k++) {
      if (signal?.aborted) throw new DOMException('导出已取消', 'AbortError');
      const t = k / fps;
      renderFrame(t);
      await videoSource.add(t, frameDur, { keyFrame: k % keyInterval === 0 });
      if (onProgress) onProgress((k + 1) / totalFrames);
    }
    videoSource.close();
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => {});
    throw err;
  }

  const buffer = output.target.buffer;
  if (!buffer) throw new Error('封装失败：输出为空');
  return new Blob([buffer], { type: 'video/mp4' });
}

/** 把音频截到 duration 秒（不复制整段，只拷前 len 个采样） */
function trimAudio(audio: AudioBuffer, duration: number): AudioBuffer {
  const len = Math.min(audio.length, Math.max(1, Math.round(duration * audio.sampleRate)));
  if (len >= audio.length) return audio;
  const out = new AudioBuffer({
    length: len,
    numberOfChannels: audio.numberOfChannels,
    sampleRate: audio.sampleRate,
  });
  for (let c = 0; c < audio.numberOfChannels; c++) {
    out.copyToChannel(audio.getChannelData(c).subarray(0, len), c);
  }
  return out;
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}