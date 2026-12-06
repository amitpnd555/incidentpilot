/**
 * Web Audio API engine for 16kHz AudioWorklet mic capture & 24kHz PCM playback
 * with instant queue flush on Gemini Live barge-in interruptions.
 */
export class LiveAudioEngine {
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private silentGain: GainNode | null = null;

  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextPlaybackTime = 0;
  private playbackMuted = false;

  async startCapture(
    onPcmChunk: (buffer: ArrayBuffer) => void,
    onMicLevel: (level: number) => void
  ): Promise<void> {
    if (this.captureCtx) {
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.mediaStream = stream;

    const ctx = new AudioContext();
    this.captureCtx = ctx;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    await ctx.audioWorklet.addModule("/audio-processor.js");

    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, "pcm-16k-capture-processor");
    const gain = ctx.createGain();
    gain.gain.value = 0;

    worklet.port.onmessage = (event) => {
      const { pcmBuffer, rms } = event.data as {
        pcmBuffer: ArrayBuffer;
        rms: number;
      };
      onMicLevel(Math.min(1, rms * 6));
      if (!this.playbackMuted && pcmBuffer) {
        onPcmChunk(pcmBuffer);
      } else if (pcmBuffer) {
        onPcmChunk(pcmBuffer);
      }
    };

    source.connect(worklet);
    worklet.connect(gain);
    gain.connect(ctx.destination);

    this.sourceNode = source;
    this.workletNode = worklet;
    this.silentGain = gain;
  }

  stopCapture(): void {
    try {
      this.workletNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {
      // Ignore disconnect errors on teardown
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
    }
    if (this.captureCtx) {
      void this.captureCtx.close();
    }
    this.workletNode = null;
    this.sourceNode = null;
    this.silentGain = null;
    this.mediaStream = null;
    this.captureCtx = null;
  }

  private ensurePlaybackContext(): AudioContext {
    if (!this.playbackCtx || this.playbackCtx.state === "closed") {
      this.playbackCtx = new AudioContext({ sampleRate: 24000 });
      this.nextPlaybackTime = 0;
    }
    if (this.playbackCtx.state === "suspended") {
      void this.playbackCtx.resume();
    }
    return this.playbackCtx;
  }

  enqueuePlayback(
    rawPcm24kBuffer: ArrayBuffer,
    onAgentLevel?: (level: number) => void
  ): void {
    const ctx = this.ensurePlaybackContext();
    const byteLen = rawPcm24kBuffer.byteLength;
    if (byteLen < 2) return;

    const sampleCount = Math.floor(byteLen / 2);
    const int16 = new Int16Array(rawPcm24kBuffer, 0, sampleCount);
    const float32 = new Float32Array(sampleCount);

    let sumSq = 0;
    for (let i = 0; i < sampleCount; i++) {
      const val = int16[i] / 32768;
      float32[i] = val;
      sumSq += val * val;
    }
    if (onAgentLevel) {
      onAgentLevel(Math.min(1, Math.sqrt(sumSq / sampleCount) * 4));
    }

    const audioBuffer = ctx.createBuffer(1, sampleCount, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextPlaybackTime);
    this.nextPlaybackTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && onAgentLevel) {
        onAgentLevel(0);
      }
    };

    source.start(startAt);
  }

  /** Immediately clear scheduled audio on Gemini Live barge-in interruption. */
  flushPlayback(onAgentLevel?: (level: number) => void): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeSources.clear();
    if (this.playbackCtx) {
      this.nextPlaybackTime = this.playbackCtx.currentTime;
    } else {
      this.nextPlaybackTime = 0;
    }
    if (onAgentLevel) {
      onAgentLevel(0);
    }
  }

  get isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  dispose(): void {
    this.stopCapture();
    this.flushPlayback();
    if (this.playbackCtx && this.playbackCtx.state !== "closed") {
      void this.playbackCtx.close();
    }
    this.playbackCtx = null;
  }
}
