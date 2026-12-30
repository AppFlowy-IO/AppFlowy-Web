type Processor = { process: (inputs: Float32Array[][]) => boolean };

describe('meeting PCM audio packets', () => {
  const originalGlobals = {
    AudioWorkletProcessor: Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletProcessor'),
    registerProcessor: Object.getOwnPropertyDescriptor(globalThis, 'registerProcessor'),
    sampleRate: Object.getOwnPropertyDescriptor(globalThis, 'sampleRate'),
  };

  afterEach(() => {
    for (const [key, descriptor] of Object.entries(originalGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  function setup(rate: number) {
    const packets: Int16Array[] = [];
    let processor: Processor | undefined;

    Object.assign(globalThis, {
      sampleRate: rate,
      AudioWorkletProcessor: class {
        port = {
          postMessage: (buffer: ArrayBuffer) => packets.push(new Int16Array(buffer)),
        };
      },
      registerProcessor: (_name: string, constructor: new () => Processor) => {
        processor = new constructor();
      },
    });
    jest.isolateModules(() => {
      require('../meeting-audio-worklet');
    });

    return { packets, processor };
  }

  it.each([
    { name: 'ordinary stereo', mic: [0.5, 0.25], tab: [], expected: 0.375 },
    { name: 'inverted stereo', mic: [0.5, -0.5], tab: [], expected: 0.5 },
    { name: 'nearly inverted mic with tab', mic: [-0.5, 0.49], tab: [0.25, 0.125], expected: -0.3125 },
    { name: 'tab during a microphone gap', mic: [], tab: [0.25], expected: 0.25 },
    { name: 'silent mic', mic: [0, 0], tab: [], expected: 0 },
    { name: 'clipped mix', mic: [0.75], tab: [0.5], expected: 1 },
  ])('converts $name to mono PCM without losing the microphone', ({ mic, tab, expected }) => {
    const { packets, processor } = setup(48_000);
    const channel = (value: number) => new Float32Array(4800).fill(value);

    processor?.process([mic.map(channel), tab.map(channel)]);
    expect(packets).toHaveLength(1);
    const pcm = Math.trunc(expected * (expected < 0 ? 32768 : 32767));

    expect(packets[0].every((sample) => sample === pcm)).toBe(true);
  });

  it.each([24_000, 44_100, 48_000])('sends consecutive 100 ms PCM16 packets at %i Hz', (rate) => {
    const { packets, processor } = setup(rate);

    // Audio rendering supplies 128-frame blocks; packet boundaries must retain
    // leftover samples across calls and keep the same duration after each send.
    const frames = Math.ceil((rate * 0.3) / 128);
    const captured = Float32Array.from({ length: frames * 128 }, (_, index) => ((index % 9) - 4) / 4);

    for (let index = 0; index < frames; index++) {
      expect(processor?.process([[captured.subarray(index * 128, (index + 1) * 128)]])).toBe(true);
    }

    expect(packets).toHaveLength(3);
    const expected = Int16Array.from(captured, (sample) => (sample < 0 ? sample * 32768 : sample * 32767));

    for (const [index, packet] of packets.entries()) {
      expect(packet).toHaveLength(rate / 10);
      expect(packet).toEqual(expected.subarray((index * rate) / 10, ((index + 1) * rate) / 10));
    }
  });
});
