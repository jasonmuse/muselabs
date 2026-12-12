// Vendored from jasonmuse/muse-penguin@911e7f9, mobile/web/backdrop.js, unchanged below this line. To update it, copy the new file over and keep this line (the page's notes: world/index.html).
/*
 * Muse Penguin on your phone: their sky, and the snow they walk on.
 *
 * On the desktop the gang lives on top of whatever's on your screen. On the phone they get a
 * little pixel-art world of their own, drawn in the same size pixels they are: a sky that keeps
 * your time (dawn, day, sunset, night), the real moon (in its real phase) and stars that
 * twinkle, the northern lights on some nights, far mountains and icebergs out on the frozen sea,
 * and the snowfield they stand on, which glitters as you tip the phone. The far things slide
 * slowly by on their own, the further off the slower, as if their bit of ice were drifting along
 * the shore.
 */
(function (root) {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const rgb = (c, al) => (al == null ? 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')' : 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + al.toFixed(3) + ')');
  const smooth = t => t * t * (3 - 2 * t);
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
  const WHITE = [255, 255, 255];

  // the sky through the day: [hour, top, middle, horizon]
  const KEYS = [
    [0, '#050a1d', '#0b1534', '#1a2550'], [4.6, '#070d24', '#101a3e', '#1f2a58'], [6, '#1d2156', '#5b3f80', '#e3897c'],
    [7.4, '#3a6dc2', '#86a7df', '#f6c7a0'], [9.5, '#3d84da', '#7db4ed', '#cfe6fb'], [15.5, '#3b80d6', '#7ab0ea', '#d6ebfb'],
    [17.6, '#3962b6', '#9a9dd6', '#f5c58c'], [19, '#2a2b69', '#93507e', '#ff9958'], [20.3, '#121946', '#2e2b67', '#5a3e79'],
    [21.6, '#080e26', '#0f1a3e', '#1e2a56'], [24, '#050a1d', '#0b1534', '#1a2550'],
  ].map(k => [k[0], hex(k[1]), hex(k[2]), hex(k[3])]);
  function skyAt(h) {
    let i = 0;
    while (i < KEYS.length - 2 && h >= KEYS[i + 1][0]) i++;
    const a = KEYS[i], b = KEYS[i + 1], t = smooth(clamp((h - a[0]) / (b[0] - a[0]), 0, 1));
    return { top: mix(a[1], b[1], t), mid: mix(a[2], b[2], t), low: mix(a[3], b[3], t) };
  }
  const starsAt = h => (h >= 21.4 || h < 4.6 ? 1 : h < 6.4 ? 1 - (h - 4.6) / 1.8 : h >= 19.4 ? (h - 19.4) / 2 : 0);
  const lightAt = h => (h >= 8.5 && h < 16.5 ? 1 : h >= 21 || h < 5 ? 0.42 : h < 8.5 ? 0.42 + 0.58 * smooth((h - 5) / 3.5) : 1 - 0.58 * smooth((h - 16.5) / 4.5));
  const warmAt = h => Math.max(0, 1 - Math.abs(h - 6.6) / 1.3) + Math.max(0, 1 - Math.abs(h - 18.9) / 1.4); // (dawn and sunset light)
  // (how full the moon is tonight: 0 new, 0.5 full)
  const moonPhase = () => ((((Date.now() / 86400000 - 10962.76) / 29.530589) % 1) + 1) % 1;

  let seed = 0;
  try { seed = +localStorage.getItem('muse-penguin:sky') || 0; if (!seed) { seed = (Math.random() * 1e9) | 0; localStorage.setItem('muse-penguin:sky', String(seed)); } } catch (e) { seed = 90210; }
  const still = (() => { try { return root.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } })();

  const cv = document.createElement('canvas');
  cv.className = 'mp-sky';
  const ctx = cv.getContext('2d');
  const layer = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
  let S = null; // everything worked out for this size and this time of day

  // The far-off things, each on a strip of its own over the sky: the far range, the nearer one,
  // and the sea with its icebergs. They slide slowly by, the further off the slower (v: their
  // pixels a second), round and round: each is drawn once round and laid end to end, so there's
  // never a seam. The screen slides them along a pixel of its own at a time, not a whole one of
  // theirs, so they glide rather than hop. (n: how far each trembles when the phone's shaken, the
  // near ones most; hz: how much the weather hazes it out.)
  const STRIPS = [{ k: 'far2', v: 0.22, n: 4, hz: 1 }, { k: 'far', v: 0.45, n: 7, hz: 0.65 }, { k: 'near', v: 0.9, n: 11, hz: 0.35 }];
  const farBox = document.createElement('div');
  farBox.className = 'mp-sky-far';
  farBox.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:0;pointer-events:none;overflow:hidden;';
  const strips = STRIPS.map(d => {
    const el = document.createElement('canvas');
    el.style.cssText = 'position:absolute;left:0;top:0;image-rendering:pixelated;will-change:transform;';
    farBox.appendChild(el);
    return Object.assign({ el, x: el.getContext('2d'), at: 0, css: null, drawn: null }, d);
  });
  let pan = 0; // (how long they've been sliding by, in seconds)

  const hourNow = () => {
    const w = root.__world;
    if (w && w.forceHour != null) return w.forceHour + 0.5;
    if (w && w.hourNow) return w.hourNow();
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  };

  function* buildSteps() {
    const w = root.__world, stage = document.getElementById('stage');
    const P = (w && w.px) || 3;
    const r = stage ? stage.getBoundingClientRect() : { bottom: innerHeight - 64 };
    const fy = Math.max(20, Math.ceil(r.bottom / P)); // the snow starts on this row: right where their feet are
    const cw = Math.ceil(innerWidth / P) + 1, ch = fy + Math.ceil((innerHeight - r.bottom) / P) + 1;
    const h = hourNow(), sky = skyAt(h), light = lightAt(h), warm = warmAt(h), starV = starsAt(h);
    const rand = rng(seed);
    const sea = clamp(Math.round(fy * 0.035), 3, 8), horizon = fy - sea;
    const tint = mix([255, 170, 120], sky.low, 0.35);
    // (lit by the time of day: moonlit blue at night, warm at dawn and sunset)
    const k = [light + (1 - light) * 0.3, light + (1 - light) * 0.42, light + (1 - light) * 0.75];
    const lit = c => mix([c[0] * k[0], c[1] * k[1], c[2] * k[2]], tint, warm * 0.18);

    // the sky: bands, dithered where they meet (and the same sky grey with cloud, for weather)
    function bands(sk) {
      const c = layer(cw, fy), sx = c.getContext('2d'), img = sx.createImageData(cw, fy), px = img.data, BANDS = 14;
      for (let y = 0; y < fy; y++) {
        const v = y / Math.max(1, horizon), f = clamp(v, 0, 1) * BANDS, i = Math.floor(f), fr = f - i;
        const at = k => { const t = clamp(k / BANDS, 0, 1); return t < 0.6 ? mix(sk.top, sk.mid, t / 0.6) : mix(sk.mid, sk.low, (t - 0.6) / 0.4); };
        const c0 = at(i), c1 = at(i + 1);
        for (let x = 0; x < cw; x++) {
          const col = BAYER[(y & 3) * 4 + (x & 3)] < fr ? c1 : c0, o = (y * cw + x) * 4;
          px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = 255;
        }
      }
      sx.putImageData(img, 0, 0);
      return c;
    }
    const skyC = bands(sky);
    yield;
    const grey = c => { const l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11; return [l, l, l]; };
    const dim = light * 0.85 + 0.15;
    const stormC = bands({ top: mix(grey(sky.top), mul([70, 78, 94], dim), 0.5), mid: mix(grey(sky.mid), mul([108, 116, 132], dim), 0.5), low: mix(grey(sky.low), mul([150, 156, 168], dim), 0.45) });
    yield;
    const hazeC = mix(grey(sky.low), mul([214, 220, 228], dim), 0.55);

    // (the far-off strips: each drawn once round, PW wide (a whole number of the dither's 4, so it
    // meets itself exactly), then laid end to end, with room either side for a shake)
    const PW = Math.ceil(Math.max(cw * 1.5, 160) / 4) * 4, TM = 22, SW = PW + cw + 2 * TM;
    const tiled = one => { const c = layer(SW, fy), x = c.getContext('2d'); for (let x0 = 0; x0 < SW; x0 += PW) x.drawImage(one, x0, 0); return c; };

    // mountains: a pale, tall range far off and a nearer one, snow on top, the side away from
    // the light a little darker
    const sunLeft = h < 13; // (morning light from the left, evening from the right)
    const mh = clamp(fy * 0.24, 18, 90);
    function range(tall, haze, gap) {
      const c = layer(PW, fy), x2 = c.getContext('2d'), peaks = [], jag = [];
      for (let x = 0; x < PW - gap; x += gap + rand() * gap * 1.6) peaks.push({ x, h: tall * (0.4 + rand() * 0.6), s: 0.7 + rand() * 0.7 });
      for (let x = 0; x < PW; x++) jag.push(rand() < 0.3 ? (rand() < 0.5 ? -1 : 1) : 0);
      // (how far to each peak, the short way round: past the end of the round is its start again;
      // the ridge rough along the top, a pixel up or down, but lit by the mountain's own slope, so
      // each one has a sunny face and a shady one, not stripes)
      const slope = x => {
        x = ((x % PW) + PW) % PW;
        let m = 0;
        for (const p of peaks) { const d = Math.abs(x - p.x); m = Math.max(m, p.h - Math.min(d, PW - d) * p.s); }
        return m;
      };
      const hAt = x => slope(x) + jag[((x % PW) + PW) % PW];
      const rock = lit(mix(mix(sky.low, [72, 88, 138], 0.6), sky.low, haze)), rockD = mul(rock, 0.86);
      const snow = lit(mix(mix([236, 243, 255], sky.low, 0.18), sky.low, haze * 0.8)), snowD = mul(snow, 0.9);
      for (let x = 0; x < PW; x++) {
        const hh = Math.round(hAt(x));
        if (hh <= 0) continue;
        const away = (slope(x + 1) > slope(x)) === !sunLeft, cap = 2 + Math.round(hh * 0.24);
        for (let k = 0; k < hh; k++) {
          const y = horizon - 1 - k, top = hh - 1 - k;
          const isSnow = top < cap || (top < cap + 2 && BAYER[(y & 3) * 4 + (x & 3)] < 0.5 - (top - cap) * 0.25);
          x2.fillStyle = rgb(isSnow ? (away ? snowD : snow) : (away ? rockD : rock));
          x2.fillRect(x, y, 1, 1);
        }
      }
      return tiled(c);
    }
    const far2 = range(mh * 1.3, 0.55, 22);
    yield;
    const far = range(mh, 0, 14);
    yield;

    // the frozen sea, and icebergs out on it (one going off the end of the round comes in again
    // at the start)
    const sea1 = layer(PW, fy), nx = sea1.getContext('2d');
    const water = lit(mix(sky.low, [24, 44, 86], 0.62)), shine = lit(mix(sky.low, WHITE, 0.25));
    nx.fillStyle = rgb(water); nx.fillRect(0, horizon, PW, sea);
    nx.fillStyle = rgb(shine); nx.fillRect(0, horizon, PW, 1);
    const ice = lit([232, 242, 255]), iceD = lit([168, 192, 228]), iceU = lit(mix([150, 180, 220], water, 0.5));
    const bergs = Math.max(3, Math.round(PW / 80)) + Math.floor(rand() * 2);
    for (let i = 0; i < bergs; i++) {
      // (wider than they're tall: a narrow tall one, rounded off on top, looks like a gravestone)
      const bw = 7 + Math.floor(rand() * Math.min(26, cw * 0.14)), bh = Math.min(3 + Math.floor(rand() * clamp(fy * 0.05, 3, 11)), Math.ceil(bw * 0.6));
      const bx = Math.floor(((i + 0.5) / bergs) * PW + (rand() - 0.5) * 30 - bw / 2), inset = [];
      for (let k = 0; k < bh; k++) inset.push(Math.floor((k / bh) * (bw * 0.35) * (0.6 + rand() * 0.5)));
      for (const o of [bx - PW, bx, bx + PW]) {
        for (let k = 0; k < bh; k++) {
          const y = horizon - 1 - k, x0 = o + inset[k], x1 = o + bw - inset[k];
          nx.fillStyle = rgb(ice); nx.fillRect(x0, y, Math.max(1, x1 - x0), 1);
          nx.fillStyle = rgb(iceD); nx.fillRect(sunLeft ? x1 - 2 : x0, y, 2, 1); // (its shady side)
        }
        nx.fillStyle = rgb(iceU); nx.fillRect(o + 1, horizon + 1, bw - 2, Math.min(2, sea - 1)); // (the bit under the water)
      }
    }
    const near = tiled(sea1);
    yield;

    // the snow they walk on
    const gh = ch - fy, ground = layer(cw, gh), gx = ground.getContext('2d'), gi = gx.createImageData(cw, gh), gp = gi.data;
    const lv = [lit([238, 245, 255]), lit([222, 233, 251]), lit([204, 218, 245]), lit([186, 203, 238])];
    const drifts = []; for (let i = 0; i < 5; i++) drifts.push({ x: rand() * cw, y: 3 + rand() * gh, rx: 10 + rand() * 30, ry: 2 + rand() * 4 });
    for (let y = 0; y < gh; y++) {
      const f = (y / Math.max(1, gh)) * 3, i = Math.floor(f), fr = f - i;
      for (let x = 0; x < cw; x++) {
        let c = BAYER[(y & 3) * 4 + (x & 3)] < fr * 0.55 ? lv[Math.min(3, i + 1)] : lv[Math.min(3, i)];
        if (y === 0) c = lit([255, 255, 255]);
        else for (const d of drifts) { const q = ((x - d.x) / d.rx) ** 2 + ((y - d.y) / d.ry) ** 2; if (q < 1 && BAYER[(y & 3) * 4 + (x & 3)] < (1 - q) * 0.7) { c = mul(c, 0.94); break; } }
        const o = (y * cw + x) * 4;
        gp[o] = c[0]; gp[o + 1] = c[1]; gp[o + 2] = c[2]; gp[o + 3] = 255;
      }
    }
    gx.putImageData(gi, 0, 0);

    // stars, the snow's glitter, and clouds (all fixed for this colony: the same sky every night)
    yield;
    const stars = [], n = Math.round((cw * horizon) / 120);
    for (let i = 0; i < n; i++) {
      const y = Math.floor(Math.pow(rand(), 1.4) * horizon * 0.8);
      stars.push({ x: Math.floor(rand() * cw), y, b: 0.3 + rand() * 0.7, r: 0.4 + rand() * 1.2, ph: rand() * 6.28, big: rand() < 0.06, warm: rand() < 0.15 });
    }
    const glitter = [];
    for (let i = 0; i < Math.round(cw * gh / 70); i++) glitter.push({ x: Math.floor(rand() * cw), y: fy + 1 + Math.floor(rand() * (gh - 2)), a: rand() * 6.28 });
    // The clouds: each one a handful of round puffs, drawn whole every frame (so none is ever
    // cut off), billowing slowly as they drift. A few are out in fair weather; the rest roll in
    // with the weather, bigger and greyer the worse it gets.
    const clouds = [], fairN = 4 + Math.floor(cw / 45) + Math.floor(rand() * 2), nc = fairN + 6 + Math.floor(cw / 28);
    // (all sorts: big puffy ones, little puffs, long flat streaks and thin wisps up high in fair
    // weather; when the weather comes, tall towering ones and long grey banks)
    const pickKind = list => { let r = rand() * list.reduce((a, k) => a + k[1], 0); for (const k of list) { r -= k[1]; if (r <= 0) return k[0]; } return list[0][0]; };
    for (let i = 0; i < nc; i++) {
      const fair = i < fairN, kind = pickKind(fair ? [['puffy', 45], ['small', 25], ['long', 20], ['wisp', 10]] : [['puffy', 45], ['long', 25], ['tower', 30]]);
      const K = { puffy: [24, 48, 6, 10], small: [9, 16, 3.5, 5], long: [48, 90, 2.5, 3.8], wisp: [28, 56, 1.6, 2.4], tower: [18, 30, 6, 9] }[kind];
      const w2 = K[0] + rand() * (K[1] - K[0]), h2 = K[2] + rand() * (K[3] - K[2]), puffs = [];
      // (enough puffs, packed close enough, that it's all one cloud: no gaps between them. Smaller
      // and sunk lower toward the ends, so it tapers off to a soft point rather than stopping in a
      // wall; a long streak's puffs much the same size along the middle, so it's one smooth band)
      const flat = kind === 'long' || kind === 'wisp';
      const n = Math.min(flat ? 36 : 28, Math.ceil(w2 / (h2 * (flat ? 0.55 : 0.45))) + 1);
      for (let k = 0; k < n; k++) {
        const u = n > 1 ? k / (n - 1) : 0.5, e = Math.pow(Math.sin(Math.PI * u), flat ? 0.6 : 0.8);
        const r = h2 * (flat ? 0.85 + rand() * 0.15 : 0.5 + rand() * 0.6) * (0.35 + 0.65 * e);
        puffs.push({ dx: (u - 0.5) * w2 + (rand() - 0.5) * 2, dy: -rand() * h2 * (flat ? 0.12 : 0.25) * e, r, lift: -0.3 + 0.85 * e, ph: rand() * 6.28, sp: 0.12 + rand() * 0.25 });
      }
      // (fluffy: a few more heaped up along the middle of the top)
      if (kind === 'puffy') {
        const nb = 2 + Math.floor(rand() * 3);
        for (let k = 0; k < nb; k++) puffs.push({ dx: ((nb > 1 ? k / (nb - 1) : 0.5) - 0.5) * w2 * 0.36 + (rand() - 0.5) * h2 * 0.5, dy: -h2 * (0.4 + rand() * 0.4), r: h2 * (0.6 + rand() * 0.35), ph: rand() * 6.28, sp: 0.1 + rand() * 0.2 });
      }
      // (a tower: more puffs heaped up on top, smaller as they go)
      if (kind === 'tower') for (let k = 0; k < 3 + Math.floor(rand() * 3); k++) { const r = h2 * (0.8 - k * 0.12); puffs.push({ dx: (rand() - 0.5) * w2 * 0.4, dy: -h2 * (0.7 + k * 0.55), r, ph: rand() * 6.28, sp: 0.1 + rand() * 0.2 }); }
      const hi = kind === 'wisp' ? [0.02, 0.16] : fair ? [0.08, 0.36] : [0.04, 0.4];
      clouds.push({ kind, x: rand() * (cw + 200), y: Math.floor(horizon * (hi[0] + rand() * hi[1]) + h2 * (kind === 'tower' ? 2.4 : 1)), w: w2, puffs, al: kind === 'wisp' ? 0.5 : 1,
        v: (kind === 'wisp' ? 0.3 : fair ? 0.12 : 0.2) + rand() * 0.25, need: fair ? 0 : 0.06 + ((i - fairN) / Math.max(1, nc - fairN)) * 0.6 });
    }
    yield;
    // the sun, with a soft round glow round it, in this hour's color
    const sunR = 4, sunG = 6, sunC = layer(2 * (sunR + sunG) + 1, 2 * (sunR + sunG) + 1);
    {
      const u = (h - 6) / 13.8, low = 1 - Math.sin(clamp(u, 0, 1) * Math.PI), core = mix([255, 246, 206], [255, 178, 104], low), sx2 = sunC.getContext('2d'), c0 = sunR + sunG;
      for (let dy = -c0; dy <= c0; dy++) for (let dx = -c0; dx <= c0; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d <= sunR + 0.5) { sx2.fillStyle = rgb(core); sx2.fillRect(c0 + dx, c0 + dy, 1, 1); continue; }
        const k = 1 - (d - sunR) / (sunG + 0.5);
        if (k <= 0) continue;
        sx2.fillStyle = rgb(core, 0.26 * k * k); sx2.fillRect(c0 + dx, c0 + dy, 1, 1);
      }
    }
    const flakes = [];
    for (let i = 0; i < Math.round(cw * fy / 220); i++) flakes.push({ x: rand() * cw, y: rand() * fy, v: 3 + rand() * 4, s: rand() * 6.28, b: 0.35 + rand() * 0.5 });
    // (some nights the northern lights are out: which ones is up to the date)
    const day = Math.floor(Date.now() / 86400000), aurora = rng(seed ^ (day * 2654435761))() < 0.75;

    S = { P, cw, ch, fy, horizon, sea, PW, TM, SW, h, sky, light, warm, starV, skyC, stormC, hazeC, far2, far, near, ground, stars, glitter, clouds, sunC, sunR, sunG, dim, flakes, aurora, auroraC: layer(cw, horizon), auroraAt: -1,
      W: innerWidth, H: innerHeight, bottom: r.bottom, cvTop: r.bottom - fy * P, at: performance.now(), moon: moonPhase(), shoot: null, rb: null };
    cv.width = cw; cv.height = ch;
    cv.style.width = cw * P + 'px'; cv.style.height = ch * P + 'px';
    cv.style.top = (r.bottom - fy * P) + 'px'; // (a pixel row starts exactly at their feet)
    // (the strips, over it, their rows on its rows: drawn again, and put where they've got to, next)
    for (const L of strips) {
      L.el.width = SW; L.el.height = fy;
      L.el.style.width = SW * P + 'px'; L.el.style.height = fy * P + 'px'; L.el.style.top = S.cvTop + 'px';
      L.drawn = null; L.css = null;
    }
  }
  // The whole sky built again: all at once when there's none yet or the screen's size, its pixel
  // size or where their feet are changes; but the minute's refresh (the light moving on with the time
  // of day) a few milliseconds a frame, the old sky showing till the new one's done. It's a lot of
  // pixels, and in one frame it was a hitch, every minute (and only the colours move: the same seed
  // draws the same mountains, icebergs and clouds)
  let rebuilding = null;
  const buildStats = { slices: [], full: 0, fulls: 0 };
  function build() {
    rebuilding = null;
    const t0 = performance.now(), g = buildSteps();
    while (!g.next().done) { /* all of it, now */ }
    buildStats.full = performance.now() - t0; buildStats.fulls++;
  }
  function buildSome(ms) {
    if (!rebuilding) { rebuilding = buildSteps(); buildStats.slices = []; }
    const t0 = performance.now();
    while (rebuilding && performance.now() - t0 < ms) if (rebuilding.next().done) rebuilding = null;
    buildStats.slices.push(Math.round((performance.now() - t0) * 10) / 10);
  }

  // the northern lights: curtains along the sky, brightest at the bottom edge, waving slowly
  function drawAurora(t) {
    const a = S.auroraC, x = a.getContext('2d'), cw = S.cw, H = S.horizon;
    const img = S.auroraImg || (S.auroraImg = x.createImageData(cw, H)), d = img.data;
    d.fill(0);
    const strength = S.starV * 0.85;
    for (let i = 0; i < cw; i++) {
      const base = H * 0.36 + Math.sin(i * 0.045 + t * 0.06) * H * 0.05 + Math.sin(i * 0.11 - t * 0.09) * H * 0.025;
      const tall = H * (0.12 + 0.07 * Math.sin(i * 0.027 + t * 0.04));
      const ray = 0.55 + 0.45 * Math.sin(i * 0.9 + Math.sin(i * 0.31 + t * 0.12) * 3);
      const y0 = Math.max(0, Math.floor(base - tall)), y1 = Math.min(H - 1, Math.ceil(base + 2));
      for (let y = y0; y <= y1; y++) {
        const u = (base - y) / tall, k = u < 0 ? clamp(1 + u * 1.5, 0, 1) : Math.pow(clamp(1 - u, 0, 1), 1.6);
        const al = k * ray * strength * 0.34;
        if (al < 0.02) continue;
        const o = (y * cw + i) * 4, g = clamp(u, 0, 1);
        d[o] = 70 + 110 * g; d[o + 1] = 255 - 120 * g; d[o + 2] = 170 + 70 * g; d[o + 3] = al * 255;
      }
    }
    x.putImageData(img, 0, 0);
  }

  function moon(cx, cy, R, al) {
    const p = S.moon, k = Math.cos(p * 6.2832), waxing = p < 0.5;
    const litC = [246, 243, 226], craterC = [214, 210, 192], darkC = mix(S.sky.low, [40, 52, 96], 0.5);
    for (let dy = -R - 4; dy <= R + 4; dy++) for (let dx = -R - 4; dx <= R + 4; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy) - R;
      if (d <= 0.3 || d > 4) continue;
      ctx.fillStyle = rgb([200, 214, 255], al * 0.16 * (1 - d / 4.5)); ctx.fillRect(cx + dx, cy + dy, 1, 1);
    }
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R * R + R * 0.4) continue;
      const v = dy / R, u = dx / R, hw = Math.sqrt(Math.max(0, 1 - v * v));
      const on = waxing ? u >= k * hw : u <= -k * hw;
      const crater = on && ((dx === -2 && dy === -1) || (dx === 1 && dy === 2) || (dx === 2 && dy === -2) || (dx === -1 && dy === 2));
      ctx.fillStyle = rgb(on ? (crater ? craterC : litC) : darkC, on ? al : al * 0.55);
      ctx.fillRect(cx + dx, cy + dy, 1, 1);
    }
  }

  // The weather, as the sky shows it: cloud rolling in grey (and darker for a storm), fog
  // hazing out the far mountains, the snowfield wet in the rain, far-off flakes when it snows,
  // the sky lighting up with the lightning. And before rain or snow (the app sends word a
  // little while ahead), the cloud gathers and the wind picks up. It all eases in and out.
  const WX = { cover: 0, dark: 0, haze: 0, wet: 0, snow: 0, wind: 0 };
  const EASE = { cover: 3.5, dark: 3, haze: 4, wet: 7, snow: 4, wind: 2.5 };
  const BREW_COVER = { rain: 0.72, snow: 0.52, hail: 0.85, fog: 0.35 }; // (never more than the real thing brings)
  const ramp = (t, a, b) => smooth(clamp((t - a) / Math.max(0.001, b - a), 0, 1));
  let drift = 0, lastAt = 0;
  function wxTarget(w) {
    const o = { cover: 0, dark: 0, haze: 0, wet: 0, snow: 0, wind: 0 };
    if (!w || w.hiding || typeof w.time !== 'number') return o;
    const t = w.time, up = (k, f) => { if (k > o[f]) o[f] = k; };
    if (w.rainNow) { const k = w.rainNow(); if (k > 0) { const L = (w.rainFx && w.rainFx.level) || 0; up(k * (0.62 + 0.08 * L), 'cover'); up(k * (0.12 + 0.1 * L), 'dark'); up(k, 'wet'); } }
    if (w.snowLevel) { const k = w.snowLevel(); if (k > 0) { const L = (w.snow && w.snow.level) || 0; up(k * (0.42 + 0.08 * L), 'cover'); up(k * 0.05 * L, 'dark'); up(k, 'snow'); up(k * 0.06 * L, 'haze'); } }
    const Hl = w.hailFx;
    if (Hl && t < Hl.until) { const k = ramp(t, Hl.t0, Hl.t0 + 2.5) * ramp(Hl.until - t, 0, 3); up(0.85 * k, 'cover'); up(0.35 * k, 'dark'); }
    const F = w.fogFx;
    if (F && !F.out && t < F.until) { const k = ramp(t, F.t0, F.t0 + Math.min(10, F.len * 0.25)) * ramp(F.until - t, 0, Math.min(12, F.len * 0.3)); up(k * (0.45 + 0.15 * (F.level || 0)), 'haze'); up(0.3 * k, 'cover'); }
    const Wd = w.wind;
    if (Wd && t < Wd.t0 + Wd.len) up(clamp((Wd.power || 0.8) / 1.45, 0.3, 1), 'wind');
    const B = w.wxBrew;
    if (B && t < B.until + 16) {
      // (building up till it starts, then held while the real thing gets going, then easing off)
      const k = t < B.until ? ramp(t, B.t0, B.until) : 1 - ramp(t, B.until + 6, B.until + 16);
      up((BREW_COVER[B.kind] || 0.5) * 0.85 * k, 'cover');
      up((B.kind === 'rain' || B.kind === 'hail' ? 0.16 : 0.04) * k, 'dark');
      if (B.kind === 'fog') up(0.3 * k, 'haze');
      up(0.6 * k, 'wind');
    }
    return o;
  }
  // (shaken: the whole scene trembles with it, the near things most; n: how near)
  const QK = { q: 0, x: 0 };
  function weather(now) {
    const dt = lastAt ? Math.min(0.25, (now - lastAt) / 1000) : 0;
    lastAt = now;
    const tg = wxTarget(root.__world);
    for (const k in WX) WX[k] += (tg[k] - WX[k]) * (1 - Math.exp(-dt / EASE[k]));
    if (!still) { drift += dt * (1 + WX.wind * 2.5); pan += dt; }
    const T = root.__museTiltState, on = !still && T && T.on;
    QK.q = on && T.shake > 0.45 ? clamp((T.shake - 0.45) / 1.1, 0, 1) : 0;
    QK.x = QK.q ? T.shakeX : 0;
  }
  const shook = n => (QK.q ? QK.x * n * 0.9 * QK.q : 0), qX = n => Math.round(shook(n));
  // The far-off strips: each drawn again only when the weather changes how it looks (hazed out,
  // just what's on it, not the sky behind; lit up by the lightning), and slid along to where it's
  // got to, to the nearest pixel of the screen's.
  function slide(hz, flash) {
    const dpr = root.devicePixelRatio || 1;
    for (const L of strips) {
      const k = hz * L.hz >= 0.01 ? hz * L.hz : 0, key = k.toFixed(3) + ',' + flash.toFixed(3);
      if (L.drawn !== key) {
        const x = L.x;
        x.globalCompositeOperation = 'copy'; x.drawImage(S[L.k], 0, 0);
        x.globalCompositeOperation = 'source-atop';
        if (k) { x.fillStyle = rgb(S.hazeC, k); x.fillRect(0, 0, S.SW, S.fy); }
        if (flash) { x.fillStyle = rgb([232, 240, 255], flash); x.fillRect(0, 0, S.SW, S.fy); }
        x.globalCompositeOperation = 'source-over';
        L.drawn = key;
      }
      L.at = ((pan * L.v) % S.PW) - S.PW - S.TM + clamp(shook(L.n), -S.TM, S.TM);
      const css = Math.round(L.at * S.P * dpr) / dpr;
      if (css !== L.css) { L.css = css; L.el.style.transform = 'translate3d(' + css + 'px,0,0)'; }
    }
  }

  // A rainbow, after the rain: a big arc up in the sky, behind the mountains (where the game put
  // it: its foot is where the pot of gold turns up), painted once in their size pixels.
  const RB = ['#ff6b6b', '#ffa94d', '#ffe066', '#69db7c', '#4dabf7', '#748ffc', '#b197fc'].map(hex);
  function rainbowLayer(w) {
    const B = w && w.rainbowFx;
    if (!B || B.cx == null) return null;
    if (S.rb && S.rb.B === B) return S.rb;
    const stage = document.getElementById('stage'), top = stage ? stage.getBoundingClientRect().top : 0;
    const P = S.P, cx = B.cx / P, cy = (B.cy + top - S.cvTop) / P, R = B.R / P, Rx = (B.Rx || B.R) / P, bw = Math.max(1, Math.round(R / 24));
    const c = layer(S.cw, S.fy), x = c.getContext('2d'), img = x.createImageData(S.cw, S.fy), d = img.data;
    // (the main bow; rarely a fainter second one outside it, its colors the other way round;
    // hardly ever a third)
    const bows = [[1, 1, false], [1.17, 0.5, true], [1.33, 0.28, false]].slice(0, B.n || 1);
    for (let y = 0; y < S.fy && y < cy; y++) {
      for (let i = 0; i < S.cw; i++) {
        const dn = Math.hypot((i + 0.5 - cx) / Rx, (y + 0.5 - cy) / R); // (an arch, on a narrow screen)
        for (const [m, al, flip] of bows) {
          const k = Math.floor((m - dn) * R / bw);
          if (k < 0 || k >= RB.length) continue;
          const o = (y * S.cw + i) * 4, col = RB[flip ? RB.length - 1 - k : k];
          d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255 * al;
          break;
        }
      }
    }
    x.putImageData(img, 0, 0);
    return (S.rb = { B, c });
  }

  // Each cloud, column by column: its top is the highest puff over that column; a lit edge
  // along the top, its body, a shaded underside along the flat bottom. Fair-weather white (warm
  // at sunset, a dark moonlit grey at night); grey, and darker in a storm, as the weather comes
  // in, when the rest of them roll in too, bigger. They drift with the wind.
  function drawClouds(t, cover) {
    const sunset = [255, 150, 120], dim = S.dim, day = clamp((S.light - 0.5) * 2.4, 0, 1);
    const fairBody = mix(mix(WHITE, S.sky.low, 0.1), sunset, S.warm * 0.25), fairTop = mix(WHITE, sunset, S.warm * 0.15), fairBot = mix(mix(fairBody, S.sky.mid, 0.35), sunset, S.warm * 0.35);
    const nightK = 0.55 + 0.45 * day, dark = 1 - WX.dark * 0.45;
    const greyTop = mul([210, 216, 228], dim * dark), greyBody = mul([172, 180, 196], dim * dark), greyBot = mul([122, 130, 148], dim * dark);
    const g = clamp(cover * 1.15, 0, 1), cTop = mul(mix(fairTop, greyTop, g), nightK), cBody = mul(mix(fairBody, greyBody, g), nightK), cBot = mul(mix(fairBot, greyBot, g), nightK);
    const ox = qX(2.6);
    for (const c of S.clouds) {
      const a = (c.need ? smooth(clamp((cover - c.need) / 0.18, 0, 1)) : 0.45 + 0.55 * day) * c.al;
      if (a < 0.02) continue;
      // (round they go, out one side and back in the other: well out of sight, the long ones too)
      const k = 1 + (c.need ? cover * 0.35 : cover * 0.15), span = S.cw + 200;
      const x = ((((c.x + drift * c.v) % span) + span) % span) - 100 + ox, base = c.y;
      let maxR = 0;
      const ps = c.puffs.map(p => { const r = p.r * k * (1 + 0.1 * Math.sin(t * p.sp + p.ph)); if (r > maxR) maxR = r; return { x: x + p.dx * k, y: base - r * (p.lift == null ? 0.55 : p.lift) + p.dy, r }; });
      ctx.globalAlpha = a;
      const x0 = Math.floor(x - c.w * k / 2 - maxR), x1 = Math.ceil(x + c.w * k / 2 + maxR), yb = Math.round(base);
      // (whatever the puffs get up to, it tapers off toward both ends, lower and lower to a soft
      // point: never a wall. A storm's towers go straight up, though)
      let top = Infinity, L = Infinity, R = -Infinity;
      for (const p of ps) { top = Math.min(top, p.y - p.r); L = Math.min(L, p.x - p.r * 0.9); R = Math.max(R, p.x + p.r * 0.9); }
      const tall = base - top, ex = c.kind === 'tower' ? 0 : c.kind === 'long' || c.kind === 'wisp' ? 0.6 : c.kind === 'small' ? 0.4 : 1.1;
      for (let xx = Math.max(0, x0); xx <= Math.min(S.cw - 1, x1); xx++) {
        let yt = Infinity;
        for (const p of ps) { const d = xx + 0.5 - p.x; if (Math.abs(d) < p.r) yt = Math.min(yt, p.y - Math.sqrt(p.r * p.r - d * d)); }
        if (ex && yt !== Infinity) { const u = (xx + 0.5 - L) / (R - L); yt = u <= 0 || u >= 1 ? Infinity : Math.max(yt, base - tall * Math.pow(Math.sin(Math.PI * u), ex)); }
        if (yt === Infinity || yt > base - 1) continue;
        const y0 = Math.round(yt), hgt = yb - y0;
        // (the very tips of it, just a pixel or two tall: see-through, so it tapers off soft)
        ctx.globalAlpha = hgt <= 2 ? a * 0.55 : a;
        if (c.kind === 'wisp') { ctx.fillStyle = rgb(cTop); ctx.fillRect(xx, y0, 1, hgt); continue; }
        ctx.fillStyle = rgb(cTop); ctx.fillRect(xx, y0, 1, 1);
        if (hgt > 3) { ctx.fillStyle = rgb(cBody); ctx.fillRect(xx, y0 + 1, 1, hgt - 3); }
        if (hgt > 2) { ctx.fillStyle = rgb(cBot); ctx.fillRect(xx, yb - 2, 1, 1); }
        // (and its underside fades out into the sky rather than stopping dead)
        if (hgt > 1) { ctx.globalAlpha = (hgt <= 2 ? 0.55 : 1) * a * 0.55; ctx.fillStyle = rgb(cBot); ctx.fillRect(xx, yb - 1, 1, 1); }
      }
    }
    ctx.globalAlpha = 1;
  }

  function draw(now) {
    const t = now / 1000, cw = S.cw, H = S.horizon, w = root.__world;
    const T = root.__museTiltState || { raw: 0, down: 1, on: false };
    const cover = WX.cover;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(S.skyC, 0, 0);
    if (cover > 0.01) { ctx.globalAlpha = Math.min(1, cover * 1.1); ctx.drawImage(S.stormC, 0, 0); ctx.globalAlpha = 1; }
    if (WX.dark > 0.01) { ctx.fillStyle = rgb([10, 14, 26], WX.dark * 0.5); ctx.fillRect(0, 0, cw, H + S.sea); }
    // stars (the cloud hides them)
    const skyX = qX(1.2);
    const starV = S.starV * clamp(1 - cover * 1.3, 0, 1);
    if (starV > 0.02) {
      for (const s of S.stars) {
        const tw = still ? 1 : 0.62 + 0.38 * Math.sin(t * s.r + s.ph);
        const al = starV * s.b * tw;
        if (al < 0.05) continue;
        ctx.fillStyle = rgb(s.warm ? [255, 226, 190] : [228, 238, 255], al);
        const sxx = s.x + skyX, syy = s.y;
        ctx.fillRect(sxx, syy, 1, 1);
        if (s.big && al > 0.5) { ctx.fillStyle = rgb([228, 238, 255], al * 0.35); ctx.fillRect(sxx - 1, syy, 3, 1); ctx.fillRect(sxx, syy - 1, 1, 3); }
      }
      // (now and then, one shoots across)
      if (!still && !S.shoot && starV > 0.8 && !(w && w.settings && w.settings.hidden) && Math.random() < 1 / (20 * 120)) S.shoot = { x: Math.random() * cw, y: Math.random() * H * 0.35, d: Math.random() < 0.5 ? 1 : -1, t0: t };
      if (S.shoot) {
        const k = (t - S.shoot.t0) / 0.9;
        if (k >= 1) S.shoot = null;
        else for (let i = 0; i < 7; i++) {
          const q = k * 40 - i;
          if (q < 0) continue;
          ctx.fillStyle = rgb(WHITE, (1 - i / 7) * (1 - k) * starV);
          ctx.fillRect(Math.round(S.shoot.x + S.shoot.d * q) + skyX, Math.round(S.shoot.y + q * 0.45), 1, 1);
        }
      }
    }
    const auA = clamp(1 - cover * 1.6, 0, 1);
    if (S.aurora && S.starV > 0.3 && auA > 0.02) {
      if (still ? S.auroraAt < 0 : now - S.auroraAt > 110) { drawAurora(still ? 0 : t); S.auroraAt = now; }
      ctx.globalAlpha = auA; ctx.drawImage(S.auroraC, skyX, 0); ctx.globalAlpha = 1;
    }
    // the sun by day, the moon by night (behind the mountains when they're low, and behind
    // the cloud when there's weather)
    const h = S.h, top = H * 0.6, sunA = clamp(1 - cover * 1.05, 0, 1);
    if (h > 6 && h < 19.8 && sunA > 0.02) {
      const u = (h - 6) / 13.8, x = Math.round(cw * (0.1 + 0.8 * u)) + qX(1.6), y = Math.round(H - Math.sin(u * Math.PI) * top), o = S.sunR + S.sunG;
      ctx.globalAlpha = sunA; ctx.drawImage(S.sunC, x - o, y - o); ctx.globalAlpha = 1;
    }
    const moonA = clamp(S.starV * 1.3, 0, 1) * clamp(1 - cover * 1.1, 0, 1);
    if (S.starV > 0.1 && moonA > 0.02) {
      const hh = h < 12 ? h + 24 : h, u = (hh - 18.5) / 12;
      if (u > 0 && u < 1) moon(Math.round(cw * (0.12 + 0.76 * u)) + qX(1.6), Math.round(H - Math.sin(u * Math.PI) * H * 0.55), clamp(Math.round(Math.min(cw, H) * 0.035), 4, 8), moonA);
    }
    drawClouds(t, cover);
    // far-off snow, behind the mountains
    if (WX.snow > 0.02) {
      for (const f of S.flakes) {
        const x = Math.round((((f.x + drift * 1.5 + Math.sin(t * 0.7 + f.s) * 1.5) % cw) + cw) % cw), y = Math.round((f.y + t * f.v) % S.fy);
        ctx.fillStyle = rgb(WHITE, WX.snow * f.b * 0.7); ctx.fillRect(x + qX(3), y, 1, 1);
      }
    }
    // the rainbow (behind the mountains: its legs go down out of sight behind them)
    const rb = rainbowLayer(w);
    if (rb && typeof w.time === 'number') {
      const u = (w.time - rb.B.t0) / rb.B.len;
      const al = u < 1 ? 0.3 * smooth(clamp(u / 0.25, 0, 1)) * smooth(clamp((1 - u) / 0.3, 0, 1)) * (1 - cover * 0.6) : 0; // (soft: it's far off)
      if (al > 0.01) { ctx.globalAlpha = al; ctx.drawImage(rb.c, qX(2), 0); ctx.globalAlpha = 1; }
    }
    // the mountains and the sea, on their strips over all that, sliding by (and faded into the
    // weather, and lit up with the rest when the lightning goes)
    const fl = w && w.rainFx ? w.rainFx.flash || 0 : 0, flash = fl > 0.02 ? Math.min(0.4, fl * 0.4) : 0;
    slide(clamp(cover * 0.2 + WX.haze * 0.55 + WX.snow * 0.1, 0, 0.7), flash);
    ctx.drawImage(S.ground, 0, S.fy);
    if (WX.wet > 0.01) { ctx.fillStyle = rgb([64, 84, 120], WX.wet * 0.13); ctx.fillRect(0, S.fy + 1, cw, S.ch - S.fy - 1); }
    if (WX.haze > 0.01) { ctx.fillStyle = rgb(S.hazeC, WX.haze * 0.22); ctx.fillRect(0, S.fy, cw, S.ch - S.fy); }
    // the snow glitters where the light catches it (and the light moves as you tip the phone)
    const L = (T.on ? T.raw * 2.4 + (T.down - 0.8) * 1.6 : 0) + t * 0.02, gl = Math.max(S.light, 0.55) * clamp(1 - cover * 0.8, 0.15, 1);
    for (const g of S.glitter) {
      const c = Math.cos(g.a - L * 2);
      if (c < 0.9) continue;
      const k = Math.pow((c - 0.9) / 0.1, 2) * gl;
      ctx.fillStyle = rgb(WHITE, k); ctx.fillRect(g.x, g.y, 1, 1);
      if (k > 0.75) { ctx.fillStyle = rgb(WHITE, k * 0.4); ctx.fillRect(g.x - 1, g.y, 3, 1); ctx.fillRect(g.x, g.y - 1, 1, 3); }
    }
    // lightning: the whole sky lights up for a moment
    if (flash) { ctx.fillStyle = rgb([232, 240, 255], flash); ctx.fillRect(0, 0, cw, S.ch); }
  }

  // ~20 frames a second is plenty for a sky (and none at all while you're not looking)
  let last = 0, lastG = '', geomAt = 0;
  // (the sky's own canvases come in softly, once there's something on them, over the page's own
  // night-navy, which is the app's: the splash and the app around the page are that colour too, so
  // nothing cuts from one to the next. Half a second, or a short moment with Reduce Motion: in the
  // daytime the world cut in from night-navy in one frame. Only on the phone (touchUi, host.js):
  // their own window on the desktop opens on a daytime blue, which a fade would only show for longer
  // at night, and a wallpaper's picture is taken a moment after it opens)
  const soft = !!(root.museBridge && root.museBridge.touchUi);
  let shown = !soft;
  const fadeIn = () => {
    shown = true;
    const ms = still ? 160 : 480;
    for (const el of [cv, farBox]) { el.style.transition = 'opacity ' + ms + 'ms ease-out'; el.style.opacity = '1'; }
  };
  if (soft) for (const el of [cv, farBox]) el.style.opacity = '0';
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden || now - last < 48) return;
    last = now;
    const w = root.__world, stage = document.getElementById('stage');
    const bottom = stage ? stage.getBoundingClientRect().bottom : 0;
    // (a new size: built again once it's held still a moment, a slice a frame, the old sky showing
    // meanwhile; at once only when there's none yet. A window being dragged bigger had the whole sky
    // built again in one go at every step, 60 to 75 ms each on a big screen. And the light moving
    // on, a slice a frame too: buildSome)
    const geom = !S || S.W !== innerWidth || S.H !== innerHeight || Math.abs(S.bottom - bottom) > 0.5 || (w && w.px && w.px !== S.P);
    const G = innerWidth + 'x' + innerHeight + '|' + Math.round(bottom * 2) + '|' + ((w && w.px) || 0);
    if (G !== lastG) { lastG = G; geomAt = now; if (S) rebuilding = null; }
    const dh = S ? Math.abs(hourNow() - S.h) : 0;
    if (!S) build();
    else if (geom ? now - geomAt >= 200 : rebuilding || now - S.at > 60000 || (dh > (w && w.settings && w.settings.dayLenOk && +w.settings.dayLen > 0 ? 0.2 : 0.05) && dh < 23.9)) buildSome(6);
    if (w && !w.skyBehind) w.skyBehind = true; // (the rainbow's ours to draw)
    weather(now);
    draw(now);
    if (!shown && cv.width) requestAnimationFrame(fadeIn); // (a frame after the first one's on them)
  }
  root.__museSky = () => S; // (a peek, for tests)
  root.__museSkyBuild = () => ({ rebuilding: !!rebuilding, slices: buildStats.slices.slice(), full: buildStats.full, fulls: buildStats.fulls });
  root.__museWeather = () => Object.assign({}, WX);
  root.__museSkyStrips = () => ({ pan, list: strips.map(L => ({ k: L.k, v: L.v, at: L.at, css: L.css, el: L.el })) });
  // all of it in one picture, just as it looks right now (the strips where they've got to, to the
  // nearest of their pixels), the size of the sky's canvas and in its place: for the widgets and
  // the notifications' replays (host.js)
  root.__museSkyFlat = () => {
    // (painted afresh first, whatever the frames have been up to: a hidden page draws nothing (the
    // game starting up while you're away, an update going in out of sight), and iOS can let a hidden
    // page's canvases go blank. Either way the widget's picture came out with no sky: just the gang,
    // over the widget's own plain blue)
    try {
      const now = performance.now(), w = root.__world, stage = document.getElementById('stage');
      const bottom = stage ? stage.getBoundingClientRect().bottom : 0;
      if (!S || S.W !== innerWidth || S.H !== innerHeight || Math.abs(S.bottom - bottom) > 0.5 || (w && w.px && w.px !== S.P) || now - S.at > 60000) build();
      for (const L of strips) L.drawn = null; // (theirs could have gone too)
      draw(now);
    } catch (e) { /* the sky as it last was */ }
    if (!S || !cv.width) return null;
    const c = layer(cv.width, cv.height), x = c.getContext('2d');
    x.drawImage(cv, 0, 0);
    for (const L of strips) if (L.drawn) x.drawImage(L.el, Math.round(L.at), 0);
    return c;
  };
  function start() { document.body.insertBefore(cv, document.body.firstChild); document.body.insertBefore(farBox, cv.nextSibling); requestAnimationFrame(frame); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window);
