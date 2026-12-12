// Entradas de la app.
// · Primera visita (completa): una chispa de luz estalla en polvo, el polvo se ordena en el grano
//   de la marca, aparece GRANO. en semitono y todo se disuelve en la bienvenida.
// · Cada vez que se abre (quick): el polvo cercano se ordena en el grano, aparece GRANO. y se
//   disuelve en la app en poco más de un segundo y medio.
// Se puede saltar tocando la pantalla. Con "reducir movimiento" solo hay un fundido.
import { GRAIN_DOTS } from "./brand-dots.js";
import { t } from "./i18n.js";

const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
const easeIO = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Momentos clave (ms)
const FULL = { spark: 0, burst: 700, form: 1250, formEnd: 2900, sweep: 2750, word: 2600, tag: 3300, hello: 4000, exit: 5700, end: 6900 };
const QUICK = { spark: 0, burst: -900, form: 0, formEnd: 950, sweep: 700, word: 250, tag: Infinity, hello: Infinity, exit: 1650, end: 2850 };

export function playIntro({ reducedMotion = false, onExit, quick = false } = {}) {
  const root = document.getElementById("intro");
  if (!root) { onExit?.(); return; }
  const T = quick ? QUICK : FULL;
  root.hidden = false;
  document.documentElement.classList.add("intro-on");
  root.classList.toggle("quick", quick);
  root.querySelector(".intro-tag").replaceChildren(...t("Cada grano cuenta.").split(" ").map((w, i) => {
    const s = document.createElement("span"); s.textContent = w; s.style.setProperty("--i", i); return s;
  }));
  root.querySelector(".intro-hello").textContent = t("Te damos la bienvenida");
  root.querySelector(".intro-skip").textContent = t("Toca para saltar");

  let exiting = false, exitAt = Infinity;
  const t0 = performance.now();
  const finish = () => {
    document.documentElement.classList.remove("first", "intro-on");
    root.remove();
  };
  const exit = () => {
    if (exiting) return;
    exiting = true;
    exitAt = performance.now() - t0;
    onExit?.();
    // La barra inferior y el botón + entran mientras la entrada se disuelve.
    const html = document.documentElement;
    html.classList.add("chrome-in");
    setTimeout(() => html.classList.remove("chrome-in"), 2600);
    root.classList.add("out");
    setTimeout(finish, reducedMotion ? 400 : 1150);
  };

  if (reducedMotion) {
    root.classList.add("still", "word", "tag", "hello");
    setTimeout(exit, quick ? 500 : 2200);
    root.addEventListener("pointerdown", exit, { once: true });
    return;
  }

  const cv = root.querySelector("canvas");
  const ctx = cv.getContext("2d");
  let W = 0, H = 0, dpr = 1;
  const resize = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  addEventListener("resize", resize);

  // Partículas: las del grano (con destino) y polvo de ambiente.
  const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const grain = GRAIN_DOTS.map(([x, y, big]) => ({ tx: x, ty: y, big, a: rnd() * Math.PI * 2, v: 0.6 + rnd() * 1.6, d: 0 }));
  const dust = Array.from({ length: quick ? 200 : 520 }, () => ({ a: rnd() * Math.PI * 2, v: 0.3 + rnd() * 2.2, s: 0.5 + rnd() * 1.3, tw: rnd() * 6.28, d: 0 }));
  for (const g of grain) g.d = Math.hypot(g.tx, g.ty); // orden de llegada: de dentro afuera

  const frame = (now) => {
    if (!root.isConnected) { removeEventListener("resize", resize); return; }
    const ms = now - t0;
    const cx = W / 2, cy = H * 0.37;
    const S = Math.min(W * 0.27, H * 0.2);          // radio del símbolo
    const R = quick ? S * 3 : Math.hypot(W, H) * 0.55; // alcance del estallido
    ctx.clearRect(0, 0, W, H);
    if (quick) cv.style.opacity = String(Math.min(1, ms / 280)); // la entrada breve aparece con un fundido, sin golpe de luz
    ctx.fillStyle = "#fff";

    // 1 · La chispa: un punto que respira y se carga de luz
    if (ms < T.burst + 120) {
      const p = clamp01(ms / T.burst);
      const r = 1.5 + ease(p) * 5 + Math.sin(ms * 0.02) * 0.6 * p;
      ctx.globalAlpha = clamp01(ms / 300);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
      ctx.globalAlpha = 0.18 * p;
      ctx.beginPath(); ctx.arc(cx, cy, r * 3.2, 0, 7); ctx.fill();
    }

    // 2 · Estallido: todo sale del centro en espiral y se frena
    const b = clamp01((ms - T.burst) / 900);
    const out = ease(b);
    const exitP = exiting ? clamp01((ms - exitAt) / 900) : 0;

    // Polvo
    for (const p of dust) {
      if (ms < T.burst) break;
      const ang = p.a + out * 0.9 + ms * 0.00005 * p.v;
      let rr = out * R * (0.25 + 0.75 * (p.v / 2.5)) + (ms - T.burst) * 0.004 * p.v;
      rr += exitP * exitP * R * 1.2;
      const x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr * 0.86;
      const fade = ms < T.formEnd ? 1 : 0.35 + 0.25 * Math.sin(ms * 0.003 + p.tw);
      ctx.globalAlpha = Math.min(1, b * 3) * fade * (1 - exitP);
      ctx.beginPath(); ctx.arc(x, y, p.s, 0, 7); ctx.fill();
    }

    // Grano: primero polvo, luego cada punto vuela a su sitio (de dentro afuera)
    if (ms >= T.burst) {
      const sweepX = (ms - T.sweep) / 900; // banda de luz en diagonal
      for (const g of grain) {
        const ang = g.a + out * 0.9;
        const fx = cx + Math.cos(ang) * out * R * 0.45 * (g.v / 2.2);
        const fy = cy + Math.sin(ang) * out * R * 0.45 * (g.v / 2.2) * 0.86;
        const start = T.form + g.d * (quick ? 380 : 700);
        const f = easeIO(clamp01((ms - start) / (quick ? 560 : 800)));
        const tx = cx + g.tx * S, ty = cy + g.ty * S;
        let x = fx + (tx - fx) * f, y = fy + (ty - fy) * f;
        // Al salir, el grano se abre hacia fuera como una flor
        if (exitP > 0) {
          const k = exitP * exitP;
          x += (x - cx) * k * 3.2; y += (y - cy) * k * 3.2;
        }
        let r = (g.big ? 2.3 : 1.05) * (S / 90) * (0.55 + 0.45 * f);
        const band = 1 - Math.min(1, Math.abs((g.tx - g.ty) * 0.5 + 0.5 - sweepX) * 5);
        if (band > 0) r *= 1 + band * 0.7;
        ctx.globalAlpha = Math.min(1, b * 4) * (0.5 + 0.5 * f) * (1 - exitP * 0.9);
        ctx.beginPath(); ctx.arc(x, y, Math.max(0.6, r), 0, 7); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    if (ms > T.word) root.classList.add("word");
    if (ms > T.tag) root.classList.add("tag");
    if (ms > T.hello) root.classList.add("hello");
    if (ms > T.exit) exit();
    if (ms < T.end + 400) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  root.addEventListener("pointerdown", exit, { once: true });
  addEventListener("keydown", exit, { once: true });
}
