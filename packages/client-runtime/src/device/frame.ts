export interface DeviceFrameSink {
  readonly attachVideo?: (video: HTMLVideoElement) => () => void;
  readonly present: (source: CanvasImageSource, width: number, height: number) => boolean;
}

export function attachHiddenVideo(video: HTMLVideoElement) {
  video.style.cssText =
    "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0";
  document.body.append(video);
  return () => video.remove();
}

export function createCanvasFrameSink(
  canvas: HTMLCanvasElement,
  onFrame?: (width: number, height: number) => void,
): DeviceFrameSink {
  return {
    present(source, width, height) {
      const context = canvas.getContext("2d");
      if (!context) return false;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.drawImage(source, 0, 0, width, height);
      onFrame?.(width, height);
      return true;
    },
  };
}

export function createDeviceDisplay() {
  const element = document.createElement("div");
  element.style.cssText = "position:relative;width:100%;height:100%";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  element.append(canvas);
  const pixels = createCanvasFrameSink(canvas);
  let video: HTMLVideoElement | null = null;
  let hasVideoFrame = false;
  let frameListener: (() => void) | null = null;

  const copyVideoFrame = () => {
    if (video && hasVideoFrame && video.readyState >= 2) {
      pixels.present(video, video.videoWidth, video.videoHeight);
    }
  };
  const sink: DeviceFrameSink = {
    attachVideo(next) {
      video = next;
      next.style.cssText =
        "position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none;opacity:0";
      element.append(next);
      return () => {
        if (!frameListener) copyVideoFrame();
        next.remove();
        video = null;
        hasVideoFrame = false;
      };
    },
    present(source, width, height) {
      if (video && source === video) {
        if (!hasVideoFrame) {
          hasVideoFrame = true;
          video.style.opacity = "1";
        }
        if (!frameListener) return true;
      }
      if (!pixels.present(source, width, height)) return false;
      frameListener?.();
      return true;
    },
  };
  return {
    element,
    canvas,
    sink,
    setFrameListener(listener: (() => void) | null) {
      frameListener = listener;
      if (listener) copyVideoFrame();
    },
  };
}
