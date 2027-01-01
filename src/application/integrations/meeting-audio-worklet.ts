declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;
declare const sampleRate: number;

// Some interfaces present one mic as two opposite-polarity channels. Use the
// left channel when averaging would erase almost all signal. Decide once per
// rendering block so individual zero crossings don't switch channels.
function cancelsInMono(left: Float32Array, right: Float32Array) {
  let energy = 0;
  let sumEnergy = 0;

  for (let i = 0; i < left.length; i++) {
    const sum = left[i] + right[i];

    energy += left[i] * left[i] + right[i] * right[i];
    sumEnergy += sum * sum;
  }

  return sumEnergy < energy * 0.01;
}

// Send native-rate 100 ms PCM16 chunks and output silence to avoid echoes.
class MeetingAudioProcessor extends AudioWorkletProcessor {
  private readonly chunkSize = Math.round(sampleRate / 10);
  private samples = new Int16Array(this.chunkSize);
  private offset = 0;

  process(inputs: Float32Array[][]) {
    const mic = inputs[0]?.[0];
    const right = inputs[0]?.[1];
    const tab = inputs[1]?.[0];
    const tabRight = inputs[1]?.[1];
    const frames = mic?.length ?? tab?.length;

    if (!frames) return true;
    const stereo = mic && right && !cancelsInMono(mic, right);

    for (let index = 0; index < frames; index++) {
      let sample = stereo ? (mic[index] + right[index]) / 2 : mic?.[index] ?? 0;

      if (tab) sample += tabRight ? (tab[index] + tabRight[index]) / 2 : tab[index];
      sample = Math.max(-1, Math.min(1, sample));
      this.samples[this.offset++] = sample < 0 ? sample * 32768 : sample * 32767;
      if (this.offset === this.samples.length) {
        this.port.postMessage(this.samples.buffer, [this.samples.buffer]);
        this.samples = new Int16Array(this.chunkSize);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('meeting-audio', MeetingAudioProcessor);
export {};
