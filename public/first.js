// Entrada: oculta la app desde el primer pintado para que empiece la animación (intro.js).
// Primera visita → entrada completa; las demás veces → entrada breve.
const html = document.documentElement;
html.dataset.tab = "hoy";
// Página de tamaño fijo: sin zoom con dos dedos (Safari en iPhone ignora user-scalable=no).
for (const ev of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false }); // pantalla del móvil (barra inferior)
html.classList.add("first");
// Red de seguridad: si la entrada no llega a empezar, la app se muestra igualmente.
setTimeout(() => html.classList.add("intro-on"), 4000);
try {
  const s = JSON.parse(localStorage.getItem("contador-calorias:v1") || "null");
  if (s && s.profile) html.classList.add("quick-intro");
} catch {}
