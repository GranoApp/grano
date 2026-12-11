// Motor de partículas en blanco y negro.
// Cada partícula es una "porción" de calorías. Los mismos puntos se reorganizan
// en cuatro visualizaciones (cifra, reloj de 24 h, balance de 28 días y semana); el tamaño del punto es lo que codifica el dato
// (grande = consumido, diminuto = disponible), nunca el color.

import { GRAIN_DOTS, GRAIN_STEP } from "./brand-dots.js";
import { t, locale } from "./i18n.js";

const POOL = 2600;          // partículas totales reservadas
const GOAL_PARTICLES = 1000; // partículas que representan el objetivo diario
const GLYPHS = "01#%&*+-/<=>@ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export const MODES = [
  { id: "cifra", name: "Cifra" },
  { id: "reloj", name: "Reloj" },
  { id: "balance", name: "Balance" },
  { id: "semana", name: "Semana" },
];

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
// Duración del viaje de las líneas guía entre vistas (acompaña a la oleada de granos).
const LINE_MS = 1100;

export class ParticleField {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.x = new Float32Array(POOL);
    this.y = new Float32Array(POOL);
    this.vx = new Float32Array(POOL);
    this.vy = new Float32Array(POOL);
    this.tx = new Float32Array(POOL);
    this.ty = new Float32Array(POOL);
    this.r = new Float32Array(POOL);
    this.tr = new Float32Array(POOL);
    this.seed = new Float32Array(POOL);
    for (let i = 0; i < POOL; i++) this.seed[i] = Math.random();
    this.wait = new Float64Array(POOL); // hasta cuándo espera cada grano antes de salir
    this.mode = "cifra";
    this.data = null;
    this.layout = null;
    this.labels = [];
    this.lines = [];
    this.ghosts = []; // líneas de la vista anterior que se recogen en un grano
    this.pointer = null;
    this.paused = false;
    this.w = 0;
    this.h = 0;
    this.introDone = false;

    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener("pointermove", (e) => this.setPointer(e));
    canvas.addEventListener("pointerdown", (e) => this.setPointer(e));
    canvas.addEventListener("pointerleave", () => (this.pointer = null));
    canvas.addEventListener("pointercancel", () => (this.pointer = null));
    document.addEventListener("visibilitychange", () => this.kick());
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  setPointer(e) {
    const b = this.canvas.getBoundingClientRect();
    this.pointer = { x: e.clientX - b.left, y: e.clientY - b.top, t: performance.now() };
  }

