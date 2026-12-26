import {
  BasicMIDI,
  SoundBankLoader,
  SpessaSynthProcessor,
  SpessaSynthSequencer,
} from 'spessasynth_core';

export interface SynthResult {
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
  sampleRate: number;
}

/**
 * 用 spessasynth_core 把整份 MIDI + SoundFont 离线渲染成浮点 PCM。
 * 预览播放与 MP4 导出共用这一份数据，音画对齐不依赖实时合成。
 */
export async function synthesizeMidi(
  midiBuffer: ArrayBuffer,
  sfBuffer: ArrayBuffer,
  sampleRate = 48000,
  tailSeconds = 2.0,
): Promise<SynthResult> {
  const midi = BasicMIDI.fromArrayBuffer(midiBuffer.slice(0));
  const soundBank = SoundBankLoader.fromArrayBuffer(sfBuffer);

  const synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false });
  synth.soundBankManager.addSoundBank(soundBank, 'main');
  await synth.ready;
  synth.setSystemParameter('autoAllocateVoices', true);

  const seq = new SpessaSynthSequencer(synth);
  seq.loadNewSongList([midi]);
  seq.play();

  const duration = Math.max(midi.duration, 0.2) + tailSeconds;
  const sampleCount = Math.ceil(sampleRate * duration);
  const left = new Float32Array(sampleCount);
  const right = new Float32Array(sampleCount);

  // 不能超过 maxBufferSize（默认 128）：每 128 样本推进一次音序器再渲染
  const CHUNK = 128;
  let filled = 0;
  while (filled < sampleCount) {
    seq.processTick();
    const n = Math.min(CHUNK, sampleCount - filled);
    synth.process(left, right, filled, n);
    filled += n;
  }
  return { left, right, sampleRate };
}

/** 把 PCM 包装成 Web Audio 的 AudioBuffer（预览播放与 Mediabunny 导出都用它） */
export function pcmToAudioBuffer(res: SynthResult): AudioBuffer {
  const buffer = new AudioBuffer({
    length: res.left.length,
    numberOfChannels: 2,
    sampleRate: res.sampleRate,
  });
  buffer.copyToChannel(res.left, 0);
  buffer.copyToChannel(res.right, 1);
  return buffer;
}