/**
 * AudioWorkletProcessor that captures microphone float32 samples at the browser's
 * native sampleRate (typically 48kHz/44.1kHz), downsamples to 16kHz mono 16-bit PCM,
 * and posts 100ms (1600-sample) chunks + RMS level for waveform animation.
 */
class Pcm16kCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.chunkSamples = 1600; // 100ms at 16kHz
    this.outBuffer = new Int16Array(this.chunkSamples);
    this.outIndex = 0;
    this.resampleOffset = 0;
    this.lastSample = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channelData = input[0];
    const ratio = sampleRate / this.targetSampleRate;

    // Compute RMS for live waveform visualizer
    let sumSq = 0;
    for (let i = 0; i < channelData.length; i++) {
      const s = channelData[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / channelData.length);

    if (Math.abs(ratio - 1) < 0.001) {
      for (let i = 0; i < channelData.length; i++) {
        this._pushSample(channelData[i], rms);
      }
      return true;
    }

    // Linear interpolation resampling from native sampleRate to 16kHz
    let pos = this.resampleOffset;
    while (pos < channelData.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx === 0 && this.resampleOffset > 0 ? this.lastSample : channelData[idx];
      const s1 = idx + 1 < channelData.length ? channelData[idx + 1] : channelData[idx];
      const interpolated = s0 + (s1 - s0) * frac;
      this._pushSample(interpolated, rms);
      pos += ratio;
    }

    this.lastSample = channelData[channelData.length - 1];
    this.resampleOffset = pos - channelData.length;
    return true;
  }

  _pushSample(floatSample, rms) {
    const clamped = Math.max(-1, Math.min(1, floatSample));
    this.outBuffer[this.outIndex++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;

    if (this.outIndex >= this.chunkSamples) {
      const copy = this.outBuffer.slice(0);
      this.port.postMessage(
        { pcmBuffer: copy.buffer, rms },
        [copy.buffer]
      );
      this.outIndex = 0;
    }
  }
}

registerProcessor("pcm-16k-capture-processor", Pcm16kCaptureProcessor);