  resize() {
    const b = this.canvas.getBoundingClientRect();
    if (!b.width || !b.height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = b.width;
    this.h = b.height;
    this.canvas.width = Math.round(b.width * dpr);
    this.canvas.height = Math.round(b.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.introDone) this.intro();
    this.relayout(false);
  }

  /** Big bang inicial: todo sale disparado desde el centro. */
  intro() {
    this.introDone = true;
    const cx = this.w / 2, cy = this.h / 2;
    for (let i = 0; i < POOL; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 4 + Math.random() * 22;
      this.x[i] = cx; this.y[i] = cy;
      this.vx[i] = Math.cos(a) * s; this.vy[i] = Math.sin(a) * s;
      this.r[i] = 0;
    }
  }

  /** Sacude todas las partículas (cambio de día). */
  scatter(direction = 0) {
    for (let i = 0; i < POOL; i++) {
      this.vx[i] += direction * (18 + Math.random() * 30) + (Math.random() - 0.5) * 16;
      this.vy[i] += (Math.random() - 0.5) * 26;
    }
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.regroup(() => this.relayout(false));
  }

  /** El próximo setData reagrupa los granos en vez de recolocarlos (cambio de día, de valor…). */
  morph(direction = 1) { this.morphDir = direction || 1; }

  /**
   * Transición común a todo lo hecho de granos: los puntos visibles ahora son los mismos
   * que forman lo siguiente. Se reparten entre los huecos nuevos y viajan en oleada
   * (de izquierda a derecha, o al revés si direction < 0).
   */
  regroup(apply, direction = 1) {
    if (!this.layout || !this.w) return apply();
    const dir = direction < 0 ? -1 : 1;
    const key = (x, y) => dir * (x + y * 0.35);
    const old = [];
    for (let i = 0; i < POOL; i++) if (this.r[i] > 0.4) old.push(i);
    const snap = { x: Float32Array.from(this.x), y: Float32Array.from(this.y), r: Float32Array.from(this.r) };
    const t = performance.now();
    const oldLines = [...this.lines, ...this.ghosts].map((ln) => this.lineAt(ln, t));
    apply();
    if (!old.length) return;

    const slots = [], rest = [];
    for (let i = 0; i < POOL; i++) (this.tr[i] > 0.3 ? slots : rest).push(i);
    old.sort((a, b) => key(snap.x[a], snap.y[a]) - key(snap.x[b], snap.y[b]));
    slots.sort((a, b) => key(this.tx[a], this.ty[a]) - key(this.tx[b], this.ty[b]));

    const now = performance.now();
    const reduce = reducedMotion.matches;
    const place = (i, src, order) => {
      this.x[i] = snap.x[src] + (Math.random() - 0.5) * 2;
      this.y[i] = snap.y[src] + (Math.random() - 0.5) * 2;
      this.r[i] = snap.r[src];
      this.vx[i] = (Math.random() - 0.5) * 2.5;
      this.vy[i] = (Math.random() - 0.5) * 2.5;
      this.wait[i] = reduce ? 0 : now + order * 420 + Math.random() * 60;
    };
    slots.forEach((i, j) => place(i, old[Math.floor((j / slots.length) * old.length)], j / slots.length));
    // Los que sobran se apagan donde estaban los granos, sin aparecer de la nada.
    rest.forEach((i, j) => place(i, old[j % old.length], 0));

    // Las líneas (objetivo, ejes, curvas guía) también viajan: cada línea nueva sale de
    // una línea anterior, o de un grano si antes no había líneas; las que sobran se
    // recogen en un grano de la vista nueva.
    if (reduce) { this.ghosts = []; return this.kick(); }
    const mid = (l) => key((l.x1 + l.x2) / 2, (l.y1 + l.y2) / 2);
    const fresh = [...this.lines].sort((a, b) => mid(a) - mid(b));
    oldLines.sort((a, b) => mid(a) - mid(b));
    const dotLine = (src) => ({ x1: snap.x[src], y1: snap.y[src], x2: snap.x[src], y2: snap.y[src] });
    // Cada línea anterior se reutiliza una sola vez; las demás nacen de un grano.
    const used = new Set();
    fresh.forEach((ln, j) => {
      const o = j / fresh.length;
      const k = Math.floor(o * oldLines.length);
      if (oldLines.length && !used.has(k)) { used.add(k); ln.from = oldLines[k]; }
      else ln.from = dotLine(old[Math.floor(o * old.length)]);
      ln.t0 = now + 120 + o * 420;
    });
    this.ghosts = oldLines.filter((_, k) => !fresh.length || !used.has(k)).map((l, k) => {
      const dst = slots.length ? slots[(k * 7919) % slots.length] : old[0];
      const x = slots.length ? this.tx[dst] : snap.x[dst], y = slots.length ? this.ty[dst] : snap.y[dst];
      return { x1: x, y1: y, x2: x, y2: y, dash: l.dash, from: l, t0: now, ghost: true };
    });
    this.kick();
  }

  /** Posición dibujada de una línea en este instante (interpolada si está viajando). */
  lineAt(ln, now) {
    if (!ln.from) return { x1: ln.x1, y1: ln.y1, x2: ln.x2, y2: ln.y2, dash: ln.dash };
    const p = Math.min(1, Math.max(0, (now - ln.t0) / LINE_MS));
    const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    const f = ln.from;
    return {
      x1: f.x1 + (ln.x1 - f.x1) * e, y1: f.y1 + (ln.y1 - f.y1) * e,
      x2: f.x2 + (ln.x2 - f.x2) * e, y2: f.y2 + (ln.y2 - f.y2) * e,
      dash: p < 1 ? [1.5, 3.5] : ln.dash, moving: p < 1,
    };
  }

  /**
   * data = { goal, tdee, eaten, isToday, nowMin, pace, entries:[{id,name,meal,kcal,min}],
   *          week:[{label,kcal,current}], history:[{label,kcal,logged,current}] }
   * burstFrom = {x,y} en coordenadas de pantalla: las partículas nuevas salen de ahí.
   */
  setData(data, burstFrom = null) {
    this.data = data;
    if (this.morphDir) {
      const dir = this.morphDir;
      this.morphDir = 0;
      this.regroup(() => this.relayout(false), dir);
    } else this.relayout(true, burstFrom);
  }

  kick() { this.settledFrames = 0; }

  relayout(keepLabels, burstFrom = null) {
    if (!this.data || !this.w) return;
    const prevTr = burstFrom ? Float32Array.from(this.tr) : null;
    const prevLabels = new Map(this.labels.map((l) => [l.key, l]));
    const layout = (LAYOUTS[this.mode] || LAYOUTS.cifra)(this.data, this.w, this.h, this);
    this.layout = layout;
    const now = performance.now();
    this.labels = layout.labels.map((l, i) => {
      const old = keepLabels ? prevLabels.get(l.key) : null;
      const born = old && old.text === l.text ? old.born : now + 120 + i * 70;
      return { ...l, born };
    });
    this.lines = layout.lines || [];
    if (layout.update) layout.update(now);
    if (burstFrom) {
      const b = this.canvas.getBoundingClientRect();
      const ox = burstFrom.x - b.left, oy = burstFrom.y - b.top;
      for (let i = 0; i < POOL; i++) {
        if (this.tr[i] > 1 && this.tr[i] > prevTr[i] * 1.8) {
          const a = Math.random() * Math.PI * 2;
          this.x[i] = ox; this.y[i] = oy;
          this.vx[i] = Math.cos(a) * (3 + Math.random() * 14);
          this.vy[i] = Math.sin(a) * (3 + Math.random() * 14) - 10;
        }
      }
    }
    this.kick();
  }

  loop(now) {
    requestAnimationFrame(this.loop);
    if (this.paused || document.hidden || !this.layout) return;
    const L = this.layout;
    if (L.update) L.update(now);

    const reduce = reducedMotion.matches;
    const k = reduce ? 1 : L.stiffness ?? 0.055;
    const damp = reduce ? 0 : L.damping ?? 0.8;
    const p = this.pointer && now - this.pointer.t < 1800 ? this.pointer : null;
    const R = 70, R2 = R * R;
    let energy = 0;

    for (let i = 0; i < POOL; i++) {
      if (this.wait[i] > now) { energy += 1; continue; }
      let ax = (this.tx[i] - this.x[i]) * k;
      let ay = (this.ty[i] - this.y[i]) * k;
      if (p && !reduce) {
        const dx = this.x[i] - p.x, dy = this.y[i] - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2 && d2 > 0.01) {
          const d = Math.sqrt(d2);
          const f = (1 - d / R) * 5;
          ax += (dx / d) * f; ay += (dy / d) * f;
        }
      }
      this.vx[i] = (this.vx[i] + ax) * damp;
      this.vy[i] = (this.vy[i] + ay) * damp;
      this.x[i] += reduce ? ax : this.vx[i];
      this.y[i] += reduce ? ay : this.vy[i];
      this.r[i] += (this.tr[i] - this.r[i]) * (reduce ? 1 : 0.1);
      energy += Math.abs(this.vx[i]) + Math.abs(this.vy[i]);
    }

    // Si todo está quieto, no hace falta redibujar (ahorra batería).
    const labelsAnimating = this.labels.some((l) => now - l.born < l.text.length * 28 + 400);
    if (!L.update && !p && energy < 2 && !labelsAnimating && !this.linesMoving) {
      if ((this.settledFrames = (this.settledFrames || 0) + 1) > 3) return;
    } else this.settledFrames = 0;

    this.draw(now, reduce);
  }

