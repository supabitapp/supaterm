import { onPointerMove, pointer, subscribe } from "../boltComputer/ticker";
import {
  add,
  cross,
  lookAt,
  multiply,
  normalize,
  perspective,
  scale,
  sub,
  type Mat4,
  type Vec3,
} from "./math";
import { createRenderer, type DeviceScene } from "./renderer";

export interface DeviceControls<Target> {
  /** What a ray from the camera would press: a value that compares with `===`, or null. */
  at(origin: Vec3, direction: Vec3): Target | null;
  /** Presses it. Returns what to call on release, with false when the press was abandoned. */
  press(target: Target): (activate: boolean) => void;
}

export interface DeviceModel<Target = never> {
  readonly scene: DeviceScene;
  readonly camera: {
    readonly target: Vec3;
    /** Radius of the sphere around `target` that has to stay in view. */
    readonly radius: number;
    readonly yaw: number;
    readonly pitch: number;
    readonly fovY: number;
    /** How far a nearby pointer swings the camera, in radians. */
    readonly swing: { readonly yaw: number; readonly pitch: number };
  };
  /** Moves the model on by `dt` seconds. Returns whether a part is still moving. */
  advance(dt: number): boolean;
  /** Writes each light's linear RGB, and each part's transform or null at rest, as they are now. */
  pose(lights: Float32Array, transforms: Array<Mat4 | null>): void;
  /** The same for a picture that holds still: the lights at a bright moment, every part at rest. */
  stillPose(lights: Float32Array, transforms: Array<Mat4 | null>): void;
  readonly controls?: DeviceControls<Target>;
}

export interface DeviceCanvas {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
}

export interface DeviceStage {
  /** Draws again after the model changed outside the stage's clock. */
  refresh(): void;
}

const MAX_PIXEL_RATIO = 2;
// LEDs alone repaint at half a 60 Hz display's rate; the eye cannot tell, and the GPU can.
const LIGHT_FRAME_MS = 33;
const SWING_RATE = 6;
const POINTER_REACH = 1.4;
// Left alone this long, the model holds its still pose, so a tab parked on the page stops
// repainting. Scrolling back, a nearby pointer or a press starts it again.
const REST_AFTER_MS = 30_000;

/**
 * A canvas the models can draw in. Null when the browser has no WebGL2 or draws it in software,
 * which would cost the page its scrolling: ask before fetching a model.
 */
export function createDeviceCanvas(): DeviceCanvas | null {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  return gl ? { canvas, gl } : null;
}

/**
 * Draws `model` in `container`, only while it is on screen and something in it changes. Under
 * reduced motion it shows the still pose, which changes only when the model's state does.
 * `onReady` hears when the model starts and stops being what the stage shows; it stops when the
 * browser takes the graphics context away. Returns null, adding nothing, if the model cannot draw.
 */
