/* Flames for the site name.

   The small button at the bottom right of every page sets the name in the banner on fire. The
   choice is kept in this browser's local storage, so the name stays lit on every page until the
   button is pressed again; a one-line script in base.njk applies it before the page is drawn.

   The fire is the classic demo effect. Every step, each cell takes the average heat of the cells
   beneath it, less a little cooling, so heat rises from the letters and breaks into flames. It is
   drawn on a small canvas behind the lettering, and the browser smooths it up to size. With
   reduced motion on, the fire is drawn once and holds still. */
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

  const root = document.documentElement;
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
    [52, 150, 20, 0, 0],
    [78, 200, 40, 0, 0.85],
    [108, 235, 75, 0, 1],
    [145, 250, 120, 10, 1],
    [185, 255, 175, 35, 1],
    [222, 255, 226, 105, 1],
    [255, 255, 250, 210, 1],
  ];
  const palette = new Uint8ClampedArray(256 * 4);
  for (let h = 0, s = 0; h < 256; h++) {
    while (h > STOPS[s + 1][0]) s++;
    const a = STOPS[s];
    const b = STOPS[s + 1];
    const t = (h - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 4; c++) palette[h * 4 + c] = (a[c + 1] + (b[c + 1] - a[c + 1]) * t) * (c === 3 ? 255 : 1);
  }

  let canvas = null;
  let ctx = null;
  let image = null;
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
  let seeds = new Int32Array(0);
  let fuel = new Float32Array(0); // how hard each column of the letters burns, 0 to 1
  let built = ""; // the layout the fire was built for
  let dirty = false; // the layout changed while the fire was running
  let lit = false; // the setting
  let burning = false; // fire on screen: lit, or dying down after being put out
  let inView = true;
  let frame = 0;
  let last = 0;
  let tick = 0;
  let hottest = 0;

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

  // Sizes the fire to the banner, down to the foot of the name, and marks the cells inside the
  // letters as the fire's source.
  function build() {
    built = layout();
    const style = getComputedStyle(word);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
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
    W = Math.max(1, Math.ceil(banner.clientWidth / CELL));
    H = Math.max(2, Math.ceil((site.getBoundingClientRect().bottom - oy) / CELL));

    // The lettering is slanted with a skew about its transform origin. A skew moves points
    // sideways only, so heights can be read straight from the page.
    const lean = getComputedStyle(lettering);
    let skew = 0;
    try {
      if (lean.transform && lean.transform !== "none") skew = new DOMMatrix(lean.transform).c;
    } catch (e) {
      skew = 0;
    }
    const leanBox = lettering.getBoundingClientRect();
    const originY = leanBox.top + (parseFloat(lean.transformOrigin.split(" ")[1]) || leanBox.height / 2);

    // Empty markers at the start and end of the text give its baseline and the ends of the line.
    const start = document.createElement("span");
    const end = document.createElement("span");
    start.style.cssText = end.style.cssText = "display:inline-block;width:0;height:0";
    word.prepend(start);
    word.append(end);
    const a = start.getBoundingClientRect();
    const b = end.getBoundingClientRect();
    start.remove();
    end.remove();
    const baseline = a.top;
    const left = a.left - skew * (a.top - originY) - ox;
    const right = b.left - skew * (b.top - originY) - ox;

    const mask = document.createElement("canvas");
    mask.width = W;
    mask.height = H;
    const m = mask.getContext("2d", { willReadFrequently: true });
    const text = style.textTransform === "uppercase" ? word.textContent.toUpperCase() : word.textContent;
    const chars = [...text];
    const spacing = parseFloat(style.letterSpacing) || 0;
    m.font = font;
    const advance = m.measureText(text).width + spacing * chars.length;
    const fit = advance > 0 ? (right - left) / advance : 1;
    m.setTransform(1 / CELL, 0, skew / CELL, 1 / CELL, (-skew * (originY - oy)) / CELL, 0);
    m.fillStyle = "#000";
    let before = "";
    chars.forEach((ch, i) => {
      m.fillText(ch, left + (m.measureText(before).width + spacing * i) * fit, baseline - oy);
      before += ch;
    });

    // Every cell inside a letter feeds the fire, except along the letters' lower edges, so no fire
    // shows beneath them.
    const alpha = m.getImageData(0, 0, W, H).data;
    const list = [];
    for (let i = 0; i < W * (H - 1); i++) {
      if (alpha[i * 4 + 3] > 127 && alpha[(i + W) * 4 + 3] > 127) list.push(i);
    }
    seeds = Int32Array.from(list);

    // The fire's reach: from the top of the canvas down to the lowest letter cell, and as far to
    // either side of the letters as heat can spread while it rises through the room above them.
    if (list.length) {
      room = Math.floor(list[0] / W);
      Y1 = Math.floor(list[list.length - 1] / W);
      let lo = W;
      let hi = 0;
      for (const i of list) {
        const x = i % W;
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      X0 = Math.max(0, lo - room - 4);
      X1 = Math.min(W - 1, hi + room + 4);
    } else {
      room = 0;
      Y1 = 0;
      X0 = 0;
      X1 = -1;
    }

    // The flames reach about as high as the room above the letters. Finer cells lose less heat
    // sideways, so they need a little more cooling to reach the same height.
    cooling = noise(Math.max(1, X1 - X0 + 1), COOLING_ROWS, (CELL === 1 ? 150 : 120) / Math.max(4, room));

    canvas.width = W;
    canvas.height = H;
    canvas.style.width = `${W * CELL}px`;
    canvas.style.height = `${H * CELL}px`;
    image = ctx.createImageData(W, H);
    heat = new Float32Array(W * H);
    spare = new Float32Array(W * H);
    fuel = new Float32Array(W).fill(0.75);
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
    let top = 0;
    for (let y = 0; y <= Y1; y++) {
      const row = y * w;
      const below = row + w;
      const below2 = y + 2 < H ? below + w : below;
      const cool = ((y + tick) % COOLING_ROWS) * span - X0;
      for (let x = X0; x <= X1; x++) {
        const l = x ? x - 1 : 0;
        const r = x < w - 1 ? x + 1 : x;
        const v = (src[below + l] + src[below + x] + src[below + r] + src[below2 + x]) * 0.25 - cooling[cool + x];
        if (v > 0) {
          dst[row + x] = v;
          if (v > top) top = v;
        } else {
          dst[row + x] = 0;
        }
      }
    }
    if (lit) {
      // Each column's fuel wanders, pulled back toward 0.75, so the flames rise and fall.
      for (let x = X0; x <= X1; x++) {
        let f = fuel[x] + (Math.random() - 0.5) * WANDER;
        f += (0.75 - f) * PULL;
        fuel[x] = f < 0.2 ? 0.2 : f > 1 ? 1 : f;
      }
      for (let pass = 0; pass < 2 / CELL; pass++) {
        for (let x = X0 + 1; x < X1; x++) fuel[x] = (fuel[x - 1] + 2 * fuel[x] + fuel[x + 1]) / 4;
      }
      for (let i = 0; i < seeds.length; i++) dst[seeds[i]] = 255 * fuel[seeds[i] % w] * (0.88 + 0.12 * Math.random());
      top = 255;
    }
    heat = dst;
    spare = src;
    tick++;
    hottest = top;
  }

  // A fire that has been burning a while, for a page that opens with the flames on: long enough
  // for heat from the letters to rise through all the room above them.
  function settle() {
    heat.fill(0);
    for (let i = room + 12; i > 0; i--) step();
  }

  function paint() {
    if (X1 < X0) return;
    const d = image.data;
    for (let y = 0; y <= Y1; y++) {
      for (let i = y * W + X0, end = y * W + X1, j = i * 4; i <= end; i++, j += 4) {
        const k = (heat[i] | 0) * 4;
        d[j] = palette[k];
        d[j + 1] = palette[k + 1];
        d[j + 2] = palette[k + 2];
        d[j + 3] = palette[k + 3];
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
      if (rebuild()) {
        if (!lit) return stop();
        settle();
      }
    }
    if (!last || now - last > 250) last = now - STEP_MS;
    let steps = Math.min(4, Math.floor((now - last) / STEP_MS));
    if (steps) {
      last += steps * STEP_MS;
      while (steps--) step();
      paint();
      if (!lit && hottest < 4) return stop();
    }
    frame = requestAnimationFrame(loop);
  }

  // The fire moves only while it's lit or dying down, on screen, and motion is allowed.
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
    if (!canvas || layout() === built) return;
    if (frame) {
      dirty = true;
    } else if (burning) {
      rebuild();
      if (!lit) return stop();
      settle();
      paint();
    }
  }

  // fresh: the visitor just pressed the button, so the fire catches, or dies down, on screen.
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
    if (still.matches || !fresh) settle();
    else if (!burning) heat.fill(0);
    burning = true;
    canvas.hidden = false;
    paint();
    run();
  }

  function douse(fresh) {
    if (!burning) return;
    if (fresh && inView && !still.matches) run();
    else stop();
  }

  // later: the page is opening with the flames on, so light them just after it's first drawn;
  // opening a page never waits for the fire.
  function set(on, fresh, later) {
    lit = on;
    root.classList.toggle("flames", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
    button.title = on ? "Put the fire out" : "Set the banner on fire";
    if (!on) {
      douse(fresh);
    } else if (!later) {
      ignite(fresh);
    } else {
      requestAnimationFrame(() =>
        setTimeout(() => {
          if (lit && !burning) ignite(false);
        }, 0));
    }
  }

  button.hidden = false;
  set(saved(), false, true);

  button.addEventListener("click", () => {
    const on = !lit;
    save(on);
    set(on, true);
  });

  // Another tab changed the setting: match it, already burning, as on a page that opens lit.
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    const on = saved();
    if (on !== lit) set(on, false);
  });

  // Back or forward to a page the browser kept in memory, which may predate a change.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    const on = saved();
    if (on !== lit) set(on, false);
  });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      inView = entries[entries.length - 1].isIntersecting;
      if (!inView && !lit) stop();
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
      if (!lit) stop();
      else {
        rebuild();
        settle();
        paint();
      }
    }
    run();
  };
  if (still.addEventListener) still.addEventListener("change", motionChanged);
})();