  draw(now, reduce) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#fff";

    // Puntos diminutos: rectángulos (más rápido); grandes: círculos en un solo trazado.
    ctx.beginPath();
    for (let i = 0; i < POOL; i++) {
      const r = this.r[i];
      if (r < 0.3 || r >= 1.15) continue;
      ctx.rect(this.x[i] - r, this.y[i] - r, r * 2, r * 2);
    }
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < POOL; i++) {
      const r = this.r[i];
      if (r < 1.15) continue;
      ctx.moveTo(this.x[i] + r, this.y[i]);
      ctx.arc(this.x[i], this.y[i], r, 0, Math.PI * 2);
    }
    ctx.fill();

    // Líneas guía
    ctx.lineWidth = 1;
    this.linesMoving = false;
    this.ghosts = this.ghosts.filter((g) => now - g.t0 < LINE_MS);
    for (const src of this.ghosts.length ? [...this.lines, ...this.ghosts] : this.lines) {
      const ln = this.lineAt(src, now);
      if (ln.moving) this.linesMoving = true;
      else if (src.from) src.from = null;
      ctx.setLineDash(ln.dash || []);
      ctx.beginPath();
      ctx.moveTo(ln.x1, ln.y1);
      ctx.lineTo(ln.x2, ln.y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Etiquetas con efecto de "descifrado"
    for (const l of this.labels) {
      const t = now - l.born;
      if (t < 0 && !reduce) continue;
      ctx.font = l.font || '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = l.align || "left";
      ctx.textBaseline = l.baseline || "alphabetic";
      let text = l.text;
      if (!reduce) {
        const shown = Math.min(text.length, Math.floor(t / 28));
        let tail = "";
        for (let j = shown; j < Math.min(text.length, shown + 3); j++) {
          tail += text[j] === " " ? " " : GLYPHS[(Math.random() * GLYPHS.length) | 0];
        }
        text = text.slice(0, shown) + tail;
      }
      if (l.invert) {
        const m = ctx.measureText(l.text);
        const pad = 3;
        const wdt = m.width + pad * 2;
        const x0 = l.align === "center" ? l.x - wdt / 2 : l.align === "right" ? l.x - wdt : l.x - pad;
        ctx.fillRect(x0, l.y - 9, wdt, 13);
        ctx.fillStyle = "#000";
        ctx.fillText(text, l.x, l.y);
        ctx.fillStyle = "#fff";
      } else {
        ctx.fillText(text, l.x, l.y);
      }
    }
  }
}

