/**
 * MIDI 输入/输出端口的统一访问层：
 * - 网页版 / 单文件 HTML：Web MIDI API（navigator.requestMIDIAccess，Chrome/Edge）
 * - Tauri exe：Rust 端 midir（winmm），通过 Tauri command / event 通信（WebView2 里 Web MIDI 不一定可用）
 */

export interface MidiPortInfo {
  id: string;
  name: string;
  manufacturer?: string;
}

export interface MidiBackend {
  kind: 'web' | 'tauri';
  listInputs(): Promise<MidiPortInfo[]>;
  listOutputs(): Promise<MidiPortInfo[]>;
  openInput(id: string, onMessage: (bytes: Uint8Array) => void): Promise<void>;
  closeInput(): Promise<void>;
  openOutput(id: string): Promise<void>;
  send(bytes: number[]): Promise<void> | void;
  closeOutput(): Promise<void>;
}

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/* ------------------------------------------------------------------ */
/* Web MIDI                                                            */
/* ------------------------------------------------------------------ */

interface PortCollectionLike {
  get(id: string): any;
  forEach(cb: (port: any) => void): void;
  readonly size?: number;
}

interface WebMidiAccessLike {
  inputs: PortCollectionLike;
  outputs: PortCollectionLike;
  onstatechange: ((e: any) => void) | null;
}

class WebMidiBackend implements MidiBackend {
  kind = 'web' as const;
  private access: WebMidiAccessLike | null = null;
  private openIn: any = null;
  private out: any = null;
  private handler: ((bytes: Uint8Array) => void) | null = null;

  private async ensure(): Promise<WebMidiAccessLike> {
    if (this.access) return this.access;
    const nav = navigator as Navigator & { requestMIDIAccess?: (o?: { sysex?: boolean }) => Promise<WebMidiAccessLike> };
    if (typeof nav.requestMIDIAccess !== 'function') {
      throw new Error('当前浏览器不支持 Web MIDI（请用 Chrome / Edge 桌面版）');
    }
    const access = await nav.requestMIDIAccess({ sysex: false });
    this.access = access;
    return access;
  }

  async listInputs(): Promise<MidiPortInfo[]> {
    const a = await this.ensure();
    const out: MidiPortInfo[] = [];
    a.inputs.forEach((p) => out.push({ id: String(p.id), name: String(p.name || 'MIDI 输入'), manufacturer: p.manufacturer }));
    return out;
  }

  async listOutputs(): Promise<MidiPortInfo[]> {
    const a = await this.ensure();
    const out: MidiPortInfo[] = [];
    a.outputs.forEach((p) => out.push({ id: String(p.id), name: String(p.name || 'MIDI 输出'), manufacturer: p.manufacturer }));
    return out;
  }

  async openInput(id: string, onMessage: (bytes: Uint8Array) => void): Promise<void> {
    const a = await this.ensure();
    this.closeInput();
    const port = a.inputs.get(id);
    if (!port) throw new Error('找不到 MIDI 输入端口：' + id);
    this.handler = onMessage;
    port.onmidimessage = (ev: { data?: Uint8Array | number[] }) => {
      if (!ev.data || !this.handler) return;
      this.handler(ev.data instanceof Uint8Array ? ev.data : Uint8Array.from(ev.data));
    };
    this.openIn = port;
  }

  async closeInput(): Promise<void> {
    if (this.openIn) {
      try {
        this.openIn.onmidimessage = null;
      } catch {
        /* ignore */
      }
      this.openIn = null;
    }
    this.handler = null;
  }

  async openOutput(id: string): Promise<void> {
    const a = await this.ensure();
    this.closeOutput();
    const port = a.outputs.get(id);
    if (!port) throw new Error('找不到 MIDI 输出端口：' + id);
    this.out = port;
  }

  send(bytes: number[]): void {
    if (this.out) {
      try {
        this.out.send(bytes);
      } catch {
        /* 端口被拔掉时忽略 */
      }
    }
  }

  async closeOutput(): Promise<void> {
    this.out = null;
  }
}

/* ------------------------------------------------------------------ */
/* Tauri（Rust midir）                                                 */
/* ------------------------------------------------------------------ */

class TauriMidiBackend implements MidiBackend {
  kind = 'tauri' as const;
  private invokeFn: ((cmd: string, args?: Record<string, unknown>) => Promise<any>) | null = null;
  private listenFn: ((ev: string, cb: (e: { payload: any }) => void) => Promise<() => void>) | null = null;
  private unlisten: (() => void) | null = null;

  private async core() {
    if (!this.invokeFn) {
      const core = await import('@tauri-apps/api/core');
      this.invokeFn = core.invoke;
    }
    return this.invokeFn;
  }

  async listInputs(): Promise<MidiPortInfo[]> {
    const invoke = await this.core();
    const r = await invoke('midi_list');
    return (r?.inputs ?? []) as MidiPortInfo[];
  }

  async listOutputs(): Promise<MidiPortInfo[]> {
    const invoke = await this.core();
    const r = await invoke('midi_list');
    return (r?.outputs ?? []) as MidiPortInfo[];
  }

  async openInput(id: string, onMessage: (bytes: Uint8Array) => void): Promise<void> {
    await this.closeInput();
    const invoke = await this.core();
    if (!this.listenFn) {
      const ev = await import('@tauri-apps/api/event');
      this.listenFn = ev.listen;
    }
    this.unlisten = await this.listenFn('midi-message', (e) => {
      const p = e.payload;
      if (Array.isArray(p)) onMessage(Uint8Array.from(p as number[]));
    });
    await invoke('midi_open_input', { id });
  }

  async closeInput(): Promise<void> {
    if (this.unlisten) {
      try {
        this.unlisten();
      } catch {
        /* ignore */
      }
      this.unlisten = null;
    }
    try {
      const invoke = await this.core();
      await invoke('midi_close_input');
    } catch {
      /* ignore */
    }
  }

  async openOutput(id: string): Promise<void> {
    const invoke = await this.core();
    await invoke('midi_open_output', { id });
  }

  async send(bytes: number[]): Promise<void> {
    const invoke = await this.core();
    await invoke('midi_send', { bytes });
  }

  async closeOutput(): Promise<void> {
    try {
      const invoke = await this.core();
      await invoke('midi_close_output');
    } catch {
      /* ignore */
    }
  }
}

export function createMidiBackend(): MidiBackend | null {
  if (isTauriEnv()) return new TauriMidiBackend();
  const nav = navigator as Navigator & { requestMIDIAccess?: unknown };
  if (typeof nav.requestMIDIAccess === 'function') return new WebMidiBackend();
  return null;
}