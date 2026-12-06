/**
 * Meet-style browser screen-share capturer using getDisplayMedia().
 * Attaches a 1x1 hidden <video> element to the DOM so Chromium always decodes
 * frames reliably, and encodes JPEG frames (<=1280px wide) every ~1.5s.
 */
export class ScreenShareCapturer {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  async start(
    onFrameBase64: (base64Jpeg: string) => void,
    onEnded: () => void,
    intervalMs = 1500
  ): Promise<MediaStream> {
    if (this.stream) {
      return this.stream;
    }

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 2, max: 5 },
        width: { max: 1280 },
        height: { max: 720 },
      },
      audio: false,
    });

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        this.stop();
        onEnded();
      };
    }

    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.style.cssText =
      "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;";
    document.body.appendChild(video);

    // Wait for metadata so videoWidth/videoHeight are populated before drawing
    await new Promise<void>((resolve) => {
      if (video.readyState >= 1 && video.videoWidth > 0) {
        resolve();
        return;
      }
      video.onloadedmetadata = () => resolve();
    });
    await video.play();

    const canvas = document.createElement("canvas");
    this.stream = stream;
    this.video = video;
    this.canvas = canvas;

    const captureFrame = () => {
      if (
        !this.video ||
        !this.canvas ||
        this.video.readyState < 2 ||
        this.video.videoWidth === 0 ||
        this.video.videoHeight === 0
      ) {
        return;
      }
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      const maxWidth = 1280;
      const scale = vw > maxWidth ? maxWidth / vw : 1;
      const w = Math.round(vw * scale);
      const h = Math.round(vh * scale);

      this.canvas.width = w;
      this.canvas.height = h;
      const ctx = this.canvas.getContext("2d");
      if (!ctx) return;

      ctx.drawImage(this.video, 0, 0, w, h);
      const dataUrl = this.canvas.toDataURL("image/jpeg", 0.78);
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx !== -1) {
        onFrameBase64(dataUrl.slice(commaIdx + 1));
      }
    };

    setTimeout(captureFrame, 200);
    this.timer = setInterval(captureFrame, intervalMs);
    return stream;
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video.remove();
      this.video = null;
    }
    this.canvas = null;
  }

  get activeStream(): MediaStream | null {
    return this.stream;
  }
}
