/* Flames for the site name.

   The small button at the bottom right of every page sets the name in the banner on fire, like a
   late-1990s dark fantasy game logo: black letters edged in glowing gold, the first and last
   letters of each word large, and a tongue of flame rising from each letter. The choice is kept
   in this browser's local storage, so the name stays lit on every page until the button is
   pressed again; a short script in base.njk applies it before the page is drawn.

   The fire is the classic demo effect. Every step, each cell takes the average heat of the cells
   beneath it, less a little cooling, so heat rises from the tops of the letters and breaks into
   flames. Each letter burns hottest at its middle, which gives it its own tongue of flame. The
   fire is drawn on a small canvas behind the lettering, and the browser smooths it up to size.
   With reduced motion on, the fire is drawn once and holds still. */
(() => {
  "use strict";

  const KEY = "flames";
  // CSS pixels per fire cell: finer on sharp screens. Timing and the cooling pattern scale with it,
  // so the flames rise 80 CSS pixels a second and look the same either way.
  const CELL = window.devicePixelRatio >= 2 ? 1 : 2;
  const STEP_MS = 12.5 * CELL;
  const COOLING_ROWS = 192 / CELL; // the cooling pattern repeats only after this many steps
  const WANDER = 0.2 * Math.sqrt(CELL / 2); // how far a column's fuel moves each step
  const PULL = 0.05 * (CELL / 2); // how fast it returns to the usual level
  const LETTER_WANDER = 0.12 * Math.sqrt(CELL / 2); // the same for each letter's strength
  const LETTER_PULL = 0.03 * (CELL / 2);
  const SWAY = 0.1 * Math.sqrt(CELL / 2); // how far the middle of a letter's flame drifts each step
  const TOP_BAND = 0.35; // the part of each letter, from its top, that feeds the fire
  const SMALL = 0.9; // how hard the small letters burn, next to the large ones
  const EDGE = 0.15; // how hard a letter burns at its sides, next to its middle
  const NARROW = 0.75; // the width of a letter's flame, next to the width of the letter
  const BOOST = 1.6; // the most a letter with a narrow head is heated up, to match the others
  const HOTTEST = 400; // the most heat a seed can hold; the palette tops out at 255
  const OPEN = 0.1; // a head with less ink than this at its middle, next to its densest part, is open (an M)
  const FONT_WAIT = 3000; // how long a first click waits for the lit name's font, in ms
  const DRIFT = 0.6; // the most the heat moves sideways per step, in cells
  const HALF_PI = Math.PI / 2;

  const root = document.documentElement;
  const theme = document.querySelector('meta[name="theme-color"]');
  const button = document.querySelector(".flame-toggle");
  const banner = document.querySelector(".banner");
  const site = banner && banner.querySelector(".site-name");
  const lettering = site && site.querySelector(".chrome");
  const word = lettering && lettering.querySelector(".chrome-text");
  if (!button || !word || !window.requestAnimationFrame) return;

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  const saved = () => {
    try {
      return localStorage.getItem(KEY) === "on";
    } catch (e) {
      return false;
    }
  };

  const save = (on) => {
    try {
      if (on) localStorage.setItem(KEY, "on");
      else localStorage.removeItem(KEY);
    } catch (e) {
      // Storage is blocked, so the setting lasts only until the next page.
    }
  };

  // Heat (0 to 255) to color: clear when cool, then deep red, orange, yellow and pale yellow. The
  // edge from clear to red is short, so the flames have crisp outlines rather than a red haze.
  const STOPS = [
    [0, 0, 0, 0, 0],
    [45, 140, 15, 0, 0],
    [70, 205, 45, 0, 0.9],
    [95, 240, 90, 0, 1],
    [125, 255, 140, 10, 1],
    [160, 255, 195, 40, 1],
    [200, 255, 235, 120, 1],
    [255, 255, 252, 220, 1],
  ];
  // Packed as one 32-bit word per color, in the canvas's own byte order, so painting is one write per pixel.
  const palette = new Uint32Array(256);
  const paletteBytes = new Uint8Array(palette.buffer);
  for (let h = 0, s = 0; h < 256; h++) {
    while (h > STOPS[s + 1][0]) s++;
    const a = STOPS[s];
    const b = STOPS[s + 1];
    const t = (h - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 4; c++) paletteBytes[h * 4 + c] = (a[c + 1] + (b[c + 1] - a[c + 1]) * t) * (c === 3 ? 255 : 1);
  }

  let canvas = null;
  let ctx = null;
  let image = null;
  let pixels = null; // the image's pixels, one 32-bit word each
  let W = 0;
  let H = 0;
  // The part of the canvas the fire can reach: columns X0 to X1 and rows 0 to Y1. Fire only rises,
  // so nothing burns below the letters, and it spreads only a little to either side of them.
  let X0 = 0;
  let X1 = -1;
  let Y1 = 0;
  let room = 0; // rows between the top of the letters and the top of the canvas
  let heat = null;
  let spare = null;
  let cooling = null;
  let driftCell = null; // the sideways drift, split into whole cells (-1 or 0)
  let driftPart = null; // and the fraction of a cell beyond that
  let seeded = new Uint8Array(0); // columns that have seeds
  let seeds = new Int32Array(0);
  let letters = []; // each letter's columns and how its flame is burning
  let env = new Float32Array(0); // how hard each column burns, from its letter's flame
  let fuel = new Float32Array(0); // a little wander on top of that, per column
  let built = ""; // the layout the fire was built for
  let dirty = false; // the layout changed while the fire was running
  let lit = false; // the name is on fire
  let wanted = false; // what the button shows: the visitor's latest choice, which may wait on the font
  let asked = 0; // counts changes, so a late font can't light the name after it's been put out
  let burning = false; // fire on screen
  let inView = true;
  let frame = 0;
  let last = 0;
  let tick = 0;
  let age = 0; // steps since the fire caught

  const layout = () =>
    [banner.clientWidth, site.offsetTop, site.offsetHeight, lettering.offsetLeft, lettering.offsetWidth, lettering.offsetHeight].join(" ");

  // Box blur with wrap-around, along x or y, kept as a running sum so its cost doesn't grow with r.
  function blur(src, dst, w, h, alongX, r) {
    const len = alongX ? w : h;
    const lines = alongX ? h : w;
    const stride = alongX ? 1 : w;
    const jump = alongX ? w : 1;
    const n = 2 * r + 1;
    if (n > len) {
      dst.set(src);
      return;
    }
    for (let line = 0; line < lines; line++) {
      const base = line * jump;
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[base + ((k + len) % len) * stride];
      for (let i = 0; i < len; i++) {
        dst[base + i * stride] = s / n;
        let out = i - r;
        if (out < 0) out += len;
        let into = i + r + 1;
        if (into >= len) into -= len;
        s += src[base + into * stride] - src[base + out * stride];
      }
    }
  }

  // Random cooling, so the heat breaks into tongues of flame. Its patches are narrow across and
  // long upward, so each one cuts a gap that lasts a moment. Cubing the noise leaves most of the
  // fire cooling gently and a few patches cooling fast. It wraps at the edges so it can scroll up
  // with the heat.
  function noise(w, h, mean) {
    let a = new Float32Array(w * h);
    let b = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = Math.random();
    for (let pass = 0; pass < 2; pass++) {
      blur(a, b, w, h, true, 2 / CELL);
      [a, b] = [b, a];
    }
    for (let pass = 0; pass < 3; pass++) {
      blur(a, b, w, h, false, 6 / CELL);
      [a, b] = [b, a];
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < a.length; i++) {
      if (a[i] < lo) lo = a[i];
      if (a[i] > hi) hi = a[i];
    }
    const span = hi - lo || 1;
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const n = (a[i] - lo) / span;
      a[i] = n * n * n;
      sum += a[i];
    }
    const scale = (0.8 * mean * a.length) / (sum || 1);
    for (let i = 0; i < a.length; i++) a[i] = 0.2 * mean + a[i] * scale;
    return a;
  }

  // A sideways drift for the rising heat, up to DRIFT cells per step, that varies smoothly across
  // the fire and up it, so each flame leans and sways on its own. It wraps at the edges, like the
  // cooling. Stored as whole cells and a fraction, so each step needs no rounding.
  function drifts(w, h) {
    let a = new Float32Array(w * h);
    let b = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = Math.random();
    for (let pass = 0; pass < 3; pass++) {
      blur(a, b, w, h, true, 8 / CELL);
      [a, b] = [b, a];
      blur(a, b, w, h, false, 8 / CELL);
      [a, b] = [b, a];
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < a.length; i++) {
      if (a[i] < lo) lo = a[i];
      if (a[i] > hi) hi = a[i];
    }
    const span = hi - lo || 1;
    driftCell = new Int8Array(w * h);
    driftPart = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) {
      const d = (((a[i] - lo) / span) * 2 - 1) * DRIFT;
      const whole = Math.floor(d);
      driftCell[i] = whole;
      driftPart[i] = d - whole;
    }
  }

  // Sizes the fire to the banner, down to the foot of the name, and marks the top of each letter as
  // the fire's source. Each letter is drawn on its own, in its own font and size, where its text
  // sits on the page; the letters between the first and last of each word are smaller.
  function build() {
    built = layout();
    age = 0;
    const style = getComputedStyle(word);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const full = parseFloat(style.fontSize);
    if (document.fonts && !document.fonts.check(font)) {
      document.fonts.load(font).then(() => {
        built = "";
        relayout();
      }, () => {});
    }

    // Positions are in CSS pixels from the banner's inner top left corner, where the canvas sits.
    const bannerBox = banner.getBoundingClientRect();
    const ox = bannerBox.left + banner.clientLeft;
    const oy = bannerBox.top + banner.clientTop;
    W = Math.max(4, Math.ceil(banner.clientWidth / CELL));
    H = Math.max(2, Math.ceil((site.getBoundingClientRect().bottom - oy) / CELL));

    // An empty marker sits on the baseline, which the smaller letters share.
    const mark = document.createElement("span");
    mark.style.cssText = "display:inline-block;width:0;height:0";
    word.append(mark);
    const baseline = mark.getBoundingClientRect().top - oy;
    mark.remove();

    const mask = document.createElement("canvas");
    mask.width = W;
    mask.height = H;
    const m = mask.getContext("2d", { willReadFrequently: true });
    m.setTransform(1 / CELL, 0, 0, 1 / CELL, 0, 0);
    m.fillStyle = "#000";

    const list = [];
    letters = [];
    seeded = new Uint8Array(W);
    let top = H;
    let bottom = 0;
    let left = W;
    let right = -1;
    const range = document.createRange();
    const walk = document.createTreeWalker(word, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const own = getComputedStyle(node.parentElement);
      const upper = own.textTransform === "uppercase";
      const size = parseFloat(own.fontSize);
      m.font = `${own.fontStyle} ${own.fontWeight} ${own.fontSize} ${own.fontFamily}`;
      let at = 0;
      for (const ch of node.data) {
        const from = at;
        at += ch.length;
        if (!ch.trim()) continue;
        const glyph = upper ? ch.toUpperCase() : ch;
        range.setStart(node, from);
        range.setEnd(node, at);
        const box = range.getBoundingClientRect();
        m.clearRect(0, 0, W * CELL, H * CELL);
        m.fillText(glyph, box.left - ox, baseline);
        const c0 = Math.max(0, Math.floor((box.left - ox) / CELL) - 8);
        const c1 = Math.min(W - 1, Math.ceil((box.right - ox) / CELL) + 8);
        if (c1 < c0) continue;
        const span = c1 - c0 + 1;
        const alpha = m.getImageData(c0, 0, span, H).data;
        let y0 = H;
        let y1 = -1;
        let lo = W;
        let hi = -1;
        for (let y = 0; y < H; y++) {
          for (let i = 0; i < span; i++) {
            if (alpha[(y * span + i) * 4 + 3] > 127) {
              if (y < y0) y0 = y;
              y1 = y;
              if (c0 + i < lo) lo = c0 + i;
              if (c0 + i > hi) hi = c0 + i;
            }
          }
        }
        if (y1 < 0) continue;
        // The top of the letter feeds the fire, so its flame rises from its head. The flame is
        // centered on the middle of the head's ink, counting the highest ink most. Only where a
        // head is open in the middle, like an M's, does the flame rise from its densest part,
        // always the leftmost, so the choice can't flip with the letter's exact position.
        const band = Math.max(y0, Math.min(y1 - 1, y0 + Math.round((y1 - y0 + 1) * TOP_BAND) - 1));
        const cols = hi - lo + 1;
        const ink = new Float32Array(cols);
        let weight = 0;
        let sum = 0;
        for (let y = y0; y <= band; y++) {
          for (let i = 0; i < span; i++) {
            if (alpha[(y * span + i) * 4 + 3] > 127) {
              const x = c0 + i;
              list.push(y * W + x);
              seeded[x] = 1;
              ink[x - lo] += band - y + 1;
              weight += band - y + 1;
              sum += (band - y + 1) * x;
            }
          }
        }
        top = Math.min(top, y0);
        bottom = Math.max(bottom, band);
        left = Math.min(left, lo);
        right = Math.max(right, hi);
        const half = Math.max(2, ((hi - lo) / 2 + 1) * NARROW);
        const reach = Math.max(1, Math.round(half * 0.3));
        const near = (c) => {
          let s = 0;
          for (let i = Math.max(0, c - reach), e = Math.min(cols - 1, c + reach); i <= e; i++) s += ink[i];
          return s;
        };
        let most = 0;
        for (let c = 0; c < cols; c++) most = Math.max(most, near(c));
        let center = weight ? sum / weight - lo : (cols - 1) / 2;
        if (near(Math.round(center)) < OPEN * most) {
          for (let c = 0; c < cols; c++) {
            if (near(c) >= 0.9 * most) {
              center = c;
              break;
            }
          }
        }
        const big = size >= full - 0.5;
        letters.push({ lo, hi, mid: lo + center, half, core: near(Math.round(center)), peak: big ? 1 : SMALL, boost: 1, fuel: 1, sway: 0 });
      }
    }
    seeds = Int32Array.from(list);

    // A narrow head loses heat quickly to the cold beside it, so its flame would be small. Letters
    // with less ink at their flame's center than most burn hotter, so every letter's flame is
    // about the same size.
    const cores = letters.map((g) => g.core).sort((a, b) => a - b);
    const typical = cores.length ? cores[cores.length >> 1] : 0;
    for (const g of letters) {
      g.boost = g.core > 0 ? Math.min(BOOST, Math.max(1, Math.sqrt(typical / g.core))) : 1;
    }

    // The fire's reach: from the top of the canvas down to the lowest seed, and as far to either
    // side of the letters as heat can spread while it rises through the room above them. Two
    // columns stay clear at each edge, for the drift.
    if (list.length) {
      room = top;
      Y1 = bottom;
      X0 = Math.max(2, left - room - 4);
      X1 = Math.min(W - 3, right + room + 4);
    } else {
      room = 0;
      Y1 = 0;
      X0 = 2;
      X1 = 1;
    }

    // The flames reach about as high as the room above the letters. Finer cells lose less heat
    // sideways, so they need a little more cooling to reach the same height.
    const span = Math.max(1, X1 - X0 + 1);
    cooling = noise(span, COOLING_ROWS, (CELL === 1 ? 150 : 120) / Math.max(4, room));
    drifts(span, COOLING_ROWS);

    canvas.width = W;
    canvas.height = H;
    canvas.style.width = `${W * CELL}px`;
    canvas.style.height = `${H * CELL}px`;
    image = ctx.createImageData(W, H);
    pixels = new Uint32Array(image.data.buffer);
    heat = new Float32Array(W * H);
    spare = new Float32Array(W * H);
    env = new Float32Array(W);
    fuel = new Float32Array(W).fill(1);
  }

  function rebuild() {
    if (heat && layout() === built) return false;
    build();
    return true;
  }

  // Cells outside the fire's reach are never written, so they stay cold in both buffers.
  function step() {
    const w = W;
    const src = heat;
    const dst = spare;
    const span = X1 - X0 + 1;
    for (let y = 0; y <= Y1; y++) {
      const row = y * w;
      const below = row + w;
      const below2 = y + 2 < H ? below + w : below;
      const cool = ((y + tick) % COOLING_ROWS) * span - X0;
      for (let x = X0; x <= X1; x++) {
        // The heat arriving here comes from below and a little to one side, between cells c and
        // c + 1, so the averaging is blended between the two.
        const k = cool + x;
        const c = x + driftCell[k];
        const f = driftPart[k];
        const v =
          ((1 - f) * (src[below + c - 1] + src[below2 + c]) + src[below + c] + src[below + c + 1] + f * (src[below + c + 2] + src[below2 + c + 1])) * 0.25 -
          cooling[k];
        dst[row + x] = v > 0 ? v : 0;
      }
    }
    if (lit) {
      // Each letter burns hottest at its flame's middle, which sways a little, and its strength
      // wanders, so every letter has its own tongue of flame that rises and falls. Scaled so the
      // hottest part of the letter's head burns at full strength.
      for (const g of letters) {
        let f = g.fuel + (Math.random() - 0.5) * LETTER_WANDER;
        f += (1 - f) * LETTER_PULL;
        g.fuel = f < 0.75 ? 0.75 : f > 1.15 ? 1.15 : f;
        let s = g.sway + (Math.random() - 0.5) * SWAY;
        s -= s * LETTER_PULL;
        g.sway = s < -0.3 ? -0.3 : s > 0.3 ? 0.3 : s;
        const mid = g.mid + g.sway * g.half;
        let most = 0;
        for (let x = g.lo; x <= g.hi; x++) {
          const d = (x - mid) / g.half;
          const c = d > -1 && d < 1 ? Math.cos(d * HALF_PI) : 0;
          const e = EDGE + (1 - EDGE) * c * c;
          env[x] = e;
          if (seeded[x] && e > most) most = e;
        }
        const scale = most ? (g.peak * g.fuel * g.boost) / most : 0;
        for (let x = g.lo; x <= g.hi; x++) env[x] *= scale;
      }
      // Each column's fuel wanders a little too, for detail within the flames.
      for (let x = X0; x <= X1; x++) {
        let f = fuel[x] + (Math.random() - 0.5) * WANDER;
        f += (1 - f) * PULL;
        fuel[x] = f < 0.6 ? 0.6 : f > 1.3 ? 1.3 : f;
      }
      for (let pass = 0; pass < 2 / CELL; pass++) {
        for (let x = X0 + 1; x < X1; x++) fuel[x] = (fuel[x - 1] + 2 * fuel[x] + fuel[x + 1]) / 4;
      }
      for (let i = 0; i < seeds.length; i++) {
        const s = seeds[i];
        const x = s % w;
        const v = 255 * env[x] * fuel[x] * (0.9 + 0.1 * Math.random());
        dst[s] = v > HOTTEST ? HOTTEST : v;
      }
    }
    heat = dst;
    spare = src;
    tick++;
    age++;
  }

  // A fire that has been burning a while, for a page that opens with the flames on: long enough
  // for heat from the letters to rise through all the room above them.
  function settle() {
    heat.fill(0);
    for (let i = room + 12; i > 0; i--) step();
  }

  function paint() {
    if (X1 < X0) return;
    for (let y = 0; y <= Y1; y++) {
      for (let i = y * W + X0, end = y * W + X1; i <= end; i++) {
        const h = heat[i];
        pixels[i] = palette[h < 255 ? h | 0 : 255];
      }
    }
    ctx.putImageData(image, 0, 0, X0, 0, X1 - X0 + 1, Y1 + 1);
  }

  function stop() {
    burning = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (canvas) canvas.hidden = true;
  }

  function loop(now) {
    frame = 0;
    if (dirty) {
      dirty = false;
      // A fire that had caught is redrawn fully formed for the new layout; one still catching
      // starts again.
      const formed = age > room;
      if (rebuild() && formed) settle();
    }
    if (!last || now - last > 250) last = now - STEP_MS;
    let steps = Math.min(4, Math.floor((now - last) / STEP_MS));
    if (steps) {
      last += steps * STEP_MS;
      while (steps--) step();
      paint();
    }
    frame = requestAnimationFrame(loop);
  }

  // The fire moves only while it's lit, on screen, and motion is allowed.
  function run() {
    const go = burning && inView && !still.matches;
    if (go && !frame) {
      last = 0;
      frame = requestAnimationFrame(loop);
    } else if (!go && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function relayout() {
    if (!canvas || !burning || layout() === built) return;
    if (frame) {
      dirty = true;
    } else {
      // Paused (off screen, or reduced motion): redraw the fire fully formed for the new layout.
      rebuild();
      settle();
      paint();
    }
  }

  // fresh: the visitor just pressed the button, so the fire catches on screen.
  function ignite(fresh) {
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "fire";
      canvas.setAttribute("aria-hidden", "true");
      banner.prepend(canvas);
      ctx = canvas.getContext("2d");
    }
    dirty = false;
    rebuild();
    if (still.matches || !fresh) {
      settle();
    } else {
      heat.fill(0);
      age = 0;
    }
    burning = true;
    canvas.hidden = false;
    paint();
    run();
  }

  function showButton(on) {
    wanted = on;
    button.setAttribute("aria-pressed", on ? "true" : "false");
    button.title = on ? "Put the fire out" : "Set the banner on fire";
  }

  // later: the page is opening with the flames on, so light them just after it's first drawn;
  // opening a page never waits for the fire. Put out, the lettering turns back to chrome at once,
  // so the fire goes out at once too.
  function set(on, fresh, later) {
    asked++;
    lit = on;
    root.classList.toggle("flames", on);
    // The phone browser's bar takes the page's color from the stylesheet: black while lit.
    if (theme) {
      const color = getComputedStyle(root).getPropertyValue("--canvas").trim();
      if (color) theme.content = color;
    }
    showButton(on);
    if (!on) {
      stop();
    } else if (!later) {
      ignite(fresh);
    } else {
      requestAnimationFrame(() =>
        setTimeout(() => {
          if (lit && !burning) ignite(false);
        }, 0));
    }
  }

  // The lit name's font, from the stylesheet, and whether it's ready to draw.
  const litFont = () => `900 1em ${getComputedStyle(root).getPropertyValue("--font-flames").trim() || "serif"}`;
  const fontReady = () => {
    try {
      return !document.fonts || document.fonts.check(litFont());
    } catch (e) {
      return true;
    }
  };
  const loadFont = () => {
    try {
      return document.fonts.load(litFont()).catch(() => {});
    } catch (e) {
      return Promise.resolve();
    }
  };

  button.hidden = false;
  set(saved(), false, true);

  // Start loading the lit name's font when the visitor points at or tabs to the button, so it's
  // usually ready by the time they press it.
  const warm = () => {
    if (!fontReady()) loadFont();
  };
  button.addEventListener("pointerenter", warm, { once: true });
  button.addEventListener("focus", warm, { once: true });

  // The first time, the font may still be on its way: the button shows pressed at once, and the
  // name lights when the font arrives (within FONT_WAIT at most), rather than going blank while
  // it loads.
  button.addEventListener("click", () => {
    const on = !wanted;
    save(on);
    if (!on || fontReady()) {
      set(on, true);
      return;
    }
    const ticket = ++asked;
    showButton(true);
    Promise.race([loadFont(), new Promise((done) => setTimeout(done, FONT_WAIT))]).then(() => {
      if (ticket === asked && wanted) set(true, true);
    });
  });

  // Another tab changed the setting: match it, already burning, as on a page that opens lit.
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    const on = saved();
    if (on !== wanted || on !== lit) set(on, false);
  });

  // Back or forward to a page the browser kept in memory, which may predate a change.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    const on = saved();
    if (on !== wanted || on !== lit) set(on, false);
  });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      inView = entries[entries.length - 1].isIntersecting;
      run();
    }).observe(banner);
  }

  if ("ResizeObserver" in window) {
    const watch = new ResizeObserver(relayout);
    watch.observe(banner);
    watch.observe(lettering);
  }

  const motionChanged = () => {
    if (burning && still.matches) {
      rebuild();
      settle();
      paint();
    }
    run();
  };
  if (still.addEventListener) still.addEventListener("change", motionChanged);
})();