// ---------- Utilidades de layout ----------

const fmt = (n) => Math.round(n).toLocaleString(locale);
const MONO = (px, w = 500) => `${w} ${px}px "JetBrains Mono", monospace`;

function unitOf(d) { return d.goal / GOAL_PARTICLES; }

/** Deja sin usar (tamaño 0) las partículas desde `from`, flotando hacia el centro. */
function hideRest(f, from, w, h) {
  for (let i = from; i < POOL; i++) {
    f.tr[i] = 0;
    f.tx[i] = w / 2 + (f.seed[i] - 0.5) * w * 0.3;
    f.ty[i] = h / 2 + (((f.seed[i] * 7.3) % 1) - 0.5) * h * 0.3;
  }
}

// Caché del muestreo de la cifra (dibujar texto y leer píxeles es caro).
let digitCache = { key: "", pts: null, step: 0 };

function sampleText(text, w, h) {
  const key = `${text}|${w}|${h}`;
  if (digitCache.key === key) return digitCache;
  const c = document.createElement("canvas");
  c.width = Math.round(w * 2); // margen: la cifra se encaja después según sus píxeles reales
  c.height = Math.round(h);
  const g = c.getContext("2d", { willReadFrequently: true });
  let fs = h * 0.78;
  const setFont = () => {
    g.font = `900 extra-condensed ${fs}px Archivo, "Arial Narrow", sans-serif`;
  };
  setFont();
  const maxW = w * 0.9;
  const tw = g.measureText(text).width;
  if (tw > maxW) { fs *= maxW / tw; setFont(); }
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, c.width / 2, h / 2);
  const img = g.getImageData(0, 0, c.width, c.height).data;
  const collect = (step) => {
    const pts = [];
    for (let y = 0; y < c.height; y += step) {
      for (let x = 0; x < c.width; x += step) {
        if (img[(Math.round(y) * c.width + Math.round(x)) * 4 + 3] > 140) pts.push([x, y]);
      }
    }
    return pts;
  };
  let step = 3;
  let pts = collect(step);
  const want = 1150;
  if (pts.length) {
    step = Math.max(2.2, step * Math.sqrt(pts.length / want));
    pts = collect(step);
  }
  // Encajar la cifra real (medida en píxeles) dentro del área, centrada.
  if (pts.length) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const sc = Math.min(1, (w * 0.92) / (x1 - x0 || 1), (h * 0.94) / (y1 - y0 || 1));
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    for (const p of pts) { p[0] = w / 2 + (p[0] - mx) * sc; p[1] = h / 2 + (p[1] - my) * sc; }
    step *= sc;
  }
  // de abajo arriba: así el consumo "llena" la cifra como un líquido
  pts.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  digitCache = { key, pts, step };
  return digitCache;
}

// Polilínea con longitudes acumuladas, para repartir puntos a lo largo de un trazo.
function polyline(pts) {
  const len = new Float32Array(Math.max(1, pts.length));
  for (let k = 1; k < pts.length; k++) {
    len[k] = len[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
  }
  return { pts, len, total: pts.length ? len[pts.length - 1] : 0 };
}
function pointAt(pl, s) {
  const n = pl.pts.length;
  if (!n) return [0, 0];
  if (n === 1 || pl.total === 0) return pl.pts[0];
  s = ((s % pl.total) + pl.total) % pl.total;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pl.len[mid] <= s) lo = mid; else hi = mid; }
  const seg = pl.len[hi] - pl.len[lo] || 1, u = (s - pl.len[lo]) / seg;
  return [pl.pts[lo][0] + (pl.pts[hi][0] - pl.pts[lo][0]) * u, pl.pts[lo][1] + (pl.pts[hi][1] - pl.pts[lo][1]) * u];
}
// ---------- Las cuatro visualizaciones ----------

