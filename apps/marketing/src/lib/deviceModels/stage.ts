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

export interface DeviceModel {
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
  /** Writes each light's linear RGB at `timeMs` into `out`. */
  lights(timeMs: number, out: Float32Array): void;
  /** Moves the parts on by `dt` seconds and returns whether any is still moving. */
  animate?(dt: number, transforms: Array<Mat4 | null>): boolean;
  /** What a ray from the camera lands on, if it can be pressed. */
  hit?(origin: Vec3, direction: Vec3): string | null;
  press?(target: string, timeMs: number): void;
  /** `activate` is false when the pointer left before letting go. */
  release?(timeMs: number, activate: boolean): void;
  /** A moment whose lights make a good still picture. */
  stillMs(): number;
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
// Left alone this long, the lights hold still on their next bright moment, so a tab parked on the
// page stops repainting. Scrolling back, a nearby pointer or a press starts them again.
const REST_AFTER_MS = 30_000;
const REST_WITHIN_MS = 6_000;

/**
 * Adds a canvas to `container` and draws `model` in it, only while it is on screen and something
 * in it changes. Returns null, adding nothing, when the browser cannot draw it cheaply.
 */
export function mountDevice(container: HTMLElement, model: DeviceModel): DeviceStage | null {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  let dirty = true;
  const renderer = createRenderer(canvas, model.scene, () => {
    dirty = true;
    wake();
  });
  if (!renderer) return null;

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  const { camera } = model;
  const lightColors = new Float32Array(model.scene.lights.length * 3);
  const drawnColors = new Float32Array(lightColors.length);
  const transforms: Array<Mat4 | null> = model.scene.mesh.parts.map(() => null);
  let onScreen = false;
  let clock = 0;
  let paintedAt = Number.NEGATIVE_INFINITY;
  let aspect = 1;
  let yaw = 0;
  let pitch = 0;
  let partsMoved = true;
  let held = false;
  let ready = false;
  let wokenAt = 0;
  let brightness = 0;
  let brightening = false;
  let unsubscribe: (() => void) | null = null;

  const view = () => {
    const halfV = camera.fovY / 2;
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    const distance = camera.radius / Math.sin(Math.min(halfV, halfH));
    const a = camera.yaw + yaw;
    const b = camera.pitch + pitch;
    const eye = add(
      camera.target,
      scale([Math.cos(b) * Math.sin(a), Math.sin(b), Math.cos(b) * Math.cos(a)], distance),
    );
    return { eye, distance, halfV };
  };

  const paint = () => {
    const { eye, distance } = view();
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
    if (!ready) {
      ready = true;
      container.dataset.ready = "";
    }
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

  /** True once the lights have just passed a bright moment, or the wait for one has run out. */
  const restNow = () => {
    let total = 0;
    for (const value of lightColors) total += value;
    const pastPeak = brightening && total < brightness;
    if (total > brightness) brightening = true;
    brightness = total;
    return pastPeak || clock - wokenAt >= REST_AFTER_MS + REST_WITHIN_MS;
  };

  const tick = (dt: number) => {
    clock += dt * 1000;
    const near = nearbyPointer();
    const targetYaw = near ? -Math.max(-1, Math.min(1, near.x * 1.6)) * camera.swing.yaw : 0;
    const targetPitch = near ? Math.max(-1, Math.min(1, near.y * 1.6)) * camera.swing.pitch : 0;
    const blend = 1 - Math.exp(-dt * SWING_RATE);
    const swinging = Math.abs(targetYaw - yaw) + Math.abs(targetPitch - pitch) > 0.0004;
    if (swinging) {
      yaw += (targetYaw - yaw) * blend;
      pitch += (targetPitch - pitch) * blend;
    }
    const moving = model.animate?.(dt, transforms) ?? false;
    if (moving) partsMoved = true;
    model.lights(clock, lightColors);
    if (swinging || held) wokenAt = clock;
    if (clock - wokenAt < REST_AFTER_MS) brightening = false;
    else if (!moving && restNow()) {
      paint();
      sleep();
      return;
    }
    if (dirty || swinging || partsMoved) paint();
    else if (clock - paintedAt >= LIGHT_FRAME_MS && lightsChanged()) paint();
  };

  const still = () => {
    yaw = 0;
    pitch = 0;
    if (model.animate?.(60, transforms) !== undefined) partsMoved = true;
    model.lights(model.stillMs(), lightColors);
    paint();
  };

  function sleep() {
    unsubscribe?.();
    unsubscribe = null;
  }

  function wake() {
    if (!onScreen) return;
    wokenAt = clock;
    if (reducedMotion.matches) {
      sleep();
      still();
    } else {
      unsubscribe ??= subscribe(tick);
    }
  }

  const rayFrom = (event: PointerEvent): readonly [Vec3, Vec3] => {
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = 1 - ((event.clientY - rect.top) / rect.height) * 2;
    const { eye, halfV } = view();
    const back = normalize(sub(eye, camera.target));
    const right = normalize(cross([0, 1, 0], back));
    const up = cross(back, right);
    const reach = Math.tan(halfV);
    const direction = normalize(
      add(add(scale(right, x * reach * aspect), scale(up, y * reach)), scale(back, -1)),
    );
    return [eye, direction];
  };

  const targetAt = (event: PointerEvent) => model.hit?.(...rayFrom(event)) ?? null;

  if (model.hit) {
    canvas.addEventListener("pointermove", (event) => {
      canvas.style.cursor = targetAt(event) === null ? "" : "pointer";
    });
    canvas.addEventListener("pointerdown", (event) => {
      const target = targetAt(event);
      if (target === null) return;
      held = true;
      model.press?.(target, clock);
      dirty = true;
      wake();
    });
    const release = (activate: boolean) => () => {
      if (!held) return;
      held = false;
      model.release?.(clock, activate);
      dirty = true;
      wake();
    };
    canvas.addEventListener("pointerup", release(true));
    canvas.addEventListener("pointerleave", release(false));
    canvas.addEventListener("pointercancel", release(false));
  }

  const fit = () => {
    const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
    const width = Math.max(1, Math.round(container.clientWidth * ratio));
    const height = Math.max(1, Math.round(container.clientHeight * ratio));
    if (ready && canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    aspect = width / height;
    renderer.resize(width, height);
    dirty = true;
    // Resizing clears the canvas, and nothing else would draw it while the lights rest.
    if (ready && unsubscribe === null) paint();
  };
  fit();
  new ResizeObserver(fit).observe(container);

  new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? onScreen;
    if (onScreen) wake();
    else sleep();
  }).observe(container);
  reducedMotion.addEventListener("change", wake);
  container.addEventListener("pointerdown", wake);
  onPointerMove(() => {
    if (onScreen && unsubscribe === null && !reducedMotion.matches && nearbyPointer()) wake();
  });

  container.append(canvas);
  return {
    refresh() {
      dirty = true;
      wake();
    },
  };
}
