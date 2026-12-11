// Ayuno intermitente: protocolos, fases orientativas y el anillo de partículas.

export const PROTOCOLS = [
  { id: "12:12", h: 12, hint: "Para empezar" },
  { id: "14:10", h: 14, hint: "Suave" },
  { id: "16:8", h: 16, hint: "El más habitual" },
  { id: "18:6", h: 18, hint: "Exigente" },
  { id: "20:4", h: 20, hint: "Avanzado" },
  { id: "23:1", h: 23, hint: "Una comida al día" },
  { id: "custom", h: null, hint: "Tú eliges las horas" },
];

// Fases orientativas del ayuno. Los límites varían mucho entre personas: el "cambio
// metabólico" suele ocurrir entre ~12 y 36 h según la última comida, el glucógeno del
// hígado y la actividad (Anton et al., Obesity 2018; Cahill, Annu Rev Nutr 2006).
// Textos deliberadamente prudentes: lo que no está demostrado en humanos se dice.
export const STAGES = [
  {
    from: 0, to: 4, name: "Digestión", text: "Digieres y absorbes la última comida.",
    what: [
      "La glucosa y la insulina suben tras comer y vuelven poco a poco a su nivel basal.",
      "El cuerpo usa la energía de la comida y guarda lo que sobra como glucógeno y grasa.",
    ],
    feel: "Saciedad. Es lo mismo que pasa en cualquier sobremesa.",
    tip: "El ayuno empieza a contar cuando terminas de comer, no cuando empiezas.",
  },
  {
    from: 4, to: 12, name: "Tirando de reservas", text: "Ya no entra comida: el cuerpo usa el glucógeno que guarda en el hígado.",
    what: [
      "La insulina baja y el hígado libera glucosa a partir de su glucógeno.",
      "Empieza a aumentar el uso de grasa como combustible.",
      "Es lo que ocurre cada noche mientras duermes.",
    ],
    feel: "Puede aparecer hambre a tus horas habituales de comer; suele pasar en 15–20 minutos.",
    tip: "Agua, café o té sin azúcar no rompen el ayuno.",
  },
  {
    from: 12, to: 24, name: "Cambio de combustible", text: "Entre ~12 y 36 h, según la persona y lo que comiste, se usa cada vez más grasa y cuerpos cetónicos.",
    what: [
      "El glucógeno del hígado se va agotando.",
      "Sube la grasa en sangre y el hígado fabrica cuerpos cetónicos (cetosis leve).",
      "El momento exacto varía entre ~12 y 36 h según la persona, lo que comiste y tu actividad.",
    ],
    feel: "Hay quien nota menos hambre; otras personas, cansancio, frío o dolor de cabeza.",
    tip: "Si te mareas o te encuentras mal, rompe el ayuno.",
  },
  {
    from: 24, to: null, name: "Ayuno largo", text: "Más de un día: solo con supervisión médica.",
    what: [
      "La cetosis se acentúa y el cuerpo fabrica glucosa a partir de grasa y proteínas.",
      "Aumentan el riesgo de mareo, deshidratación y pérdida de músculo.",
    ],
    feel: "Son frecuentes la debilidad, la irritabilidad y el frío.",
    tip: "Solo con supervisión médica.",
  },
];

export function stageIndex(hours) {
  let k = 0;
  STAGES.forEach((st, i) => { if (hours >= st.from) k = i; });
  return k;
}

export function stageAt(hours) {
  let s = STAGES[0];
  for (const st of STAGES) if (hours >= st.from) s = st;
  return s;
}

export function fmtDuration(ms, withSeconds = true) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const p = (n) => String(n).padStart(2, "0");
  return withSeconds ? `${p(h)}:${p(m)}:${p(s)}` : `${h} h ${p(m)} min`;
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const DOTS = 72;

/**
 * Anillo de ayuno simplificado: 72 granos alrededor (grandes = tiempo cumplido,
 * pequeños = lo que falta), un grano que late en el momento actual y el % en el centro.
 */
export class FastRing {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext("2d");
    this.state = { active: false, elapsedH: 0, targetH: 16 };
    this.visible = false;
    this.r = new Float32Array(DOTS).fill(1);
    this.loop = this.loop.bind(this);
    new ResizeObserver(() => this.resize()).observe(canvas);
    new IntersectionObserver(([e]) => {
      const was = this.visible;
      this.visible = e.isIntersecting;
      if (this.visible && !was) this.start();
    }).observe(canvas);
    document.addEventListener("visibilitychange", () => this.start());
  }

  start() {
    if (this.running || !this.visible || document.hidden) return;
    this.running = true;
    requestAnimationFrame(this.loop);
  }

  resize() {
    const b = this.c.getBoundingClientRect();
    if (!b.width) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.s = b.width;
    this.c.width = Math.round(b.width * dpr);
    this.c.height = Math.round(b.height * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw(performance.now());
  }

  set(state) { this.state = { ...this.state, ...state }; }

  loop(now) {
    if (!this.visible || document.hidden) { this.running = false; return; }
    requestAnimationFrame(this.loop);
    this.draw(now);
  }

  draw(now) {
    const { g, s } = this;
    if (!s) return;
    const reduce = reducedMotion.matches;
    const t = reduce ? 0 : now;
    const cx = s / 2, cy = s / 2, R = s * 0.42;
    const { active, elapsedH, targetH } = this.state;
    const frac = active ? Math.min(elapsedH / targetH, 1) : 0;
    const filled = frac * DOTS;
    g.clearRect(0, 0, s, s);
    g.fillStyle = "#fff";
    g.strokeStyle = "#fff";

    // Granos del anillo: los completados crecen con un muelle.
    g.beginPath();
    for (let k = 0; k < DOTS; k++) {
      const a = -Math.PI / 2 + (k / DOTS) * Math.PI * 2;
      const done = k < filled;
      const target = done ? 2.6 : 0.9;
      this.r[k] += (target - this.r[k]) * (reduce ? 1 : 0.12);
      const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      g.moveTo(x + this.r[k], y);
      g.arc(x, y, this.r[k], 0, Math.PI * 2);
    }
    g.fill();

    if (!active) return;

    // Cabeza: un único grano que late en la posición actual.
    const ha = -Math.PI / 2 + frac * Math.PI * 2;
    const pulse = 4 + Math.sin(t * 0.005) * 1.2;
    g.beginPath();
    g.arc(cx + Math.cos(ha) * R, cy + Math.sin(ha) * R, pulse, 0, Math.PI * 2);
    g.fill();

    // Porcentaje en el centro: lo único que hay dentro del anillo.
    g.font = `900 extra-condensed ${Math.round(s * 0.22)}px Archivo, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(`${Math.floor((elapsedH / targetH) * 100)}%`, cx, cy + 1);

    // Superado el objetivo: un segundo anillo discontinuo que sigue creciendo.
    if (elapsedH > targetH) {
      const extra = Math.min((elapsedH - targetH) / targetH, 1);
      g.setLineDash([2, 4]);
      g.beginPath();
      g.arc(cx, cy, R + 10, -Math.PI / 2, -Math.PI / 2 + extra * Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
  }
}
