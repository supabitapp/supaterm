# Paints the marketing site's landscape: brush strokes over a colour field, shrunk to a pixel grid.
# The light sits at LIGHT in each frame; Scene.astro places B there. Run with numpy 2.5.5 and
# pillow 13.0.0:
# uv run --python 3.12 --with numpy==2.5.5 --with pillow==13.0.0 scripts/paint-marketing-scene.py
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else (
    Path(__file__).resolve().parents[1] / "apps/marketing/src/assets"
)
SCALE = 3


@dataclass(frozen=True)
class Frame:
    name: str
    size: tuple[int, int]
    light: tuple[float, float]
    horizon: float
    machines: tuple[tuple[str, float, float, int], ...]


FRAMES = (
    Frame(
        "scene-wide",
        (800, 600),
        (0.79, 0.25),
        0.47,
        (
            ("rack", 0.945, 0.545, 2),
            ("desktop", 0.585, 0.615, 2),
            ("laptop", 0.775, 0.668, 3),
            ("phone", 0.905, 0.685, 2),
        ),
    ),
    Frame(
        "scene-tall",
        (300, 640),
        (0.70, 0.60),
        0.80,
        (("desktop", 0.20, 0.872, 1), ("laptop", 0.60, 0.945, 2), ("phone", 0.90, 0.885, 1)),
    ),
)

INK = "#0d1f2d"
SPRITE_COLOURS = {
    "k": INK,
    "d": "#24384a",
    "g": "#8fa3ac",
    "w": "#dfe6e4",
    "s": "#123247",
    "c": "#7fe0e6",
    "y": "#ffd84a",
    "o": "#f0953f",
    "n": "#6fd08c",
}
SPRITES = {
    "laptop": """
..kkkkkkkkkkkkkkkkkk..
..kssssssssssssssssk..
..ksyyscccccsssssssk..
..kssssssssssssssssk..
..ksyyscccsssssssssk..
..kssssssssssssssssk..
..kssssccccccccssssk..
..kssssssssssssssssk..
..ksnnsccccssssssssk..
..kssssssssssssssssk..
..ksyysysssssssssssk..
..kssssssssssssssssk..
..kkkkkkkkkkkkkkkkkk..
.wwwwwwwwwwwwwwwwwwww.
wgdgdgdgdgdgdgdgdgdgdw
wggggggddddddddggggggw
kkkkkkkkkkkkkkkkkkkkkk
""",
    "desktop": """
kkkkkkkkkkkkkkkkkkkkkk..........
kwwwwwwwwwwwwwwwwwwwwk..........
kwsssssssssssssssssswk.kkkkkkkkk
kwsyyscccccssssssssswk.kwwwwwwwk
kwsssssssssssssssssswk.kwdddddwk
kwsyyscccssssssssssswk.kwwwwwwwk
kwsssssssssssssssssswk.kwdddddwk
kwssssccccccccsssssswk.kwwwwwwwk
kwsssssssssssssssssswk.kwwwwwywk
kwsnnsccccsssssssssswk.kwwwwwwwk
kwsssssssssssssssssswk.kwwgggwwk
kwsyysyssssssssssssswk.kwwgggwwk
kwsssssssssssssssssswk.kwwgggwwk
kwwwwwwwwwwwwwwwwwwwwk.kwwwwwwwk
kkkkkkkkkkkkkkkkkkkkkk.kwwwwwwwk
.........kggk..........kwwwwwwwk
......kkkkkkkkkk.......kkkkkkkkk
""",
    "rack": """
kkkkkkkkkkkk
kddddddddddk
kdyddcccccdk
kddddddddddk
kdnddcccccdk
kddddddddddk
kdnddcccccdk
kddddddddddk
kdyddcccccdk
kddddddddddk
kdnddcccccdk
kddddddddddk
kdoddcccccdk
kddddddddddk
kkkkkkkkkkkk
kk........kk
""",
    "phone": """
.kkkkkkkkk.
kwwwwwwwwwk
kwssssssswk
kwsyyyyyswk
kwssssssswk
kwscccccswk
kwscccssswk
kwssssssswk
kwscccccswk
kwsccsssswk
kwssssssswk
kwsnnsooswk
kwssssssswk
kwwwwkwwwwk
.kkkkkkkkk.
""",
}