export function mountDevice<Target>(
  container: HTMLElement,
  { canvas, gl }: DeviceCanvas,
  model: DeviceModel<Target>,
  onReady?: (ready: boolean) => void,
): DeviceStage | null {
  let renderer = createRenderer(gl, model.scene);
  if (!renderer) return null;

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  const { camera, controls } = model;
  const lightColors = new Float32Array(model.scene.lights.length * 3);
  const drawnColors = new Float32Array(lightColors.length);
  const transforms: Array<Mat4 | null> = model.scene.mesh.parts.map(() => null);
  let pressed: {
    readonly pointer: number;
    readonly target: Target;
    readonly release: (activate: boolean) => void;
  } | null = null;
  let unsubscribe: (() => void) | null = null;
  let onScreen = false;
  let ready = false;
  let dirty = true;
  let partsMoved = true;
  let clock = 0;
  let paintedAt = Number.NEGATIVE_INFINITY;
  let wokenAt = 0;
  let width = 0;
  let height = 0;
  let yaw = 0;
  let pitch = 0;

  const setReady = (value: boolean) => {
    if (ready === value) return;
    ready = value;
    container.toggleAttribute("data-ready", value);
    onReady?.(value);
  };

  const view = () => {
    const aspect = width / height;
    const halfV = camera.fovY / 2;
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    const distance = camera.radius / Math.sin(Math.min(halfV, halfH));
    const a = camera.yaw + yaw;
    const b = camera.pitch + pitch;
    const eye = add(
      camera.target,
      scale([Math.cos(b) * Math.sin(a), Math.sin(b), Math.cos(b) * Math.cos(a)], distance),
    );
    return { eye, distance, halfV, aspect };
  };

  const paint = () => {
    if (!renderer) return;
    const { eye, distance, aspect } = view();
    renderer.render({
      viewProjection: multiply(
        perspective(camera.fovY, aspect, distance * 0.05, distance * 4),
        lookAt(eye, camera.target, [0, 1, 0]),
      ),
      eye,
      lightColors,
      partTransforms: transforms,
      partsMoved,
    });
    drawnColors.set(lightColors);
    paintedAt = clock;
    dirty = false;
    partsMoved = false;
    setReady(true);
  };

  const lightsChanged = () => {
    for (let i = 0; i < lightColors.length; i++) {
      if (Math.abs(lightColors[i]! - drawnColors[i]!) > 0.002) return true;
    }
    return false;
  };

  /** Where a mouse is from the middle of the stage, in stage sizes, or null when it is not near. */
  const nearbyPointer = () => {
    if (!finePointer.matches || !Number.isFinite(pointer.x)) return null;
    const rect = container.getBoundingClientRect();
    const x = (pointer.x - (rect.left + rect.width / 2)) / rect.width;
    const y = (pointer.y - (rect.top + rect.height / 2)) / rect.height;
    return Math.hypot(x, y) > POINTER_REACH ? null : { x, y };
  };

  const tick = (dt: number) => {
    clock += dt * 1000;
    const still = reducedMotion.matches;
    const near = still ? null : nearbyPointer();
    const targetYaw = near ? -Math.max(-1, Math.min(1, near.x * 1.6)) * camera.swing.yaw : 0;
    const targetPitch = near ? Math.max(-1, Math.min(1, near.y * 1.6)) * camera.swing.pitch : 0;
    const blend = still ? 1 : 1 - Math.exp(-dt * SWING_RATE);
    const swinging = Math.abs(targetYaw - yaw) + Math.abs(targetPitch - pitch) > 0.0004;
    if (swinging) {
      yaw += (targetYaw - yaw) * blend;
      pitch += (targetPitch - pitch) * blend;
    }
    const moving = model.advance(dt);
    // Only a visitor keeps the model awake. What it does on its own does not.
    if (swinging || pressed) wokenAt = clock;
    const resting = clock - wokenAt >= REST_AFTER_MS;
    if (still || resting) model.stillPose(lightColors, transforms);
    else model.pose(lightColors, transforms);
    if (resting || (moving && !still)) partsMoved = true;
    if (dirty || swinging || partsMoved) paint();
    else if (clock - paintedAt >= LIGHT_FRAME_MS && lightsChanged()) paint();
    if (resting) sleep();
  };

  function sleep() {
    unsubscribe?.();
    unsubscribe = null;
  }

  function wake() {
    wokenAt = clock;
    if (onScreen && renderer) unsubscribe ??= subscribe(tick);
  }

  const redraw = () => {
    dirty = true;
    partsMoved = true;
    wake();
  };

  const rayFrom = (event: PointerEvent): readonly [Vec3, Vec3] => {
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = 1 - ((event.clientY - rect.top) / rect.height) * 2;
    const { eye, halfV, aspect } = view();
    const back = normalize(sub(eye, camera.target));
    const right = normalize(cross([0, 1, 0], back));
    const up = cross(back, right);
    const reach = Math.tan(halfV);
    const direction = normalize(
      add(add(scale(right, x * reach * aspect), scale(up, y * reach)), scale(back, -1)),
    );
    return [eye, direction];
  };

  const release = (activate: boolean) => {
    if (!pressed) return;
    pressed.release(activate);
    pressed = null;
    redraw();
  };

  if (controls) {
    canvas.addEventListener("pointermove", (event) => {
      const over = renderer !== null && controls.at(...rayFrom(event)) !== null;
      canvas.style.cursor = over ? "pointer" : "";
    });
    canvas.addEventListener("pointerdown", (event) => {
      if (!renderer || pressed || !event.isPrimary || event.button !== 0) return;
      const target = controls.at(...rayFrom(event));
      if (target === null) return;
      // Captured, the pointer's release reaches the canvas wherever it lands, touch included.
      canvas.setPointerCapture(event.pointerId);
      pressed = { pointer: event.pointerId, target, release: controls.press(target) };
      redraw();
    });
    canvas.addEventListener("pointerup", (event) => {
      if (event.pointerId !== pressed?.pointer) return;
      release(event.button === 0 && controls.at(...rayFrom(event)) === pressed.target);
    });
    // A second finger is captured too, and its end must not cancel the first one's press.
    const abandon = (event: PointerEvent) => {
      if (event.pointerId === pressed?.pointer) release(false);
    };
    canvas.addEventListener("pointercancel", abandon);
    canvas.addEventListener("lostpointercapture", abandon);
    // A window that loses focus mid-press may never deliver the release.
    window.addEventListener("blur", () => release(false));
  }

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    renderer = null;
    release(false);
    sleep();
    setReady(false);
  });
  canvas.addEventListener("webglcontextrestored", () => {
    renderer = createRenderer(gl, model.scene);
    renderer?.resize(canvas.width, canvas.height);
    redraw();
  });

  const fit = () => {
    const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
    const nextWidth = Math.max(1, Math.round(container.clientWidth * ratio));
    const nextHeight = Math.max(1, Math.round(container.clientHeight * ratio));
    if (nextWidth === width && nextHeight === height) return;
    width = canvas.width = nextWidth;
    height = canvas.height = nextHeight;
    renderer?.resize(width, height);
    redraw();
  };
  fit();
  new ResizeObserver(fit).observe(container);
  new IntersectionObserver((entries) => {
    onScreen = entries.at(-1)?.isIntersecting ?? onScreen;
    if (onScreen) wake();
    else sleep();
  }).observe(container);
  reducedMotion.addEventListener("change", redraw);
  onPointerMove(() => {
    if (onScreen && unsubscribe === null && !reducedMotion.matches && nearbyPointer()) wake();
  });

  container.append(canvas);
  return { refresh: redraw };
}
