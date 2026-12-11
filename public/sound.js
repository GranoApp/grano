// Sonidos de interfaz sintetizados con Web Audio: sin archivos, sin descargas.
// Todo es breve, suave y afinado en la misma escala (pentatónica de Do), para que
// las acciones suenen como un único instrumento. Se pueden desactivar en Ajustes.

let ctx = null, out = null, verb = null, enabled = true;
const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);          // MIDI → Hz
const PENTA = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93];          // Do pentatónica (C5…A6)

function setup() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC({ latencyHint: "interactive" });
  // Cadena: voces → compresor suave → salida, con un envío a una reverb corta y oscura.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 3; comp.attack.value = 0.003; comp.release.value = 0.2;
  out = ctx.createGain(); out.gain.value = 0.55;
  out.connect(comp).connect(ctx.destination);
  verb = ctx.createConvolver();
  verb.buffer = impulse(1.4, 3.2);
  const wet = ctx.createGain(); wet.gain.value = 0.22;
  const tone = ctx.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = 3800;
  verb.connect(tone).connect(wet).connect(comp);
  return ctx;
}

// Respuesta de sala sintética: ruido con caída exponencial (estéreo descorrelado).
function impulse(sec, decay) {
  const len = Math.floor(ctx.sampleRate * sec);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

// Una nota: oscilador con envolvente rápida y caída exponencial.
function tone(freq, { at = 0, dur = 0.25, gain = 0.12, type = "sine", glide = 0, send = 0.5, attack = 0.004, pan = 0 } = {}) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(freq * glide, t + dur * 0.6);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node = o.connect(g);
  if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node = node.connect(p); }
  node.connect(out);
  if (send) { const s = ctx.createGain(); s.gain.value = send; node.connect(s).connect(verb); }
  o.start(t); o.stop(t + dur + 0.05);
}

// Nota "de cristal": fundamental + armónico 3 muy bajo, suena a campanita limpia.
function bell(freq, opts = {}) {
  tone(freq, { type: "sine", ...opts });
  tone(freq * 3.01, { ...opts, gain: (opts.gain ?? 0.12) * 0.12, dur: (opts.dur ?? 0.25) * 0.5, send: 0.2 });
}

// Ráfaga de ruido filtrado (clics y soplos).
function noise({ at = 0, dur = 0.03, gain = 0.06, freq = 2400, q = 1.2, sweepTo = 0, type = "bandpass", send = 0 } = {}) {
  const t = ctx.currentTime + at;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.006, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const n = src.connect(f).connect(g);
  n.connect(out);
  if (send) { const s = ctx.createGain(); s.gain.value = send; n.connect(s).connect(verb); }
  src.start(t); src.stop(t + dur + 0.02);
}

const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch {} };

let lastTick = 0;
const SOUNDS = {
  // Toque genérico: un clic seco y muy corto, como una tecla buena.
  tap() { noise({ dur: 0.018, gain: 0.05, freq: 3200, q: 0.9 }); tone(1800, { dur: 0.03, gain: 0.018, send: 0 }); buzz(4); },
  // Elegir una opción (vistas, pestañas): "toc" afinado, una nota distinta para cada posición.
  select(i = 0) { noise({ dur: 0.012, gain: 0.035, freq: 2600 }); bell(NOTE(PENTA[2 + (i % 5)]), { dur: 0.32, gain: 0.07, send: 0.35 }); },
  // Abrir una hoja: soplo que sube; cerrar: el mismo soplo que baja.
  open() { noise({ dur: 0.24, gain: 0.03, freq: 500, sweepTo: 2600, q: 0.8, send: 0.3 }); tone(NOTE(79), { at: 0.05, dur: 0.18, gain: 0.025 }); },
  close() { noise({ dur: 0.2, gain: 0.025, freq: 2200, sweepTo: 420, q: 0.8, send: 0.2 }); },
  // Añadir comida: quinta ascendente con brillo; la acción más satisfactoria de la app.
  add() {
    bell(NOTE(76), { dur: 0.5, gain: 0.09, send: 0.5 });
    bell(NOTE(83), { at: 0.075, dur: 0.75, gain: 0.08, send: 0.6 });
    tone(NOTE(95), { at: 0.15, dur: 0.4, gain: 0.012, send: 0.8 });
    buzz(12);
  },
  // Borrar: un "tup" grave y amortiguado, sin dramatismo.
  remove() { tone(NOTE(55), { dur: 0.16, gain: 0.13, glide: 0.6, send: 0.1 }); noise({ dur: 0.05, gain: 0.03, freq: 700, type: "lowpass" }); buzz(10); },
  // Regla de altura y peso: tic de corona de reloj, limitado para no saturar.
  tick() {
    const now = performance.now();
    if (now - lastTick < 28) return;
    lastTick = now;
    noise({ dur: 0.008, gain: 0.03, freq: 4200, q: 2 });
    tone(2400, { dur: 0.015, gain: 0.008, send: 0 });
  },
  // Pasos de la bienvenida: cada paso sube un grado de la escala.
  step(i = 0) { bell(NOTE(PENTA[Math.min(PENTA.length - 1, i)]), { dur: 0.4, gain: 0.07, send: 0.45 }); },
  // Ayuno: empezar (arpegio que sube) y terminar (acorde que florece).
  fastStart() { [72, 76, 79].forEach((n, k) => bell(NOTE(n), { at: k * 0.07, dur: 0.6, gain: 0.07, send: 0.55, pan: (k - 1) * 0.25 })); },
  fastEnd() { [84, 79, 76, 72].forEach((n, k) => bell(NOTE(n), { at: k * 0.06, dur: 0.9, gain: 0.06, send: 0.65, pan: (1.5 - k) * 0.2 })); buzz(14); },
  // Floración: final de la bienvenida y de la entrada. Acorde amplio (Do add9) que respira.
  bloom() {
    [60, 67, 74, 76, 79, 86].forEach((n, k) => tone(NOTE(n), { at: k * 0.045, dur: 1.8, gain: 0.035, attack: 0.05, send: 0.8, pan: (k % 2 ? 1 : -1) * 0.3 }));
    noise({ dur: 0.6, gain: 0.015, freq: 1800, sweepTo: 6000, q: 0.6, send: 0.6 });
  },
  // Aviso de error: dos notas graves que bajan, suaves.
  error() { tone(NOTE(64), { dur: 0.18, gain: 0.07, type: "triangle", send: 0.2 }); tone(NOTE(60), { at: 0.1, dur: 0.24, gain: 0.07, type: "triangle", send: 0.2 }); buzz(20); },
};

export const sound = {
  get enabled() { return enabled; },
  set enabled(v) { enabled = !!v; },
  play(name, arg) {
    if (!enabled || !SOUNDS[name]) return;
    if (!setup()) return;
    if (ctx.state !== "running") { ctx.resume().catch(() => {}); if (ctx.state !== "running") return; }
    try { SOUNDS[name](arg); } catch {}
  },
  // Desbloquea el audio en el primer gesto (Safari y Chrome lo exigen).
  unlock() {
    if (!enabled || !setup()) return;
    if (ctx.state !== "running") ctx.resume().catch(() => {});
    // Un búfer silencioso termina de desbloquear iOS.
    const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start();
  },
};