def rgb(colour: str) -> np.ndarray:
    return np.array([int(colour[i : i + 2], 16) for i in (1, 3, 5)], float) / 255


def ramp(t: np.ndarray, stops: list[tuple[float, str]]) -> np.ndarray:
    at = [stop for stop, _ in stops]
    colours = np.array([rgb(colour) for _, colour in stops])
    return np.stack([np.interp(t, at, colours[:, i]) for i in range(3)], -1)


def smooth(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def mix(a: np.ndarray, b: np.ndarray, t: np.ndarray) -> np.ndarray:
    return a + (b - a) * np.clip(t, 0, 1)[..., None]


def noise(rng, width: int, height: int, across: float, down: float, octaves: int = 4) -> np.ndarray:
    total = np.zeros((height, width))
    weight = 0.0
    for octave in range(octaves):
        columns = max(2, round(across * 2**octave))
        rows = max(2, round(down * 2**octave))
        grid = Image.fromarray(rng.random((rows + 1, columns + 1)).astype(np.float32))
        total += np.asarray(grid.resize((width, height), Image.BICUBIC)) * 0.5**octave
        weight += 0.5**octave
    return total / weight


def field(frame: Frame, rng):
    """The colour, stroke angle and stroke length the brushes follow at every point."""
    width, height = (side * SCALE for side in frame.size)
    v, u = np.mgrid[0:height, 0:width].astype(float)
    u, v = u / width, v / height
    aspect = width / height
    lx, ly = frame.light
    hv = frame.horizon
    dx, dy = (u - lx) * aspect, v - ly
    unit = min(1.0, aspect)
    reach = np.hypot(dx, dy) / unit

    sky = ramp(
        v / hv,
        [
            (0, "#143049"),
            (0.35, "#1f4a66"),
            (0.62, "#356981"),
            (0.80, "#7f9a98"),
            (0.91, "#e0ae78"),
            (1, "#fad592"),
        ],
    )
    glow = np.exp(-((reach / 0.34) ** 2))
    dawn = np.exp(-((dx / unit / 0.62) ** 2) - (((v - hv) / (hv * 0.36)) ** 2))
    sky = mix(sky, np.broadcast_to(rgb("#e79c50"), sky.shape), glow * 0.42)
    sky = mix(sky, np.broadcast_to(rgb("#ffc56f"), sky.shape), dawn * 0.9)
    billow = noise(rng, width, height, 4 * aspect, 9)
    heap = np.exp(-(((u - lx) * aspect / 0.62) ** 2) - (((v - ly * 0.92) / (0.30 * hv / 0.47)) ** 2))
    left = np.exp(-(((u - 0.12) / 0.4) ** 2) - (((v - hv * 0.66) / (hv * 0.24)) ** 2)) * 0.55
    density = smooth((billow + 0.34 * heap + 0.2 * left - 0.56) / 0.17)
    density *= 1 - smooth((v / hv - 0.66) / 0.24)
    shadow = ramp(v / hv, [(0, "#12293d"), (0.6, "#234a60"), (1, "#8a7a6c")])
    lifted = np.roll(billow, 7 * SCALE, axis=0) - np.roll(billow, -7 * SCALE, axis=0)
    rim = smooth(0.5 - lifted * 6) * density * (1 - density) * 4
    sky = mix(sky, shadow, density * 0.88)
    sky = mix(sky, np.broadcast_to(rgb("#ffe0a0"), sky.shape), rim * np.exp(-reach / 0.5))
    sky = mix(sky, np.broadcast_to(rgb("#f3b878"), sky.shape), rim * 0.25)
    halo = np.exp(-((reach / (0.17 if aspect > 1 else 0.36)) ** 2))
    sky = mix(sky, np.broadcast_to(rgb("#14283b"), sky.shape), halo * (0.55 if aspect > 1 else 0.85))

    overhead = smooth((0.13 - v) / 0.09)
    sky = mix(sky, sky * rgb("#4a6478"), overhead * 0.92)

    angle = np.arctan2(dx, -dy)
    level = smooth((reach - 0.42) / 0.35)
    angle = np.where(np.cos(angle) < 0, angle + np.pi, angle)
    angle = (angle + np.pi / 2) % np.pi - np.pi / 2
    angle = angle * (1 - level) + (billow - 0.5) * 1.1 * level
    length = np.full((height, width), 17.0)
    colour = sky

    column = np.exp(-(((u - lx) * aspect / 0.10) ** 2))
    for index, (rise, across, base, far, near) in enumerate(
        (
            (0.135, 3.0, 0.004, "#5d8799", "#b99f84"),
            (0.085, 4.2, 0.012, "#355f73", "#6f8077"),
            (0.05, 5.5, 0.022, "#264f5c", "#55695d"),
        )
    ):
        ridge = noise(rng, width, 2, across * max(1, aspect), 1, 5)[0]
        ridge = (ridge - ridge.min()) / (np.ptp(ridge) or 1)
        lift = rise * min(hv / 0.47, aspect * 1.5) * (0.25 + 0.75 * ridge) * (1.12 - 0.5 * np.exp(-(((u[0] - lx) / 0.2) ** 2)))
        top = hv + base - lift
        inside = v > top[None, :]
        depth = np.clip((v - top[None, :]) / (rise + 0.02), 0, 1)
        slope = np.gradient(top) * width / aspect
        facing = np.clip(0.5 - slope[None, :] * np.sign(lx - u) * -0.9, 0, 1)
        warm = np.exp(-(((u - lx) * aspect / 0.5) ** 2))
        body = mix(np.broadcast_to(rgb(far), sky.shape), np.broadcast_to(rgb(near), sky.shape), depth * 0.8)
        body = mix(body, np.broadcast_to(rgb("#f0b36f"), sky.shape), warm * facing * (0.5 - index * 0.1))
        body = mix(body, body * 0.72, (1 - facing) * 0.7)
        colour = np.where(inside[..., None], body, colour)
        tilt = np.arctan(slope)[None, :] + 0.25 * np.sign(slope)[None, :]
        angle = np.where(inside, np.broadcast_to(tilt, angle.shape), angle)
        length = np.where(inside, 12.0, length)

    if aspect > 1:
        dusk = smooth((0.62 - u) / 0.34) * np.exp(-(((v - 0.385) / 0.10) ** 2))
        colour = mix(colour, colour * rgb("#3f6076"), dusk * 0.8)

    span = 1 - hv
    water_top = hv + 0.020
    water = v > water_top
    depth = (v - water_top) / span
    ripple = noise(rng, width, height, 5 * aspect, 90, 3)
    lake = ramp(depth, [(0, "#e2bb88"), (0.07, "#8ba7a5"), (0.2, "#3f7386"), (0.5, "#1d4a5f")])
    lake = mix(lake, np.broadcast_to(rgb("#ffd879"), lake.shape), column * smooth((ripple - 0.40) / 0.16) * 0.95)
    lake = mix(lake, lake * 0.72, smooth((0.47 - ripple) / 0.1) * 0.7)
    colour = np.where(water[..., None], lake, colour)
    angle = np.where(water, 0.0, angle)
    length = np.where(water, 22.0, length)

    roll = noise(rng, width, 2, 2.4 * aspect, 1, 3)[0]
    bank = hv + span * (0.135 + 0.10 * (roll - 0.5) * 2 - 0.05 * smooth((u[0] - 0.72) / 0.28) - 0.07 * smooth((0.42 - u[0]) / 0.4))
    turf = noise(rng, width, height, 9 * aspect, 22)
    land = v > bank[None, :]
    depth = np.clip((v - bank[None, :]) / (1 - bank[None, :]), 0, 1)
    meadow = ramp(depth, [(0, "#8a9a58"), (0.08, "#5b8455"), (0.3, "#2f6350"), (0.7, "#1b4440"), (1, "#123236")])
    pool = np.exp(-(((u - lx) * aspect / 0.46) ** 2) - ((depth / 0.42) ** 2))
    meadow = mix(meadow, np.broadcast_to(rgb("#e9bd58"), meadow.shape), pool * smooth((turf - 0.36) / 0.3) * 0.62)
    meadow = mix(meadow, meadow * 0.66, smooth((0.5 - turf) / 0.16) * 0.75)
    colour = np.where(land[..., None], meadow, colour)
    angle = np.where(land, (turf - 0.5) * 1.6 + 0.08, angle)
    length = np.where(land, 13.0, length)
    return colour, angle, length, bank, land


def paint(frame: Frame, rng):
    colour, angle, length, bank, land = field(frame, rng)
    height, width = angle.shape
    canvas = Image.fromarray((np.clip(colour, 0, 1) * 255).astype(np.uint8))
    draw = ImageDraw.Draw(canvas)
    area = width * height
    for size, share, jitter in ((2.3, 1.5, 0.050), (1.35, 1.9, 0.060), (0.75, 1.3, 0.060)):
        dab = 17 * SCALE * size * 5.5 * SCALE * size
        count = int(area / dab * share * 2.2)
        xs, ys = rng.integers(0, width, count), rng.integers(0, height, count)
        tones = rng.normal(0, jitter, count)
        tints = rng.normal(0, jitter * 0.35, (count, 3))
        for x, y, tone, tint in zip(xs, ys, tones, tints):
            half = length[y, x] * SCALE * size * 0.5 * (0.7 + 0.6 * abs(tone) / jitter)
            thick = 2.3 * SCALE * size
            a = angle[y, x] + tone
            c, s = math.cos(a), math.sin(a)
            shape = [
                (x + px * half * c - py * thick * s, y + px * half * s + py * thick * c)
                for px, py in ((-1, -0.2), (-0.75, -0.8), (0.6, -1), (1, -0.1), (0.7, 0.9), (-0.8, 0.8))
            ]
            pick = colour[y, x] * (1 + tone * 1.5) + tint
            draw.polygon(shape, fill=tuple((np.clip(pick, 0, 1) * 255).astype(int)))
    small = canvas.resize(frame.size, Image.BOX)
    grass(frame, small, rng, bank[::SCALE], colour[::SCALE, ::SCALE])
    machines(frame, small)
    return small


def grass(frame: Frame, image: Image.Image, rng, bank, colour):
    width, height = image.size
    draw = ImageDraw.Draw(image)
    lx = frame.light[0]
    for _ in range(int(width * height / 260)):
        x = int(rng.integers(0, width))
        top = bank[x] * height + 5
        y = int(top + (height - top) * rng.random() ** 0.8)
        near = (y - top) / max(1, height - top)
        if rng.random() > 0.35 + near:
            continue
        blade = int(2 + near * 9 * rng.random() + 1)
        lit = math.exp(-(((x / width - lx) / 0.3) ** 2)) * (1 - near)
        base = colour[min(height - 1, y), x]
        tip = base * (0.62 if rng.random() < 0.55 else 1.35) + lit * np.array([0.32, 0.22, 0.03])
        lean = int(rng.integers(-1, 2))
        fill = tuple((np.clip(tip, 0, 1) * 255).astype(int))
        draw.line((x, y, x, y - blade // 2), fill=fill)
        draw.line((x + lean, y - blade // 2 - 1, x + lean, y - blade), fill=fill)
        if rng.random() < 0.035:
            image.putpixel((max(0, min(width - 1, x + lean)), max(0, y - blade - 1)), (255, 214, 84))


def machines(frame: Frame, image: Image.Image):
    width, height = image.size
    for name, u, v, zoom in frame.machines:
        rows = SPRITES[name].split()
        columns = len(rows[0])
        x0, y0 = round(u * width - columns * zoom / 2), round(v * height - len(rows) * zoom)
        pixels = np.asarray(image).astype(float) / 255
        yy, xx = np.mgrid[0:height, 0:width]
        spread = columns * zoom
        spill = np.exp(
            -(((xx - u * width) / (spread * 0.8)) ** 2) - (((yy - v * height) / (spread * 0.32)) ** 2)
        ) * (yy > v * height - 2)
        pixels = pixels + spill[..., None] * np.array([0.10, 0.34, 0.33]) * 0.8
        shade = np.exp(-(((xx - u * width) / (spread * 0.55)) ** 2) - (((yy - v * height) / 2.2) ** 2))
        pixels *= 1 - 0.55 * shade[..., None]
        image.paste(Image.fromarray((np.clip(pixels, 0, 1) * 255).astype(np.uint8)))
        draw = ImageDraw.Draw(image)
        for j, row in enumerate(rows):
            for i, cell in enumerate(row):
                if cell != ".":
                    x, y = x0 + i * zoom, y0 + j * zoom
                    draw.rectangle((x, y, x + zoom - 1, y + zoom - 1), fill=SPRITE_COLOURS[cell])


for frame in FRAMES:
    target = OUT / f"{frame.name}.webp"
    paint(frame, np.random.default_rng(7)).save(target, quality=86, method=6)
    print(target.name, frame.size, target.stat().st_size)
