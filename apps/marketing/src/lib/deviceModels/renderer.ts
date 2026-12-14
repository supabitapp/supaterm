import { IDENTITY, add, lookAt, multiply, orthographic, scale, type Mat4, type Vec3 } from "./math";
import { VERTEX_FLOATS, type Mesh, type Part } from "./mesh";

const MAX_LIGHTS = 24;
/** The part the device stands on. It shows only the key light's shadow and the LEDs' spill. */
export const FLOOR_PART = "floor";
/**
 * Parts whose names start with this lie flat on another part and may be see-through. They are
 * drawn after the solid parts and cast no shadow.
 */
const DECAL_PART_PREFIX = "decal";
/** The `kind` a scene's `surface` shader sees for the floor part. */
export const FLOOR_KIND = 1;

export interface DeviceScene {
  readonly mesh: Mesh;
  /** GLSL for `void surface(int kind, vec3 p, inout Surface s)`, run for every fragment. */
  readonly surfaceGlsl?: string;
  /**
   * A texture for the surface shader: `texture(uAtlas, vUv)`, where `vUv.x` is negative for a
   * vertex without a uv. The default shader lays it over the surface as a decal.
   */
  readonly atlas?: TexImageSource;
  /** True when the atlas holds values, not colors, so it is read as stored. */
  readonly atlasIsData?: boolean;
  /** A sphere around everything that casts or catches a shadow. */
  readonly bounds: { readonly centre: Vec3; readonly radius: number };
  /** Unit vector toward the key light. */
  readonly keyLight: Vec3;
  /** Position and reach of each LED, `MAX_LIGHTS` at most. */
  readonly lights: ReadonlyArray<readonly [x: number, y: number, z: number, reach: number]>;
  /**
   * Splits the lights into two groups at this index, so `surface` can pick with `s.glow` which
   * group shines through a translucent part. Without it every light is in the first group.
   */
  readonly lightSplit?: number;
  /**
   * Seen through a clear part, an LED is also a bright point: how wide, in scene units, and how
   * much brighter than its glow. Frosted parts hide the point, so most scenes leave this out.
   */
  readonly ledPoint?: { readonly radius: number; readonly strength: number };
  /** How far the LEDs light their surroundings, as a multiple of their reach, and how strongly. */
  readonly spill: { readonly reach: number; readonly strength: number };
  /** How strongly the LEDs bloom past their own surface. */
  readonly bloom: number;
  /** Scales the studio lighting, so a white subject and a metal one both sit in range. */
  readonly exposure: number;
  /** How dark the key light's shadow falls on the floor, 0 to 1. */
  readonly floorShadow: number;
}

export interface DeviceFrame {
  readonly viewProjection: Mat4;
  readonly eye: Vec3;
  /** Linear RGB for each of the scene's lights. */
  readonly lightColors: Float32Array;
  /** One per part, null where the part is at rest. */
  readonly partTransforms: ReadonlyArray<Mat4 | null>;
  /** Redraws the shadow map, which only parts can change. */
  readonly partsMoved: boolean;
}

export interface DeviceRenderer {
  /** Size of the drawing buffer in device pixels. */
  resize(width: number, height: number): void;
  render(frame: DeviceFrame): void;
}

const SHADOW_SIZE = 1024;
const GLOW_SCALE = 4;

const VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in vec4 aMaterial;
layout(location = 4) in vec2 aUv;
uniform mat4 uViewProjection;
uniform mat4 uShadowProjection;
uniform mat4 uPart;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vColor;
out vec4 vMaterial;
out vec2 vUv;
out vec3 vLocal;
out vec3 vShadow;
void main() {
  vec4 world = uPart * vec4(aPosition, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(uPart) * aNormal;
  vColor = aColor;
  vMaterial = aMaterial;
  vUv = aUv;
  vLocal = aPosition;
  vShadow = (uShadowProjection * world).xyz * 0.5 + 0.5;
  gl_Position = uViewProjection * world;
}`;

const FRAGMENT_HEAD = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
#define MAX_LIGHTS ${MAX_LIGHTS}
#define PI 3.14159265
in vec3 vWorld;
in vec3 vNormal;
in vec3 vColor;
in vec4 vMaterial;
in vec2 vUv;
in vec3 vLocal;
in vec3 vShadow;
uniform vec3 uEye;
uniform vec3 uKeyDirection;
uniform vec4 uLightPosition[MAX_LIGHTS];
uniform vec3 uLightColor[MAX_LIGHTS];
uniform int uLightCount;
uniform int uLightSplit;
uniform vec2 uSpill;
uniform vec2 uLedPoint;
uniform float uExposure;
uniform float uFloorShadow;
uniform sampler2D uAtlas;
uniform sampler2DShadow uShadow;
uniform bool uGlowOnly;
uniform bool uFloor;
out vec4 outColor;

struct Surface {
  vec3 albedo;
  float roughness;
  float metalness;
  float translucency;
  float alpha;
  float occlusion;
  vec2 glow;
};

// Lays the atlas over the surface as a decal. Ink blocks the light behind a frosted part.
void decal(inout Surface s) {
  if (vUv.x < 0.0) return;
  vec4 texel = texture(uAtlas, vUv);
  s.albedo = mix(s.albedo, texel.rgb, texel.a);
  s.translucency *= 1.0 - texel.a;
}
`;

const DEFAULT_SURFACE = "void surface(int kind, vec3 p, inout Surface s) { decal(s); }";

const FRAGMENT_BODY = `
float keyLit() {
  if (vShadow.x < 0.0 || vShadow.x > 1.0 || vShadow.y < 0.0 || vShadow.y > 1.0 || vShadow.z > 1.0) return 1.0;
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec2 offset = vec2(float(x), float(y)) * ${(1.5 / SHADOW_SIZE).toFixed(6)};
      lit += texture(uShadow, vec3(vShadow.xy + offset, vShadow.z - 0.0025));
    }
  }
  return lit / 9.0;
}

// A dark room with one soft box toward the key light and a cool strip behind.
vec3 studio(vec3 direction, float roughness) {
  float soft = roughness * roughness;
  // Below the horizon is a desk the key light falls on, which is what a side wall reflects.
  vec3 room = mix(vec3(0.16, 0.165, 0.175), vec3(0.15, 0.16, 0.18), smoothstep(-0.3, 1.0, direction.y));
  float key = dot(direction, uKeyDirection);
  room += vec3(1.0, 0.97, 0.93) * smoothstep(0.84 - soft * 0.8, 0.99 - soft * 0.2, key) * mix(3.0, 0.8, roughness);
  float rim = dot(direction, normalize(vec3(0.55, 0.3, -0.78)));
  room += vec3(0.7, 0.82, 1.0) * smoothstep(0.9 - soft * 0.7, 0.995, rim) * mix(1.5, 0.35, roughness);
  return room;
}

vec3 tonemap(vec3 color) {
  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  return pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
}

float grain(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
}

void main() {
  Surface s = Surface(vColor, vMaterial.x, vMaterial.y, vMaterial.z, 1.0, 1.0, vec2(1.0));
  int kind = uFloor ? ${FLOOR_KIND} : int(vMaterial.w + 0.5);
  surface(kind, vLocal, s);

  vec3 normal = normalize(vNormal);
  vec3 view = normalize(uEye - vWorld);
  vec3 glow = vec3(0.0);
  vec3 spill = vec3(0.0);
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (i >= uLightCount) break;
    vec3 toLight = uLightPosition[i].xyz - vWorld;
    float reach = uLightPosition[i].w;
    float distance2 = dot(toLight, toLight);
    float d2 = distance2 / (reach * reach);
    // The point sits where the eye's ray through this fragment passes the LED, not on the surface.
    vec3 past = cross(toLight, view);
    float point = uLedPoint.y * exp(-dot(past, past) / uLedPoint.x) * step(dot(toLight, view), 0.0);
    glow += uLightColor[i] * (exp(-d2) + point) * (i < uLightSplit ? s.glow.x : s.glow.y);
    float falloff = uSpill.y / (1.0 + d2 / (uSpill.x * uSpill.x));
    float facing = max(dot(normal, toLight * inversesqrt(distance2 + 1e-6)), 0.0);
    spill += uLightColor[i] * falloff * (0.2 + 0.8 * facing);
  }
  vec3 emission = glow * s.translucency;
  // A bright LED clips to white at its core, whatever its hue.
  emission += vec3(max(0.0, dot(emission, vec3(0.2126, 0.7152, 0.0722)) - 1.0)) * 0.55;

  float lit = keyLit();
  if (uFloor) {
    outColor = vec4(tonemap(spill * 0.42) * s.alpha, (1.0 - lit * s.occlusion) * uFloorShadow * s.alpha);
    return;
  }
  if (uGlowOnly) {
    outColor = vec4(tonemap(emission) * s.alpha, 1.0);
    return;
  }

  float nv = clamp(dot(normal, view), 0.001, 1.0);
  vec3 f0 = mix(vec3(0.04), s.albedo, s.metalness);
  vec3 diffuse = s.albedo * (1.0 - s.metalness);
  float wrap = s.translucency * 0.35;
  float nl = clamp((dot(normal, uKeyDirection) + wrap) / (1.0 + wrap), 0.0, 1.0);
  vec3 halfway = normalize(uKeyDirection + view);
  float a = max(s.roughness * s.roughness, 0.03);
  float a2 = a * a;
  float nh = max(dot(normal, halfway), 0.0);
  float denominator = nh * nh * (a2 - 1.0) + 1.0;
  float distribution = a2 / (PI * denominator * denominator);
  float k = (s.roughness + 1.0) * (s.roughness + 1.0) / 8.0;
  float geometry = (nl / (nl * (1.0 - k) + k)) * (nv / (nv * (1.0 - k) + k));
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(halfway, view), 0.0), 5.0);
  vec3 specular = distribution * geometry * fresnel / max(4.0 * nl * nv, 0.001);
  vec3 color = (diffuse / PI + specular) * vec3(3.1, 3.0, 2.9) * nl * lit;

  vec3 ambient = mix(vec3(0.05, 0.05, 0.06), vec3(0.34, 0.36, 0.4), normal.y * 0.5 + 0.5);
  color += diffuse * ambient * s.occlusion;
  vec3 grazing = f0 + (max(vec3(1.0 - s.roughness), f0) - f0) * pow(1.0 - nv, 5.0);
  // A soft box this large washes matte plastic out to gray, so only metal takes it at full strength.
  float sheen = mix(0.5, 1.0, s.metalness);
  color += studio(reflect(-view, normal), s.roughness) * grazing * s.occlusion * (0.4 + 0.6 * lit) * sheen;
  color = color * uExposure + (diffuse + f0 * s.metalness * 0.6) * spill + emission;

  vec3 mapped = tonemap(color) + grain(gl_FragCoord.xy) / 255.0;
  outColor = vec4(mapped * s.alpha, s.alpha);
}`;

const DEPTH_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
uniform mat4 uShadowProjection;
uniform mat4 uPart;
void main() {
  gl_Position = uShadowProjection * uPart * vec4(aPosition, 1.0);
}`;

const DEPTH_FRAGMENT = `#version 300 es
precision highp float;
void main() {}`;

const SCREEN_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const BLUR_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uStep;
out vec4 outColor;
void main() {
  vec3 sum = texture(uSource, vUv).rgb * 0.227027;
  sum += (texture(uSource, vUv + uStep * 1.3846).rgb + texture(uSource, vUv - uStep * 1.3846).rgb) * 0.316216;
  sum += (texture(uSource, vUv + uStep * 3.2308).rgb + texture(uSource, vUv - uStep * 3.2308).rgb) * 0.070270;
  outColor = vec4(sum, 1.0);
}`;

const BLOOM_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uStrength;
out vec4 outColor;
void main() {
  outColor = vec4(texture(uSource, vUv).rgb * uStrength, 0.0);
}`;

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  if (import.meta.env.DEV) {
    for (const shader of gl.getAttachedShaders(program) ?? []) {
      const log = gl.getShaderInfoLog(shader);
      if (log) console.error(log);
    }
    console.error(gl.getProgramInfoLog(program));
  }
  return null;
}

function colorTarget(gl: WebGL2RenderingContext, depth: boolean) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const renderbuffer = depth ? gl.createRenderbuffer() : null;
  if (renderbuffer) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, renderbuffer);
  }
  return {
    texture,
    framebuffer,
    resize(width: number, height: number) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      if (renderbuffer) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      }
    },
  };
}

function build(gl: WebGL2RenderingContext, scene: DeviceScene): DeviceRenderer | null {
  const main = compile(
    gl,
    VERTEX,
    FRAGMENT_HEAD + (scene.surfaceGlsl ?? DEFAULT_SURFACE) + FRAGMENT_BODY,
  );
  const depth = compile(gl, DEPTH_VERTEX, DEPTH_FRAGMENT);
  const blur = compile(gl, SCREEN_VERTEX, BLUR_FRAGMENT);
  const bloom = compile(gl, SCREEN_VERTEX, BLOOM_FRAGMENT);
  if (!main || !depth || !blur || !bloom) return null;

  const vertexArray = gl.createVertexArray();
  gl.bindVertexArray(vertexArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, scene.mesh.vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, scene.mesh.indices, gl.STATIC_DRAW);
  const stride = VERTEX_FLOATS * 4;
  let offset = 0;
  for (const [location, size] of [3, 3, 3, 4, 2].entries()) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    offset += size * 4;
  }
  const screen = gl.createVertexArray();

  const atlas = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, atlas);
  if (scene.atlas) {
    const format = scene.atlasIsData ? gl.RGBA8 : gl.SRGB8_ALPHA8;
    gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, scene.atlas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  } else {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(4),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const shadowTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTexture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.DEPTH_COMPONENT24,
    SHADOW_SIZE,
    SHADOW_SIZE,
    0,
    gl.DEPTH_COMPONENT,
    gl.UNSIGNED_INT,
    null,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const shadowTarget = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTexture, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);

  const glowA = colorTarget(gl, true);
  const glowB = colorTarget(gl, false);

  const { centre, radius } = scene.bounds;
  const shadowProjection = multiply(
    orthographic(radius, radius, 0.1, radius * 4),
    lookAt(add(centre, scale(scene.keyLight, radius * 2)), centre, [0, 1, 0]),
  );

  const lightCount = Math.min(MAX_LIGHTS, scene.lights.length);
  const lightPositions = new Float32Array(MAX_LIGHTS * 4);
  scene.lights.slice(0, lightCount).forEach((light, index) => lightPositions.set(light, index * 4));

  const uniform = (program: WebGLProgram, name: string) => gl.getUniformLocation(program, name);
  const mainPart = uniform(main, "uPart");
  const mainGlowOnly = uniform(main, "uGlowOnly");
  const mainFloor = uniform(main, "uFloor");
  const mainViewProjection = uniform(main, "uViewProjection");
  const mainEye = uniform(main, "uEye");
  const mainLightColor = uniform(main, "uLightColor");
  const depthPart = uniform(depth, "uPart");
  const blurStep = uniform(blur, "uStep");

  gl.useProgram(main);
  gl.uniformMatrix4fv(uniform(main, "uShadowProjection"), false, shadowProjection);
  gl.uniform3fv(uniform(main, "uKeyDirection"), [...scene.keyLight]);
  gl.uniform4fv(uniform(main, "uLightPosition"), lightPositions);
  gl.uniform1i(uniform(main, "uLightCount"), lightCount);
  gl.uniform1i(uniform(main, "uLightSplit"), scene.lightSplit ?? lightCount);
  gl.uniform2f(uniform(main, "uSpill"), scene.spill.reach, scene.spill.strength);
  gl.uniform2f(
    uniform(main, "uLedPoint"),
    (scene.ledPoint?.radius ?? 1) ** 2,
    scene.ledPoint?.strength ?? 0,
  );
  gl.uniform1f(uniform(main, "uExposure"), scene.exposure);
  gl.uniform1f(uniform(main, "uFloorShadow"), scene.floorShadow);
  gl.uniform1i(uniform(main, "uAtlas"), 0);
  gl.uniform1i(uniform(main, "uShadow"), 1);
  gl.useProgram(depth);
  gl.uniformMatrix4fv(uniform(depth, "uShadowProjection"), false, shadowProjection);
  gl.useProgram(blur);
  gl.uniform1i(uniform(blur, "uSource"), 0);
  gl.useProgram(bloom);
  gl.uniform1i(uniform(bloom, "uSource"), 0);
  gl.uniform1f(uniform(bloom, "uStrength"), scene.bloom);

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.CULL_FACE);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const { parts } = scene.mesh;
  const layerOf = (part: Part) =>
    part.name === FLOOR_PART
      ? "floor"
      : part.name.startsWith(DECAL_PART_PREFIX)
        ? "decal"
        : "solid";
  const layer = (name: ReturnType<typeof layerOf>) =>
    parts.flatMap((part, index) => (layerOf(part) === name ? [index] : []));
  const solid = layer("solid");
  const decals = layer("decal");
  const floor = layer("floor");
  let width = 1;
  let height = 1;
  let glowWidth = 1;
  let glowHeight = 1;
  let shadowDrawn = false;

  const draw = (
    indices: ReadonlyArray<number>,
    location: WebGLUniformLocation | null,
    transforms: ReadonlyArray<Mat4 | null>,
  ) => {
    for (const index of indices) {
      const part = parts[index]!;
      gl.uniformMatrix4fv(location, false, transforms[index] ?? IDENTITY);
      gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, part.start * 4);
    }
  };

  const blurPass = (source: WebGLTexture, target: WebGLFramebuffer, x: number, y: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.uniform2f(blurStep, x / glowWidth, y / glowHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth;
      height = nextHeight;
      glowWidth = Math.max(1, Math.ceil(width / GLOW_SCALE));
      glowHeight = Math.max(1, Math.ceil(height / GLOW_SCALE));
      glowA.resize(glowWidth, glowHeight);
      glowB.resize(glowWidth, glowHeight);
    },
    render(frame) {
      gl.bindVertexArray(vertexArray);
      gl.disable(gl.BLEND);
      gl.depthMask(true);

      if (frame.partsMoved || !shadowDrawn) {
        shadowDrawn = true;
        gl.useProgram(depth);
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
        gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(2, 4);
        draw(solid, depthPart, frame.partTransforms);
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      gl.useProgram(main);
      gl.uniformMatrix4fv(mainViewProjection, false, frame.viewProjection);
      gl.uniform3fv(mainEye, [...frame.eye]);
      gl.uniform3fv(mainLightColor, frame.lightColors);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowTexture);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, atlas);

      gl.bindFramebuffer(gl.FRAMEBUFFER, glowA.framebuffer);
      gl.viewport(0, 0, glowWidth, glowHeight);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform1i(mainGlowOnly, 1);
      gl.uniform1i(mainFloor, 0);
      draw(solid, mainPart, frame.partTransforms);

      gl.bindVertexArray(screen);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(blur);
      blurPass(glowA.texture, glowB.framebuffer, 1, 0);
      blurPass(glowB.texture, glowA.framebuffer, 0, 1);
      blurPass(glowA.texture, glowB.framebuffer, 2.5, 0);
      blurPass(glowB.texture, glowA.framebuffer, 0, 2.5);
      gl.enable(gl.DEPTH_TEST);

      gl.bindVertexArray(vertexArray);
      gl.useProgram(main);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.uniform1i(mainGlowOnly, 0);
      gl.enable(gl.BLEND);
      draw(solid, mainPart, frame.partTransforms);
      gl.depthMask(false);
      draw(decals, mainPart, frame.partTransforms);
      gl.uniform1i(mainFloor, 1);
      draw(floor, mainPart, frame.partTransforms);

      gl.bindVertexArray(screen);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(bloom);
      gl.bindTexture(gl.TEXTURE_2D, glowA.texture);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
    },
  };
}

/**
 * Null when the browser has no WebGL2 or draws it in software, which would cost the page its
 * scrolling. `onRestore` fires once a lost context is back and wants a fresh frame.
 */
export function createRenderer(
  canvas: HTMLCanvasElement,
  scene: DeviceScene,
  onRestore: () => void,
): DeviceRenderer | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return null;
  let renderer = build(gl, scene);
  if (!renderer) return null;
  let width = 1;
  let height = 1;
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    renderer = null;
  });
  canvas.addEventListener("webglcontextrestored", () => {
    renderer = build(gl, scene);
    renderer?.resize(width, height);
    onRestore();
  });
  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth;
      height = nextHeight;
      renderer?.resize(width, height);
    },
    render: (frame) => renderer?.render(frame),
  };
}
