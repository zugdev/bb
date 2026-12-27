import { vi } from "vitest";

export interface PlayedSound {
  sound: string;
  when: number;
  offset: number;
  until: number;
}

class TestParam {
  constructor(public value: number) {}
  setValueAtTime(): void {}
  linearRampToValueAtTime(): void {}
  cancelScheduledValues(): void {}
  setTargetAtTime(value: number): void {
    this.value = value;
  }
}

class TestNode {
  connect<Target>(target: Target): Target {
    return target;
  }
  disconnect(): void {}
}

class TestGain extends TestNode {
  readonly gain: TestParam;
  constructor(_context: unknown, { gain }: { gain: number }) {
    super();
    this.gain = new TestParam(gain);
  }
}

export function playIntoTestAudio(): PlayedSound[] {
  const played: PlayedSound[] = [];

  class TestSource extends TestNode {
    readonly #sound: string;
    #own: PlayedSound | null = null;
    constructor(_context: unknown, { buffer }: { buffer: { sound: string } }) {
      super();
      this.#sound = buffer.sound;
    }
    addEventListener(): void {}
    start(when: number, offset: number): void {
      this.#own = { sound: this.#sound, when, offset, until: Infinity };
      played.push(this.#own);
    }
    stop(until: number): void {
      if (this.#own !== null) this.#own.until = until;
    }
  }

  class TestContext extends EventTarget {
    readonly destination = new TestNode();
    readonly outputLatency = 0;
    readonly state = "running";
    readonly #opened = performance.now();
    get currentTime(): number {
      return (performance.now() - this.#opened) / 1000;
    }
    async resume(): Promise<void> {}
    async close(): Promise<void> {}
    async decodeAudioData(bytes: ArrayBuffer): Promise<{ sound: string }> {
      if (bytes.byteLength === 0) throw new Error("Unable to decode");
      return { sound: new TextDecoder().decode(bytes) };
    }
  }

  vi.stubGlobal("AudioContext", TestContext);
  vi.stubGlobal("AudioBufferSourceNode", TestSource);
  vi.stubGlobal("DynamicsCompressorNode", TestNode);
  vi.stubGlobal("GainNode", TestGain);
  return played;
}