const LAYOUTS = {
  // Arranque: las partículas forman el símbolo de la marca antes de mostrar los datos.
  logo(d, w, h, f) {
    const s = Math.min(w * 0.5, h * 0.44);
    const n = Math.min(GRAIN_DOTS.length, POOL);
    for (let i = 0; i < n; i++) {
      const [x, y, big] = GRAIN_DOTS[i];
      f.tx[i] = w / 2 + x * s;
      f.ty[i] = h / 2 + y * s;
      f.tr[i] = big ? GRAIN_STEP * 0.44 * s : Math.max(0.7, GRAIN_STEP * 0.12 * s);
    }
    hideRest(f, n, w, h);
    return {
      labels: [{ key: "brand", text: t("GRANO · CADA GRANO CUENTA"), x: w / 2, y: h - 8, align: "center", font: MONO(10, 700) }],
      stiffness: 0.07,
    };
  },

  // Una cifra sola, completa (pantalla de resultado del registro).
  numero(d, w, h, f) {
    const { pts, step } = sampleText(fmt(d.value), w, h * 0.92);
    const n = Math.min(pts.length, POOL);
    for (let i = 0; i < n; i++) {
      f.tx[i] = pts[i][0];
      f.ty[i] = pts[i][1] + h * 0.04;
      f.tr[i] = step * 0.44;
    }
    hideRest(f, n, w, h);
    return { labels: [], stiffness: 0.05, damping: 0.83 };
  },

  // 01 · La cifra de kcal restantes, dibujada con partículas que se llenan desde abajo.
  cifra(d, w, h, f) {
    const left = d.goal - d.eaten;
    const text = left >= 0 ? fmt(left) : `+${fmt(-left)}`;
    const areaH = h * 0.78;
    const top = h * 0.06;
    const { pts, step } = sampleText(text, w, areaH);
    const frac = Math.min(d.eaten / d.goal, 1);
    const filled = Math.round(frac * pts.length);
    const n = Math.min(pts.length, POOL);
    const big = step * 0.46, small = Math.max(0.55, step * 0.13);
    for (let i = 0; i < n; i++) {
      f.tx[i] = pts[i][0];
      f.ty[i] = pts[i][1] + top;
      f.tr[i] = i < filled ? big : small;
    }
    hideRest(f, n, w, h);
    const over = left < 0;
    const pct = Math.round((d.eaten / d.goal) * 100);
    const labels = [
      { key: "cap", text: t(over ? "KCAL POR ENCIMA DEL OBJETIVO" : "KCAL RESTANTES"), x: w / 2, y: h - 10, align: "center", font: MONO(10, 700) },
      { key: "pct", text: `${pct}%`, x: 2, y: 12, font: MONO(10, 700), invert: true },
      { key: "lvl", text: t("NIVEL {a} / {b}", { a: fmt(d.eaten), b: fmt(d.goal) }), x: w - 2, y: 12, align: "right", font: MONO(10) },
    ];
    // Si se pasa del objetivo, la cifra tiembla.
    const base = over ? { x: Float32Array.from(f.tx.subarray(0, n)), y: Float32Array.from(f.ty.subarray(0, n)) } : null;
    return {
      labels,
      stiffness: 0.06,
      update: over ? (t) => {
        for (let i = 0; i < n; i++) {
          f.tx[i] = base.x[i] + Math.sin(t * 0.03 + f.seed[i] * 40) * 1.4;
          f.ty[i] = base.y[i] + Math.cos(t * 0.027 + f.seed[i] * 31) * 1.4;
        }
      } : null,
    };
  },

  // 02 · Reloj de 24 h, simplificado: la esfera marca las horas (las pasadas, más grandes),
  // cada comida es un racimo de granos en su hora (más granos = más kcal) y el anillo
  // interior es lo que llevas del objetivo del día. En el centro, la hora y el total.
  reloj(d, w, h, f) {
    const cx = w / 2, cy = h / 2 + 2;
    const R = Math.min(w * 0.42, h * 0.42);
    const rIn = R * 0.46, rMeal = R * 0.76;
    const ang = (min) => -Math.PI / 2 + (min / 1440) * Math.PI * 2;
    const at = (min, r) => [cx + Math.cos(ang(min)) * r, cy + Math.sin(ang(min)) * r];
    const endMin = d.isToday ? d.nowMin : 1440;
    const evs = d.entries.slice().sort((a, b) => a.min - b.min);
    const lines = [], labels = [];
    let i = 0;

    // Esfera: 96 marcas (cada 15 min); las horas en punto un poco mayores.
    for (let k = 0; k < 96; k++, i++) {
      const m = k * 15;
      [f.tx[i], f.ty[i]] = at(m, R);
      f.tr[i] = (k % 4 === 0 ? 0.6 : 0) + (m <= endMin ? 0.95 : 0.45);
    }
    for (const [m, txt] of [[0, "00"], [360, "06"], [720, "12"], [1080, "18"]]) {
      const [lx, ly] = at(m, R + 11);
      labels.push({ key: "h" + txt, text: txt, x: lx, y: ly + 3, align: "center", font: MONO(8, 700) });
    }

    // Anillo interior: 60 granos; los llenos son la parte del objetivo ya comida.
    const pct = d.goal > 0 ? d.eaten / d.goal : 0;
    const filled = Math.round(Math.min(1, pct) * 60);
    for (let k = 0; k < 60; k++, i++) {
      [f.tx[i], f.ty[i]] = at(k * 24, rIn);
      f.tr[i] = k < filled ? 1.7 : 0.4;
    }

    // Comidas: un racimo por hora con comida (las entradas de la misma media hora se juntan).
    const groups = [];
    for (const it of evs) {
      const g = groups[groups.length - 1];
      if (g && it.min - g.min < 30) { g.kcal += it.kcal; } else groups.push({ min: it.min, kcal: it.kcal });
    }
    const unit = d.goal / 380;
    const golden = Math.PI * (3 - Math.sqrt(5));
    const clusters = [];
    for (const g of groups) {
      const n = Math.max(4, Math.min(160, Math.round(g.kcal / unit)));
      const [ccx, ccy] = at(g.min, rMeal);
      clusters.push({ start: i, n, x: ccx, y: ccy });
      for (let j = 0; j < n && i < POOL - 10; j++, i++) {
        const rr = 2.4 * Math.sqrt(j + 0.5);
        f.tx[i] = ccx + Math.cos(j * golden) * rr;
        f.ty[i] = ccy + Math.sin(j * golden) * rr;
        f.tr[i] = 1.05;
      }
      // Un trazo une cada racimo con su hora en la esfera.
      const [x1, y1] = at(g.min, R - 6), [x2, y2] = at(g.min, rMeal + 2.4 * Math.sqrt(n) + 3);
      if (R - 6 > rMeal + 2.4 * Math.sqrt(n) + 3) lines.push({ x1, y1, x2, y2, dash: [1, 3] });
    }

    // Aguja de "ahora", del anillo interior a la esfera.
    const hand = { x1: cx, y1: cy, x2: cx, y2: cy };
    if (d.isToday) {
      [hand.x1, hand.y1] = at(d.nowMin, rIn + 6);
      [hand.x2, hand.y2] = at(d.nowMin, R + 4);
      lines.push(hand);
    }
    hideRest(f, i, w, h);

    // Lecturas: hora y total en el centro; lo que queda, abajo.
    const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(Math.floor(m % 60)).padStart(2, "0")}`;
    labels.push({ key: "clock", text: d.isToday ? hhmm(d.nowMin) : "24 H", x: cx, y: cy - 2, align: "center", font: MONO(15, 700) });
    labels.push({ key: "kc", text: `${fmt(d.eaten)} KCAL`, x: cx, y: cy + 14, align: "center", font: MONO(8.5) });
    labels.push({ key: "pct", text: `${Math.round(pct * 100)}%`, x: 2, y: 12, font: MONO(10, 700), invert: true });
    const left = d.goal - d.eaten;
    labels.push({ key: "left", text: left >= 0 ? t("QUEDAN {n}", { n: fmt(left) }) : t("EXCESO {n}", { n: "+" + fmt(-left) }), x: 2, y: h - 6, font: MONO(8.5, 700) });
    if (groups.length) labels.push({ key: "win", text: t("VENTANA {a}–{b}", { a: hhmm(evs[0].min), b: hhmm(evs[evs.length - 1].min) }), x: w - 2, y: 12, align: "right", font: MONO(9, 700) });
    else labels.push({ key: "empty", text: t("SIN COMIDAS"), x: w - 2, y: 12, align: "right", font: MONO(9, 700) });

    return {
      labels, lines,
      stiffness: 0.12, damping: 0.7,
      update(tm) {
        // La aguja avanza con los segundos y los racimos respiran despacio.
        if (d.isToday) {
          const nowM = d.nowMin + ((tm / 1000) % 60) / 60;
          [hand.x1, hand.y1] = at(nowM, rIn + 6);
          [hand.x2, hand.y2] = at(nowM, R + 4);
        }
        for (const c of clusters) {
          const sc = 1 + Math.sin(tm * 0.003 + c.x * 0.05) * 0.05;
          for (let j = 0; j < c.n; j++) {
            const q = c.start + j;
            const rr = 2.4 * Math.sqrt(j + 0.5) * sc;
            f.tx[q] = c.x + Math.cos(j * golden + tm * 0.0004) * rr;
            f.ty[q] = c.y + Math.sin(j * golden + tm * 0.0004) * rr;
          }
        }
      },
    };
  },

  // 03 · Balance de 28 días frente a tu gasto estimado. Columnas: exceso (arriba) o
  // déficit (abajo) de cada día registrado. La corriente es el balance acumulado,
  // traducido a kilos (≈ 7 700 kcal por kg de grasa corporal).
  balance(d, w, h, f) {
    const hist = d.history;
    const tdee = d.tdee || d.goal;
    const top = 26, bottom = 22, side = 6;
    const plotH = h - top - bottom;
    const midY = top + plotH / 2;
    const half = plotH * 0.44;
    const colW = (w - side * 2) / hist.length;
    const xOf = (k) => side + colW * (k + 0.5);
    const raw = hist.map((x) => (x.logged ? x.kcal - tdee : null));
    // Hoy no cuenta en el acumulado hasta que termine (se dibuja como fantasma).
    const bal = hist.map((x, k) => (x.partial ? null : raw[k]));
    const logged = bal.filter((v) => v != null);
    const maxAbs = Math.max(tdee * 0.35, ...logged.map(Math.abs));
    const sy = 3.1, perRow = colW > 9 ? 2 : 1;
    let i = 0;
    const labels = [], lines = [];
    const bars = [];

    hist.forEach((day, k) => {
      const x = xOf(k);
      const v = bal[k] ?? (day.partial ? raw[k] : null);
      if (v == null) {
        f.tx[i] = x; f.ty[i] = midY; f.tr[i] = 0.55; i++;
        return;
      }
      const rows = Math.max(1, Math.min(Math.round(half / sy), Math.round((Math.abs(v) / maxAbs) * half / sy)));
      const dir = v >= 0 ? -1 : 1;
      const start = i;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < perRow && i < POOL; c++, i++) {
          f.tx[i] = x + (c - (perRow - 1) / 2) * 2.8;
          f.ty[i] = midY + dir * (r + 0.6) * sy;
          f.tr[i] = day.partial ? 0.5 : day.current ? 1.25 : 0.85;
        }
      }
      bars.push({ start, n: i - start, k, dir });
    });

    // Balance acumulado (kg) como corriente de partículas.
    let cum = 0;
    const cumPts = [];
    hist.forEach((day, k) => { if (bal[k] != null) cum += bal[k]; cumPts.push(cum); });
    const kg = cum / 7700;
    const cumMax = Math.max(3850, ...cumPts.map(Math.abs));
    const yOfCum = (v) => midY - (v / cumMax) * half;
    const pl = polyline(cumPts.map((v, k) => [xOf(k), yOfCum(v)]));
    const flowN = Math.min(420, Math.max(30, Math.floor(pl.total / 2.6)));
    const flowStart = i; i += flowN;
    const endX = xOf(hist.length - 1), endY = yOfCum(cum);
    const coreStart = i, coreN = 34;
    i += coreN;
    hideRest(f, i, w, h);

    lines.push({ x1: side, y1: midY, x2: w - side, y2: midY, dash: [1, 3] });
    labels.push({ key: "tdee", text: t("GASTO ≈ {n}/DÍA", { n: fmt(tdee) }), x: side, y: midY - 5, font: MONO(8, 700) });
    labels.push({ key: "n", text: t("28 DÍAS · {n} CON REGISTRO", { n: logged.length }), x: 2, y: 12, font: MONO(9.5, 700), invert: true });
    if (logged.length) {
      const avg = logged.reduce((s, v) => s + v, 0) / logged.length;
      labels.push({ key: "avg", text: t("MEDIA {n}/DÍA", { n: (avg >= 0 ? "+" : "−") + fmt(Math.abs(avg)) }), x: w - 2, y: 12, align: "right", font: MONO(9, 700) });
      const kgTxt = `≈ ${kg >= 0 ? "+" : "−"}${Math.abs(kg).toLocaleString(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} KG`;
      labels.push({ key: "kg", text: kgTxt, x: endX - 14, y: endY + (cum >= 0 ? -14 : 22), align: "right", font: MONO(12, 700), invert: true });
    } else {
      labels.push({ key: "empty", text: t("SIN REGISTROS EN 28 DÍAS"), x: w / 2, y: midY + 18, align: "center", font: MONO(9, 700) });
    }
    labels.push({ key: "from", text: t("HACE 4 SEM"), x: side, y: h - 6, font: MONO(8) });
    labels.push({ key: "leg", text: t("▲ EXCESO ▼ DÉFICIT ~ ACUM."), x: w / 2, y: h - 6, align: "center", font: MONO(8) });
    labels.push({ key: "to", text: hist[hist.length - 1].partial ? t("HOY (EN CURSO)") : hist[hist.length - 1].label, x: w - side, y: h - 6, align: "right", font: MONO(8, 700) });

    const golden = Math.PI * (3 - Math.sqrt(5));
    return {
      labels, lines,
      stiffness: 0.09, damping: 0.72,
      update(t) {
        // Ecualizador: las columnas laten como una onda que recorre el mes.
        for (const b of bars) {
          const wob = Math.sin(t * 0.004 - b.k * 0.5) * 1.6;
          for (let j = 0; j < b.n; j++) {
            const q = b.start + j;
            const row = Math.floor(j / perRow);
            f.ty[q] = midY + b.dir * ((row + 0.6) * sy + (row / Math.max(1, b.n / perRow)) * wob);
          }
        }
        // Corriente: el acumulado fluye hacia hoy.
        const off = (t * 0.03) % (pl.total / flowN || 1);
        for (let j = 0; j < flowN; j++) {
          const q = flowStart + j;
          const s = (j * pl.total) / flowN + off;
          const [x, y] = pointAt(pl, s);
          f.tx[q] = x; f.ty[q] = y;
          f.tr[q] = 0.8 + 0.9 * (s / (pl.total || 1));
        }
        // Núcleo: el resultado del mes, pulsando.
        const pulse = 1 + Math.sin(t * 0.005) * 0.18;
        for (let j = 0; j < coreN; j++) {
          const q = coreStart + j;
          const rr = 2.3 * Math.sqrt(j + 0.5) * pulse;
          f.tx[q] = endX + Math.cos(j * golden + t * 0.001) * rr;
          f.ty[q] = endY + Math.sin(j * golden + t * 0.001) * rr;
          f.tr[q] = 1.2;
        }
      },
    };
  },

  // 04 · Últimos 7 días como columnas de partículas apiladas.
  semana(d, w, h, f) {
    const days = d.week;
    const top = 26, bottom = 22, side = 6;
    const plotH = h - top - bottom;
    const colW = (w - side * 2) / days.length;
    const perRow = 5;
    const rows = Math.min(70, Math.floor(plotH / 3.4));
    const sy = plotH / rows;
    const sx = Math.min(sy * 1.15, (colW * 0.62) / perRow);
    const maxK = Math.max(d.goal * 1.15, ...days.map((x) => x.kcal));
    const unitW = maxK / (perRow * rows);
    let i = 0;
    const labels = [], lines = [];
    days.forEach((day, c) => {
      const cxm = side + colW * (c + 0.5);
      const count = Math.min(Math.round(day.kcal / unitW), perRow * rows);
      for (let k = 0; k < count && i < POOL; k++, i++) {
        const row = Math.floor(k / perRow), col = k % perRow;
        f.tx[i] = cxm + (col - (perRow - 1) / 2) * sx;
        f.ty[i] = h - bottom - row * sy - sy / 2;
        f.tr[i] = day.current ? Math.min(sx, sy) * 0.42 : Math.min(sx, sy) * 0.26;
      }
      labels.push({ key: "d" + c, text: day.label, x: cxm, y: h - 6, align: "center", font: MONO(10, 700), invert: day.current });
      if (day.kcal > 0) {
        const yTop = h - bottom - Math.ceil(count / perRow) * sy - 6;
        labels.push({ key: "k" + c, text: fmt(day.kcal), x: cxm, y: Math.max(top - 4, yTop), align: "center", font: MONO(8) });
      }
    });
    const gy = h - bottom - (d.goal / unitW / perRow) * sy;
    lines.push({ x1: side, y1: gy, x2: w - side, y2: gy, dash: [1, 4] });
    labels.push({ key: "goal", text: t("OBJETIVO {n}", { n: fmt(d.goal) }), x: w - side, y: gy - 5, align: "right", font: MONO(9, 700) });
    const avg = days.reduce((s, x) => s + x.kcal, 0) / days.length;
    labels.push({ key: "avg", text: t("MEDIA {n}", { n: fmt(avg) }), x: 2, y: 12, font: MONO(10, 700), invert: true });
    hideRest(f, i, w, h);
    return { labels, lines, stiffness: 0.05 };
  },
};
