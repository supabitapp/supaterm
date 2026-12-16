"use strict";
// The floating B: engine.js draws it in one of the icon's four states. Markup: .floating-b with
// data-state, data-intro="off" and data-loops (settle after that many loops), holding canvas.fb-aura
// and canvas.fb-b. A classic script after engine.js, so the opener's cover goes up before the page
// paints; while it plays, html[data-intro] holds the page's entrances.
(() => {
  const el = document.querySelector(".floating-b");
  if (!el) return;

  const STATES = {
    idle: { mo: "still", du: 2.4 },
    thinking: { mo: "strike", du: 1.9 },
    working: { mo: "lens", du: 1.5 },
    error: { mo: "errglitch", du: 2.4 },
  };
  const state = STATES[el.dataset.state] ? el.dataset.state : "thinking";
  // B as decided in round 08: the icon's dithered pixels, with the state's motion.
  const settings = {
    sys: "dither",
    form: "pixels",
    w: 419.1,
    h: 767.1,
    wt: 150,
    n: 2,
    dg: 0.3,
    sl: 0,
    ro: 0,
    wr: 0.5,
    sw: 0,
    cap: 1,
    fd: 0.95,
    fa: 0,
    an: 0,
    sp: 26,
    am: 0.8,
    cell: 13,
    fill: 0.903448275862069,
    rnd: 0,
    edge: 0.2,
    grain: 0,
    fx: 1,
    ...STATES[state],
  };
  const err = state === "error";
  const ink = err ? "#FF4640" : "#f2f2f0",
    acc = err ? "#FFC9C2" : "#ffd84a",
    look = err ? "white" : "gold";

  // B's size in its canvas, as a share of the frame engine.js draws in.
  const SCALE = ((564 / 1024) * (1000 / settings.h) * 1.25) / 1.6;
  const canvas = el.querySelector(".fb-b");
  const ctx = canvas.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let moving = !reduce && settings.mo !== "still";
  // Loops left before B settles and the page stops repainting (the 404 glitches three times).
  let loopsLeft = Number(el.dataset.loops) || Infinity;
  let phase = 0,
    last = performance.now(),
    visible = true;
  // The opening zoom (see intro() below). Its cover goes up now, before the rest of the page paints.
  let introOn = !reduce && el.dataset.intro !== "off";
  if (!introOn) document.documentElement.removeAttribute("data-intro");
  const cover = introOn ? document.createElement("canvas") : null;
  if (cover) {
    Object.assign(cover.style, {
      position: "fixed",
      inset: "0",
      width: "100vw",
      height: "100vh",
      zIndex: "2147483647",
      pointerEvents: "none",
    });
    document.body.append(cover);
  }

  function size() {
    const px = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
    if (canvas.width !== px) canvas.width = canvas.height = px;
    return px;
  }
  // How much the strike swells the bloom: it follows the strike's front (engine.js crosses B
  // between T .06 and .34; the rest of the loop is twinkles).
  const sm = (t) => {
    t = Math.min(1, Math.max(0, t));
    return t * t * (3 - 2 * t);
  };
  function swell(T) {
    if (settings.mo !== "strike" || reduce) return 1;
    const p = sm((T - 0.06) / 0.28),
      after = Math.max(0, T - 0.34),
      env = sm(T / 0.06);
    const side = 0.95 * env * Math.exp(-after / 0.18);
    const bottom = env * sm((p - 0.45) / 0.5) * Math.exp(-after / 0.3);
    return 1 + 0.7 * side + 0.35 * bottom;
  }
  // A bloom from B's solid silhouette, blurred four times at doubling radii and summed so the light
  // falls off with no knee. Drawn additively onto black and screened onto the page, so it has no
  // alpha banding; a faint fixed grain breaks up the 8-bit steps that remain.
  const auraC = el.querySelector(".fb-aura");
  const actx = auraC.getContext("2d");
  const hotC = document.createElement("canvas"),
    warmC = document.createElement("canvas");
  const AURA_SCALE = ((564 / 1024) * (1000 / settings.h) * 1.25) / 2.4;
  // [blur as a share of B's height, strength, colour]. Wider layers are kept strong: a blur spreads
  // the same light over more area, so it already reads fainter.
  const BLOOM = [
    [0.03, 0.4, "hot"],
    [0.08, 0.55, "hot"],
    [0.18, 0.75, "warm"],
    [0.38, 0.85, "warm"],
  ];
  // Error's reds stay deep: a pale salmon, stacked four times, read as orange.
  const HOT = err ? "#FF4433" : "#FFDD8C",
    WARM = err ? "#C8140A" : "#FF9500";
  let grain = null;
  function grainPattern() {
    if (grain) return grain;
    const n = document.createElement("canvas");
    n.width = n.height = 128;
    const g = n.getContext("2d"),
      im = g.createImageData(128, 128);
    for (let i = 0; i < im.data.length; i += 4) {
      const v = 128 + Math.round((Math.random() - 0.5) * 22);
      im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
      im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    return (grain = actx.createPattern(n, "repeat"));
  }
  function aura(prims, gain) {
    const px = Math.round(auraC.clientWidth); // soft anyway: CSS resolution is plenty, and cheap
    if (!px) return;
    if (auraC.width !== px) auraC.width = auraC.height = px;
    actx.globalCompositeOperation = "source-over";
    actx.filter = "none";
    actx.globalAlpha = 1;
    actx.fillStyle = "#000";
    actx.fillRect(0, 0, px, px);
    const q = Math.ceil(px / 2);
    for (const [c, col] of [
      [hotC, HOT],
      [warmC, WARM],
    ]) {
      if (c.width !== q) c.width = c.height = q;
      const g = c.getContext("2d");
      g.clearRect(0, 0, q, q);
      solid(g, q, prims, AURA_SCALE, col);
    }
    const h = (settings.h * AURA_SCALE * px) / 1000; // B's height on this canvas, in px
    actx.globalCompositeOperation = "lighter";
    for (const [r, a, which] of BLOOM) {
      actx.filter = `blur(${(r * h).toFixed(1)}px)`;
      actx.globalAlpha = Math.min(1, a * gain);
      actx.drawImage(which === "hot" ? hotC : warmC, 0, 0, px, px);
    }
    actx.filter = "none";
    actx.globalAlpha = 0.5;
    actx.globalCompositeOperation = "overlay";
    actx.fillStyle = grainPattern();
    actx.fillRect(0, 0, px, px);
    actx.globalAlpha = 1;
    actx.globalCompositeOperation = "source-over";
  }
  // B's squares from engine.js, each grown to its whole cell so the gaps close.
  function solid(g, size, prims, scale, col) {
    const k = (size / 1000) * scale;
    g.save();
    g.translate(size / 2, size / 2);
    g.scale(k, k);
    g.rotate(prims.an || 0);
    g.translate(-500, -500);
    g.fillStyle = col;
    for (const p of prims) if (p.t === "r") g.fillRect(p.x - 0.7, p.y - 0.7, p.w + 1.4, p.h + 1.4);
    g.restore();
  }
  // B's squares in the gold look's gradient and pulse colour, as engine.paintGlow's last step.
  function paintB(g, size, prims, scale) {
    const L = GLOWS[look];
    if (err || !L || !L.grad) return paint(g, size, prims, ink, acc, scale);
    const [x0, y0, x1, y1] = glowBox(settings),
      base = g.createLinearGradient(x0, y0, x1, y1);
    base.addColorStop(0, "#FFEF75");
    base.addColorStop(0.5725, "#FFD700");
    base.addColorStop(1, "#FFC500");
    return paint(g, size, prims, L.ink, L.pulse, scale, base);
  }
  function draw() {
    const px = size();
    if (!px) return; // hidden (display: none): nothing to draw, and a 0-size canvas can't be drawn from
    ctx.clearRect(0, 0, px, px);
    const prims = mark(settings, moving ? phase : null);
    aura(prims, swell(phase));
    paintB(ctx, px, prims, SCALE);
  }
  function frame(now) {
    if (visible && moving && !introOn) {
      const step = Math.min(100, now - last) / (settings.du * 1000);
      loopsLeft -= step;
      if (loopsLeft <= 0) {
        // Settled: B at rest, and its float stops too.
        moving = false;
        el.classList.add("is-settled");
      } else phase = (phase + step) % 1;
      draw();
    }
    last = now;
    if (moving) requestAnimationFrame(frame);
  }
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(el);
  addEventListener("resize", draw);
  draw();
  if (moving) requestAnimationFrame(frame);
  if (cover) intro();

  // Opening zoom: from a few big pixels of B's head it pulls back on a log scale while the rest of
  // B's pixels pop in, landing exactly on the hero's B mid-strike; the live B takes over from that
  // phase. The page's background comes in over the second half, and its entrances play from the
  // landing.
  function intro() {
    const { x: X0, y: Y0, p: P, s: S } = PIX;
    const AI = 24,
      AJ = 4; // the pixel the zoom centres on: B's head
    const ax = X0 + P * AI + S / 2,
      ay = Y0 + P * AJ + S / 2;
    const bg = getComputedStyle(document.body).backgroundColor || "#16181d";
    // The hero's own glow (index.astro .hero: an ellipse min(90vw, 640px) x 360px at 50% 330px).
    const heroEl = document.querySelector(".hero"),
      glowCol = heroEl && getComputedStyle(heroEl).getPropertyValue("--accent-surface").trim();
    function backdrop(W, H) {
      cx.fillStyle = bg;
      cx.fillRect(0, 0, W, H);
      if (!heroEl || !glowCol) return;
      const top = heroEl.getBoundingClientRect().top,
        rx = Math.min(0.9 * W, 640),
        ry = 360;
      cx.save();
      cx.translate(W / 2, top + 330);
      cx.scale(rx / ry, 1);
      const g = cx.createRadialGradient(0, 0, 0, 0, 0, ry);
      g.addColorStop(0, glowCol);
      g.addColorStop(1, "transparent");
      cx.fillStyle = g;
      cx.fillRect(-W, -H, 2 * W, 2 * H);
      cx.restore();
    }
    const HOLD = 0.06,
      ZOOM = 0.75,
      HAND = 0.12; // seconds
    const LAND = HOLD + ZOOM;
    // The strike's loop position at the landing: its front (T .06 to .34) is two-thirds down B.
    const T_LAND = 0.25;
    const loopT = (t) => T_LAND + (t - LAND) / settings.du; // < 0 before the loop starts: B still
    const cx = cover.getContext("2d");
    // Quick start, hard brake (quintic out), with a short ease in so the first frame doesn't jump.
    const curve = (u) => (1 - Math.pow(1 - u, 5)) * (0.75 + 0.25 * sm(u / 0.08));
    // The bloom, the same one the hero draws (BLOOM, HOT, WARM), at the zoom's scale: rendered at
    // 1/GQ of the screen, where even the close-up's huge blurs are cheap, then scaled up smooth.
    const GQ = 8,
      mk = () => document.createElement("canvas");
    const glow = mk(),
      hotZ = mk(),
      warmZ = mk();
    // The glow's radius grows slower than the zoom (as GROW power of it), so close up each giant pixel
    // gets its own halo with dark between, rather than B's whole glow washing the screen flat.
    const GROW = 0.3;
    // e: the zoom's progress. Close up the source is the true squares, gaps open, and the glow is
    // dimmer; by the landing it is the hero's own (gaps closed, full strength, swelling with the strike).
    function bloom(W, H, prims, px, py, s, a, kEnd, e, gain) {
      const rs = settings.h * kEnd * Math.pow(s / kEnd, GROW); // B's height, for the glow, in screen px
      const grow = 0.7 * e;
      a *= 0.3 + 0.7 * e;
      const gw = Math.ceil(W / GQ),
        gh = Math.ceil(H / GQ);
      for (const c of [glow, hotZ, warmZ])
        if (c.width !== gw || c.height !== gh) {
          c.width = gw;
          c.height = gh;
        }
      for (const [c, col] of [
        [hotZ, HOT],
        [warmZ, WARM],
      ]) {
        const g = c.getContext("2d");
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, gw, gh);
        g.setTransform(s / GQ, 0, 0, s / GQ, (px - ax * s) / GQ, (py - ay * s) / GQ);
        g.fillStyle = col;
        g.beginPath();
        for (const q of prims)
          if (q.t === "r") g.rect(q.x - grow, q.y - grow, q.w + 2 * grow, q.h + 2 * grow);
        g.fill();
      }
      const gc = glow.getContext("2d");
      gc.globalCompositeOperation = "source-over";
      gc.filter = "none";
      gc.globalAlpha = 1;
      gc.clearRect(0, 0, gw, gh);
      gc.globalCompositeOperation = "lighter";
      for (const [r, al, which] of BLOOM) {
        gc.filter = `blur(${((r * rs) / GQ).toFixed(1)}px)`;
        gc.globalAlpha = Math.min(1, al * gain);
        gc.drawImage(which === "hot" ? hotZ : warmZ, 0, 0);
      }
      gc.filter = "none";
      cx.save();
      cx.globalCompositeOperation = "lighter";
      cx.globalAlpha = a;
      cx.imageSmoothingQuality = "high";
      cx.drawImage(glow, 0, 0, W, H);
      cx.restore();
    }
    const t0 = performance.now();
    // The bolt fills in as the camera pulls back, in dither order (a 4x4 Bayer rank per square, so
    // the fill is even, not random clumps). It opens with a quarter of B's squares, and each one pops
    // in from nothing with a little overshoot; the last land as the zoom brakes. The square it
    // starts on is always there.
    const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const backOut = (a) => 1 + 2.4 * Math.pow(a - 1, 3) + 1.4 * Math.pow(a - 1, 2);
    function arrive(prims, u) {
      const fill = 0.25 + 0.75 * sm(u / 0.55),
        POP = 0.12; // share of squares in, and each pop's width
      const out = prims.map((p) => {
        if (p.t !== "r") return p;
        const i = Math.round((p.x - X0) / P),
          j = Math.round((p.y - Y0) / P);
        if (i === AI && j === AJ) return p;
        const r = (BAYER[(j & 3) * 4 + (i & 3)] + 0.5) / 16;
        const a = Math.min(1, Math.max(0, (fill - r * (1 - POP)) / POP));
        if (a >= 1) return p;
        const k = Math.max(0, backOut(a)),
          cx0 = p.x + p.w / 2,
          cy0 = p.y + p.h / 2;
        return { ...p, x: cx0 - (p.w * k) / 2, y: cy0 - (p.h * k) / 2, w: p.w * k, h: p.h * k };
      });
      out.an = prims.an;
      return out;
    }
    function target() {
      // Where the hero draws B: its canvas's centre and px per frame unit (as engine.paint maps it).
      const r = canvas.getBoundingClientRect();
      const k = (r.width / 1000) * SCALE;
      return {
        x: r.left + r.width / 2 + (ax - 500) * k,
        y: r.top + r.height / 2 + (ay - 500) * k,
        k,
      };
    }
    let landed = false;
    function land(t) {
      // The live B runs on from the strike's phase right now; the page plays its entrances.
      landed = true;
      introOn = false;
      phase = ((loopT(t) % 1) + 1) % 1;
      last = performance.now();
      document.documentElement.removeAttribute("data-intro");
    }
    function tick(now) {
      const W = innerWidth,
        H = innerHeight,
        dpr = Math.min(2, devicePixelRatio || 1);
      if (cover.width !== Math.round(W * dpr)) {
        cover.width = Math.round(W * dpr);
        cover.height = Math.round(H * dpr);
      }
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx.clearRect(0, 0, W, H);
      const t = (now - t0) / 1000;
      if (!landed && t >= LAND) land(t);
      const end = target();
      const u = Math.min(1, Math.max(0, (t - HOLD) / ZOOM)),
        e = curve(u);
      // The page's background comes into view over the zoom's second half.
      const bgA = 1 - sm((u - 0.45) / 0.5);
      const fade = t > LAND ? 1 - (t - LAND) / HAND : 1;
      if (fade <= 0) return cover.remove();
      cx.globalAlpha = bgA;
      backdrop(W, H);
      cx.globalAlpha = 1;
      // Log-scale zoom: it opens with about 3.5 pixels across the screen's short side; the anchor
      // glides from the screen's centre to its place in the hero.
      const s0 = Math.min(W, H) / (3.5 * P),
        s = s0 * Math.pow(end.k / s0, e);
      const px = W / 2 + (end.x - W / 2) * e,
        py = H / 2 + (end.y - H / 2) * e;
      // The engine's pixels at this moment of the state's loop (after landing, the live phase).
      const T = landed ? phase : loopT(t);
      const live = moving && T >= 0;
      const prims = arrive(mark(settings, live ? T : null), u);
      if (bgA > 0) bloom(W, H, prims, px, py, s, bgA * fade, end.k, e, live ? swell(T) : 1);
      // engine.paint maps frame f to size/2 + (f - 500) * size/1000 * scale: with size 1000 and scale s,
      // shift so the anchor lands on (px, py).
      cx.save();
      cx.globalAlpha = Math.max(0, fade);
      cx.translate(px - ax * s + 500 * s - 500, py - ay * s + 500 * s - 500);
      paintB(cx, 1000, prims, s);
      cx.restore();
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
})();
