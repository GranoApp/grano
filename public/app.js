// Contador de calorías: PWA sin dependencias ni paso de compilación.
// Los datos se guardan solo en el dispositivo (localStorage).

import { ParticleField, MODES } from "./viz.js";
import { DONATIONS, SOURCE_URL } from "./config.js";
import { playIntro } from "./intro.js";
import { sound } from "./sound.js";
import { PROTOCOLS, STAGES, stageIndex, fmtDuration, FastRing } from "./fasting.js";
import { t, lang, locale, LANGS, setLang, translateDom } from "./i18n.js";

translateDom();
// Páginas legales y de fuentes en el idioma de la interfaz (public/legal/<idioma>/).
const legalHref = (file) => (lang === "es" ? "legal/" : `legal/${lang}/`) + file;
if (lang !== "es") for (const a of document.querySelectorAll('a[href^="legal/"]')) a.setAttribute("href", legalHref(a.getAttribute("href").slice(6)));

const MEALS = ["Desayuno", "Comida", "Merienda", "Cena", "Otros"];
const STORE_KEY = "contador-calorias:v1";
// Inicial del día de la semana (0 = domingo) en el idioma actual.
const WEEKDAY = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + i).toLocaleDateString(locale, { weekday: "narrow" }).toUpperCase());
// Hora típica de cada comida (minutos) para entradas sin hora registrada.
const MEAL_MIN = { Desayuno: 510, Comida: 840, Merienda: 1050, Cena: 1260, Otros: 720 };
const GLYPHS = "01#%&*+-/<=>@ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// ---------- Utilidades ----------

const $ = (sel) => document.querySelector(sel);

/** Crea un elemento. Los textos siempre van como textContent (nunca HTML). */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Icono del sprite (icons/ui.svg). */
const SVG_NS = "http://www.w3.org/2000/svg";
function icon(id, cls = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", cls ? `ic ${cls}` : "ic");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `icons/ui.svg#${id}`);
  svg.append(use);
  return svg;
}
/** Cambia el icono de un botón que ya tiene uno. */
function setIcon(el, id) { el.querySelector(".ic use")?.setAttribute("href", `icons/ui.svg#${id}`); }
const MEAL_ICON = { Desayuno: "sparkle", Comida: "food", Merienda: "apple", Cena: "moon", Otros: "list" };

const kcalOf = (grams, kcal100) => Math.round((Number(grams) * Number(kcal100)) / 100);
const fmt = (n) => Math.round(n).toLocaleString(locale);
const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString(locale);
// Unidades: internamente todo va en cm y kg; solo cambia lo que se muestra y se escribe.
const CM_IN = 2.54, LB_KG = 2.20462262;
const defaultUnits = () => (/-(US|LR|MM)$/i.test(navigator.language || "") ? { height: "ft", weight: "lb" } : { height: "cm", weight: "kg" });
const units = () => ({ ...defaultUnits(), ...store.settings.units });
const fmtHeight = (cm) => { if (units().height !== "ft") return `${fmt(cm)} cm`; const i = Math.round(cm / CM_IN); return `${Math.floor(i / 12)}′ ${i % 12}″`; };
const fmtWeight = (kg) => (units().weight === "lb" ? `${fmt(kg * LB_KG)} lb` : `${fmt1(kg)} kg`);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));

function dateKey(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function keyToDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function shiftDay(key, delta) {
  const d = keyToDate(key);
  d.setDate(d.getDate() + delta);
  return dateKey(d);
}
function defaultMeal() {
  const hr = new Date().getHours();
  if (hr < 11) return "Desayuno";
  if (hr < 16) return "Comida";
  if (hr < 19) return "Merienda";
  if (hr < 23) return "Cena";
  return "Otros";
}
function validNum(v, min, max) {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}
function centerOf(el) {
  const b = el.getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
}

// ---------- Efectos de texto ----------

/** Texto que se "descifra" letra a letra. */
function scrambleTo(el, text, duration = 600) {
  if (reducedMotion.matches) { el.textContent = text; return; }
  const start = performance.now();
  cancelAnimationFrame(el._scr);
  const step = (now) => {
    const p = Math.min(1, (now - start) / duration);
    const shown = Math.floor(p * text.length);
    let out = text.slice(0, shown);
    for (let i = shown; i < text.length; i++) out += text[i] === " " ? " " : GLYPHS[(Math.random() * GLYPHS.length) | 0];
    el.textContent = out;
    if (p < 1) el._scr = requestAnimationFrame(step);
  };
  el._scr = requestAnimationFrame(step);
}

/** Bucle de descifrado infinito (estado de carga). Devuelve la función para pararlo. */
function scrambleLoop(el, text) {
  let alive = true;
  const tick = () => {
    if (!alive) return;
    let out = "";
    const t = performance.now() / 90;
    for (let i = 0; i < text.length; i++) {
      out += (Math.floor(t) + i) % 5 === 0 ? GLYPHS[(Math.random() * GLYPHS.length) | 0] : text[i];
    }
    el.textContent = out;
    setTimeout(tick, 70);
  };
  tick();
  return () => { alive = false; el.textContent = text; };
}

/** Contador numérico con "respiración" de la fuente variable. */
function countTo(el, value) {
  const from = Number(el.dataset.v ?? 0);
  el.dataset.v = value;
  if (from === value) { el.textContent = fmt(value); return; }
  el.classList.remove("pulse");
  void el.offsetWidth;
  el.classList.add("pulse");
  if (reducedMotion.matches) { el.textContent = fmt(value); return; }
  const start = performance.now(), dur = 900;
  cancelAnimationFrame(el._cnt);
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur);
    const e = 1 - Math.pow(1 - p, 4);
    el.textContent = fmt(from + (value - from) * e);
    if (p < 1) el._cnt = requestAnimationFrame(step);
  };
  el._cnt = requestAnimationFrame(step);
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  // Dentro de una hoja abierta para que quede por encima (capa superior del diálogo)
  const host = document.querySelector("dialog[open]") || document.body;
  if (t.parentElement !== host) host.append(t);
  if (!t.firstElementChild) t.replaceChildren(h("i", { class: "toast-dot", "aria-hidden": "true" }), h("span"));
  t.classList.remove("show"); void t.offsetWidth;
  t.classList.add("show");
  scrambleTo(t.lastElementChild, String(msg), 450);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3400);
}

// ---------- Almacenamiento ----------

const FAST_DEFAULT = { protocol: "16:8", customH: 16, windowStart: "12:00", current: null, history: [] };

const objOr = (v, d) => (v && typeof v === "object" && !Array.isArray(v) ? v : d);

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && typeof s === "object" && s.days) {
      const st = { settings: { goal: 2000, accessCode: "", mode: "cifra", ...s.settings }, days: s.days, profile: s.profile ?? null, fasting: { ...FAST_DEFAULT, ...s.fasting }, unitPrefs: objOr(s.unitPrefs, {}) };
      // Las vistas Esfera y Galaxia se sustituyeron por Reloj y Balance.
      if (!MODES.some((m) => m.id === st.settings.mode)) st.settings.mode = "cifra";
      return st;
    }
  } catch { /* datos corruptos: se empieza de cero */ }
  return { settings: { goal: 2000, accessCode: "", mode: "cifra" }, days: {}, profile: null, fasting: { ...FAST_DEFAULT }, unitPrefs: {} };
}
let store = loadStore();
function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(store));
}
navigator.storage?.persist?.().catch(() => {});

let currentDay = dateKey(new Date());
const entriesOf = (day) => store.days[day] ?? [];
const dayTotal = (day) => entriesOf(day).reduce((s, e) => s + kcalOf(e.grams, e.kcal100), 0);

function addEntries(list) {
  // Comer durante un ayuno: se ofrece terminarlo (no se bloquea nada).
  if (store.fasting.current && currentDay === dateKey(new Date()) &&
      confirm(t("Estás en pleno ayuno. ¿Lo terminas ahora?"))) endFast();
  const day = (store.days[currentDay] ??= []);
  // La hora se guarda solo al añadir en el día de hoy (para la vista Reloj).
  const at = currentDay === dateKey(new Date()) ? Date.now() : undefined;
  for (const e of list) day.push({ id: uid(), at, ...e });
  save();
  render();
  sound.play("add");
}

// ---------- Medidas caseras (vaso, unidad, ración…) ----------
// Una cantidad es { qty, unit, units, grams }: unit es "g" o el nombre de una medida de
// units ([{ name, grams }], gramos de UNA medida). Las kcal se calculan siempre con grams.
// Si la persona corrige el peso de una medida («mi vaso es de 200 g»), se recuerda
// para ese alimento en store.unitPrefs y se aplica la próxima vez.

const foodKey = (name) => String(name ?? "").trim().toLowerCase();
const GRAM_UNIT = /^(g|gr|gramos?|grams?|grammes?|gramas?|gramm|ml)$/i;
const unitG = (q) => (q.unit === "g" ? 1 : q.units.find((u) => u.name === q.unit)?.grams ?? 1);
const gramsOfQty = (q) => Math.round(q.qty * unitG(q) * 10) / 10;
// «vaso ×2»: neutro en todos los idiomas (los nombres de medida llegan en singular).
const fmtQty = (q) => (q.unit && q.unit !== "g" ? `${q.unit} ×${fmt1(q.qty)}` : `${fmt1(q.grams ?? q.qty)} g`);
/** Campos que se guardan en la entrada del diario (nada si se midió en gramos). */
const qtyFields = (q) => (q.unit !== "g" ? { qty: q.qty, unit: q.unit, units: q.units.map((u) => ({ name: u.name, grams: u.grams })) } : {});

/** Medidas de un alimento con las correcciones guardadas por la persona. */
function applyUnitPrefs(name, units = []) {
  const prefs = store.unitPrefs?.[foodKey(name)] ?? {};
  const out = units.filter((u) => u?.name && u.grams > 0).map((u) => ({ name: u.name, grams: prefs[u.name] ?? u.grams }));
  for (const [n, g] of Object.entries(prefs)) if (!out.some((u) => u.name === n) && g > 0) out.push({ name: n, grams: g });
  return out;
}

function saveUnitPref(name, unit, grams) {
  const key = foodKey(name);
  if (!key || !unit || unit === "g") return;
  const prefs = (store.unitPrefs ??= {});
  const mine = { ...(prefs[key] ?? {}), [unit]: grams };
  delete prefs[key]; // reinsertar: los más recientes quedan al final
  prefs[key] = mine;
  const keys = Object.keys(prefs);
  for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete prefs[k];
  save();
}

/** Cantidad inicial a partir de lo que llega (IA, producto, reciente o entrada). */
function makeQty(name, { qty, unit, units, grams }) {
  const list = applyUnitPrefs(name, units);
  const q = { qty: Number(qty) || 0, unit: unit && unit !== "g" && list.some((u) => u.name === unit) ? unit : "g", units: list };
  if (q.unit === "g") q.qty = Number(grams ?? qty) || 100;
  q.grams = gramsOfQty(q);
  return q;
}

/** Cantidad + medida + peso de la medida (editable). Llama a onChange al cambiar. */
function qtyEditor(q, name, onChange, { estimated = false } = {}) {
  const qtyIn = h("input", { type: "number", inputMode: "decimal", min: "0", max: "5000", step: "any", value: String(q.qty) });
  const sel = h("select");
  const perIn = h("input", { type: "number", inputMode: "decimal", min: "0.5", max: "2000", step: "any" });
  const perLbl = h("span");
  const per = h("label", { class: "field" }, perLbl, perIn);
  const total = h("span", { class: "qty-total" });
  const optText = (u) => u.name; // el peso de la medida se ve (y se cambia) justo debajo
  const fill = () => {
    sel.replaceChildren(
      ...q.units.map((u) => h("option", { value: u.name }, optText(u))),
      h("option", { value: "g" }, t("gramos")),
      h("option", { value: "+" }, t("+ otra medida…")));
    sel.value = q.unit;
    per.hidden = q.unit === "g";
    if (q.unit !== "g") { perLbl.textContent = t("1 {u} son (g)", { u: q.unit }); perIn.value = String(unitG(q)); }
  };
  const changed = () => {
    q.grams = gramsOfQty(q);
    total.textContent = q.unit === "g" ? "" : `= ${fmt1(q.grams)} g`;
    onChange();
  };
  qtyIn.oninput = () => { q.qty = validNum(qtyIn.value, 0, 5000) ?? 0; changed(); };
  sel.onchange = () => {
    const prevG = gramsOfQty(q);
    let created = null;
    if (sel.value === "+") {
      const n = (prompt(t("Nombre de la medida (p. ej. cuenco, puñado, loncha):")) ?? "").trim().toLowerCase().slice(0, 24);
      if (!n || GRAM_UNIT.test(n)) { sel.value = q.unit; return; }
      if (!q.units.some((u) => u.name === n)) { created = { name: n, grams: prevG >= 0.5 ? Math.round(prevG * 10) / 10 : 100 }; q.units.push(created); }
      q.unit = n;
    } else q.unit = sel.value;
    q.qty = q.unit === "g" ? Math.round(prevG * 10) / 10 : Math.round((prevG / unitG(q)) * 100) / 100 || 1;
    qtyIn.value = String(q.qty);
    fill();
    changed();
    if (created) saveUnitPref(name, created.name, created.grams);
  };
  perIn.oninput = () => {
    const v = validNum(perIn.value, 0.5, 2000);
    const u = q.units.find((x) => x.name === q.unit);
    if (v == null || !u) return;
    u.grams = v;
    if (sel.selectedOptions[0]) sel.selectedOptions[0].textContent = optText(u);
    changed();
  };
  // Al terminar de escribir, la corrección se recuerda para este alimento.
  perIn.onchange = () => { const v = validNum(perIn.value, 0.5, 2000); if (v != null) saveUnitPref(name, q.unit, v); };
  fill();
  queueMicrotask(changed);
  return h("div", { class: "qty-editor" },
    h("div", { class: "row" },
      h("label", { class: "field" }, h("span", {}, t(estimated ? "Cantidad (estimada)" : "Cantidad")), qtyIn),
      h("label", { class: "field" }, h("span", {}, t("Medida")), sel)),
    h("div", { class: "row qty-per" }, per, total));
}

// ---------- API ----------

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (store.settings.accessCode) headers["x-access-code"] = store.settings.accessCode;
  if (options.body) headers["content-type"] = "application/json";
  let res;
  try {
    res = await fetch(path, { ...options, headers });
  } catch {
    throw new Error(t("Sin conexión. Comprueba tu internet."));
  }
  let data = null;
  try { data = await res.json(); } catch { /* respuesta vacía */ }
  if (!res.ok) throw new Error(data?.error ? t(data.error) : t("Error {n}", { n: res.status }));
  return data;
}

// ---------- Visualización ----------

const field = new ParticleField($("#field"));
field.setMode(reducedMotion.matches ? store.settings.mode : "logo");
let vizDirty = false;
let pendingBurst = null;

const modesNav = $("#modes");
modesNav.replaceChildren(...MODES.map((m, i) =>
  h("button", { "aria-pressed": String(m.id === store.settings.mode), onclick: () => setMode(m.id) },
    h("b", {}, t(m.name)))));

function setMode(id) {
  if (id !== store.settings.mode) sound.play("select", MODES.findIndex((m) => m.id === id));
  store.settings.mode = id;
  save();
  for (const [i, b] of [...modesNav.children].entries()) b.setAttribute("aria-pressed", String(MODES[i].id === id));
  field.setMode(id);
}

// Tocar el lienzo (sin arrastrar) pasa a la siguiente visualización.
{
  const cv = $("#field");
  let down = null;
  cv.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY, t: Date.now() }));
  cv.addEventListener("pointerup", (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8 && Date.now() - down.t < 400) {
      const i = MODES.findIndex((m) => m.id === store.settings.mode);
      setMode(MODES[(i + 1) % MODES.length].id);
    }
    down = null;
  });
}

function minuteOf(e) {
  if (e.at) { const d = new Date(e.at); return d.getHours() * 60 + d.getMinutes(); }
  return MEAL_MIN[e.meal] ?? 720;
}

const srcLabel = (s) => (s === "AESAN 2022" ? "AESAN · datos 2022" : s === "USDA" ? "USDA FoodData Central" : "Open Food Facts");

function vizData() {
  const entries = entriesOf(currentDay);
  const today = dateKey(new Date());
  const now = new Date();
  const history = [];
  for (let i = 27; i >= 0; i--) {
    const key = shiftDay(currentDay, -i);
    const d = keyToDate(key);
    history.push({
      label: i === 0 ? (key === today ? t("HOY") : d.toLocaleDateString(locale, { day: "2-digit", month: "short" }).replace(/\./g, "").toUpperCase()) : "",
      kcal: dayTotal(key),
      logged: entriesOf(key).length > 0,
      partial: key === today, // el día de hoy aún no ha terminado
      current: i === 0,
    });
  }
  const meals = MEALS.map((name) => ({
    name,
    kcal: entries.filter((e) => e.meal === name).reduce((s, e) => s + kcalOf(e.grams, e.kcal100), 0),
  }));
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const key = shiftDay(currentDay, -i);
    week.push({ label: WEEKDAY[keyToDate(key).getDay()], kcal: dayTotal(key), current: i === 0 });
  }
  return {
    goal: store.settings.goal,
    tdee: store.profile?.tdee ?? null,
    eaten: dayTotal(currentDay),
    isToday: currentDay === today,
    nowMin: now.getHours() * 60 + now.getMinutes(),
    entries: entries.map((e) => ({ id: e.id, name: e.name, meal: e.meal, kcal: kcalOf(e.grams, e.kcal100), min: minuteOf(e) })),
    meals,
    week,
    history,
  };
}

function pushViz(burstFrom = null) {
  if (document.querySelector("dialog[open]")) { vizDirty = true; return; }
  field.setData(vizData(), burstFrom);
  vizDirty = false;
}

// ---------- Vista principal ----------

function render() {
  const d = keyToDate(currentDay);
  const today = dateKey(new Date());
  const main = currentDay === today ? t("Hoy") : currentDay === shiftDay(today, -1) ? t("Ayer")
    : d.toLocaleDateString(locale, { weekday: "long" });
  const dm = $("#dayMain");
  if (dm.textContent !== main) {
    dm.textContent = main;
    dm.classList.remove("swap"); void dm.offsetWidth; dm.classList.add("swap");
  }
  scrambleTo($("#daySub"), d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }).replace(/\./g, ""), 500);
  $("#nextDay").disabled = currentDay >= today;

  const entries = entriesOf(currentDay);
  const eaten = dayTotal(currentDay);
  const goal = store.settings.goal;
  countTo($("#eatenValue"), eaten);
  countTo($("#goalValue"), goal);

  $("#meals").replaceChildren(
    h("div", { class: "sec-h" }, icon("food"), h("h2", {}, t("Comidas del día")),
      h("span", { class: "aside" }, t("{n} alimentos", { n: entries.length }))),
    h("p", { class: "hint" }, entries.length
      ? t("Toca un alimento para cambiar la cantidad o borrarlo.")
      : t("Aún no has apuntado nada. Pulsa «Añadir» para registrar lo que comes.")),
    ...MEALS.map((meal) => {
      const list = entries.filter((e) => e.meal === meal);
      const total = list.reduce((s, e) => s + kcalOf(e.grams, e.kcal100), 0);
      return h("section", { class: "meal" },
        h("div", { class: "sec-h" }, icon(MEAL_ICON[meal]),
          h("h3", {}, t(meal)),
          h("span", { class: "meal-kcal" }, h("b", {}, fmt(total)), h("small", {}, "kcal"))),
        h("div", { class: "meal-bar" }, h("i", { style: `--p:${Math.min(100, (total / goal) * 100)}%` })),
        list.length === 0
          ? h("div", { class: "meal-empty" }, h("span", {}, t("Nada todavía")),
              h("button", { class: "btn", type: "button", "aria-label": t("Añadir a {meal}", { meal: t(meal) }), onclick: (ev) => openAdd(ev.currentTarget, meal) },
                icon("plus"), t("Añadir")))
          : list.map((e, i) =>
              h("button", { class: "entry", style: `--i:${i}`, "aria-label": t("Editar {name}", { name: e.name }), onclick: (ev) => openEdit(e, ev.currentTarget) },
                h("span", { class: "entry-name" }, e.name),
                h("span", { class: "entry-sub" },
                  `${e.unit ? `${fmtQty(e)} · ` : ""}${fmt1(e.grams)} g × ${fmt1(e.kcal100)}/100`,
                  h("span", { class: e.estimated ? "tag est" : "tag" }, e.estimated ? t("estimado") : t(e.source))),
                h("span", { class: "entry-kcal" }, fmt(kcalOf(e.grams, e.kcal100))),
                icon("chevron-right"))));
    })
  );

  pushViz(pendingBurst);
  pendingBurst = null;
  if (!$("#cal").hidden) renderCal();
}

function goDay(delta) {
  const next = shiftDay(currentDay, delta);
  if (next > dateKey(new Date())) return;
  currentDay = next;
  field.morph(delta);
  render();
}
$("#prevDay").onclick = () => goDay(-1);
$("#nextDay").onclick = () => goDay(1);
$("#dayLabel").onclick = () => toggleCal();

// ---------- Calendario desplegable ----------

let calMonth = null; // primer día del mes mostrado

function toggleCal(force) {
  const cal = $("#cal");
  const open = force ?? cal.hidden;
  $("#dayLabel").setAttribute("aria-expanded", String(open));
  if (open) {
    const d = keyToDate(currentDay);
    calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    cal.hidden = false;
    cal.classList.remove("closing"); void cal.offsetWidth; cal.classList.add("opening");
    renderCal(0);
  } else if (!cal.hidden) {
    if (reducedMotion.matches) { cal.hidden = true; return; }
    cal.classList.remove("opening");
    cal.classList.add("closing");
    cal.addEventListener("animationend", () => { cal.hidden = true; cal.classList.remove("closing"); }, { once: true });
  }
}

function fastsByDay() {
  const map = new Map();
  for (const f of store.fasting.history) {
    if (f.end - f.start < f.targetH * 3600e3) continue;
    map.set(dateKey(new Date(f.end)), true);
  }
  return map;
}

/**
 * Cambio de mes: cada punto del mes nuevo sale de donde estaba un punto del anterior
 * y viaja a su sitio en oleada, igual que los granos de las vistas.
 */
function regroupDots(grid, oldRects, dir) {
  const dots = [...grid.querySelectorAll(".dot")];
  const order = dir < 0 ? [...dots].reverse() : dots;
  order.forEach((dot, j) => {
    const to = dot.getBoundingClientRect();
    const from = oldRects[Math.floor((j / order.length) * oldRects.length)] || oldRects[0];
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const sc = to.width ? Math.max(0.2, from.width / to.width) : 1;
    dot.animate(
      [{ transform: `translate(${dx}px, ${dy}px) scale(${sc})` }, { transform: "none" }],
      { duration: 650, delay: (j / order.length) * 380, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
  });
  for (const n of grid.querySelectorAll(".n")) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 250, fill: "backwards" });
}

function renderCal(dir = 0) {
  const today = dateKey(new Date());
  const goal = store.settings.goal;
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const title = calMonth.toLocaleDateString(locale, { month: "long", year: "numeric" });
  scrambleTo($("#calMonth"), title.charAt(0).toUpperCase() + title.slice(1), 450);
  $("#calNext").disabled = dateKey(new Date(y, m + 1, 1)) > today;

  const fasts = fastsByDay();
  const daysIn = new Date(y, m + 1, 0).getDate();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7; // lunes primero
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h("span", { class: "cal-pad" }));
  let logged = 0, sum = 0, inGoal = 0, fastsDone = 0, balance = 0;
  const tdee = store.profile?.tdee ?? goal;
  for (let d = 1; d <= daysIn; d++) {
    const key = dateKey(new Date(y, m, d));
    const kcal = dayTotal(key);
    const has = entriesOf(key).length > 0;
    const ratio = kcal / goal;
    const cls = ["cal-day"];
    if (key === today) cls.push("today");
    if (key === currentDay) cls.push("sel");
    if (fasts.get(key)) { cls.push("fasted"); fastsDone++; }
    let dotCls = "";
    if (has) {
      logged++; sum += kcal;
      if (key !== today) balance += kcal - tdee;
      if (Math.abs(ratio - 1) <= 0.1) { inGoal++; dotCls = "f"; }
      else dotCls = ratio > 1.1 ? "o" : "s";
    }
    const size = has ? Math.max(4, Math.min(1.25, Math.sqrt(ratio)) * 16) : 2;
    cells.push(h("button", {
      class: cls.join(" "), type: "button", disabled: key > today,
      style: `--i:${d};--s:${size}px`,
      "aria-label": `${d}: ${has ? fmt(kcal) + " kcal" : t("sin registro")}${fasts.get(key) ? t(", ayuno completado") : ""}`,
      onclick: () => {
        const delta = key < currentDay ? -1 : 1;
        currentDay = key;
        field.morph(delta);
        render();
        toggleCal(false);
      },
    }, h("span", { class: "n" }, String(d)), h("i", { class: "dot " + dotCls })));
  }
  const grid = $("#calGrid");
  const oldDots = dir ? [...grid.querySelectorAll(".dot")].map((d) => d.getBoundingClientRect()) : [];
  grid.style.setProperty("--dir", String(dir));
  grid.classList.remove("swap");
  if (!oldDots.length) { void grid.offsetWidth; grid.classList.add("swap"); }
  grid.replaceChildren(...cells);
  if (oldDots.length && !reducedMotion.matches) regroupDots(grid, oldDots, dir);

  const kg = balance / 7700;
  const stat = (dt, dd) => [h("dt", {}, dt), h("dd", {}, dd)];
  $("#calStats").replaceChildren(
    ...stat(t("Días con registro"), `${logged} / ${daysIn}`),
    ...stat(t("Media diaria"), logged ? `${fmt(sum / logged)} kcal` : "—"),
    ...stat(t("Días en objetivo (±10 %)"), String(inGoal)),
    ...stat(t("Ayunos completados"), String(fastsDone)),
    ...stat(t("Balance estimado"), logged ? `${kg >= 0 ? "+" : "−"}${Math.abs(units().weight === "lb" ? kg * LB_KG : kg).toLocaleString(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} ${units().weight}` : "—"),
  );
}

$("#calPrev").onclick = () => { sound.play("select", 1); calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCal(-1); };
$("#calNext").onclick = () => { sound.play("select", 3); calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCal(1); };
$("#calClose").onclick = () => toggleCal(false);
$("#calToday").onclick = () => {
  const today = dateKey(new Date());
  if (currentDay !== today) { currentDay = today; field.morph(1); render(); }
  toggleCal(false);
};
// Atajos de teclado (sobre todo para ordenador): ← → día, 1–4 vista, N añadir, C calendario.
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector("dialog[open]") || document.getElementById("intro")?.isConnected && !$("#intro").hidden) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  const k = e.key.toLowerCase();
  if (k === "arrowleft") $("#prevDay").click();
  else if (k === "arrowright") { if (!$("#nextDay").disabled) $("#nextDay").click(); }
  else if (/^[1-4]$/.test(k)) setMode(MODES[+k - 1].id);
  else if (k === "n") $("#openAdd").click();
  else if (k === "c") $("#dayLabel").click();
  else return;
  e.preventDefault();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#cal").hidden && !document.querySelector("dialog[open]")) toggleCal(false); });

// ---------- Ayuno intermitente ----------

const fastRing = new FastRing($("#fastRing"));
const F = () => store.fasting;
const targetH = () => (F().protocol === "custom" ? F().customH : PROTOCOLS.find((p) => p.id === F().protocol)?.h ?? 16);
const fastBlocked = () => (store.profile?.age ?? 99) < 18;

function hhmm(d) { return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }); }

/** Ventana para comer de hoy según la hora de inicio elegida. */
function eatingWindow(ref = new Date()) {
  const [wh, wm] = F().windowStart.split(":").map(Number);
  const open = new Date(ref); open.setHours(wh, wm, 0, 0);
  const len = Math.max(0, 24 - targetH());
  const close = new Date(open.getTime() + len * 3600e3);
  return { open, close, len };
}

function startFast() {
  if (fastBlocked()) return toast(t("El ayuno no está disponible para menores de 18 años."));
  F().current = { start: Date.now(), targetH: targetH(), notified: false };
  save();
  renderFast(true);
  sound.play("fastStart");
  toast(t("Ayuno de {h} h en marcha", { h: targetH() }));
}

function endFast() {
  const c = F().current;
  if (!c) return;
  const end = Date.now();
  sound.play("fastEnd");
  if (end - c.start > 60e3) F().history.unshift({ start: c.start, end, targetH: c.targetH });
  F().history = F().history.slice(0, 400);
  F().current = null;
  save();
  const done = end - c.start >= c.targetH * 3600e3;
  renderFast(true);
  toast(t(done ? "Ayuno completado: {d}" : "Ayuno terminado: {d}", { d: fmtDuration(end - c.start, false) }));
}

function renderFast(bump = false) {
  const c = F().current;
  $("#fastProtoTxt").textContent = F().protocol === "custom" ? `${F().customH}:${Math.max(0, 24 - F().customH)}` : F().protocol;
  const now = Date.now();
  const time = $("#fastTime");
  if (c) {
    const el = now - c.start;
    const hrs = el / 3600e3;
    const end = new Date(c.start + c.targetH * 3600e3);
    const left = end - now;
    $("#fastState").textContent = t(hrs >= c.targetH ? "Objetivo superado" : "En ayuno");
    time.textContent = fmtDuration(el);
    const sameDay = dateKey(end) === dateKey(new Date());
    $("#fastSub").textContent = left > 0
      ? t(sameDay ? "Faltan {left} · termina a las {time}" : "Faltan {left} · termina mañana a las {time}", { left: fmtDuration(left, false), time: hhmm(end) })
      : t("Meta de {h} h cumplida hace {d}", { h: c.targetH, d: fmtDuration(-left, false) });
    $("#fastStage").textContent = ""; // la fase se explica debajo, en su tarjeta
    $("#fastToggle .lbl").textContent = t("Terminar ayuno");
    setIcon($("#fastToggle"), "check");
    fastRing.set({ active: true, elapsedH: hrs, targetH: c.targetH });
    renderPhases(hrs, true, c.targetH);
    if (hrs >= c.targetH && !c.notified) {
      c.notified = true; save();
      navigator.vibrate?.([80, 60, 80]);
      toast(t("¡{h} h de ayuno cumplidas!", { h: c.targetH }));
    }
  } else {
    const w = eatingWindow();
    const n = new Date();
    $("#fastState").textContent = t("Sin ayuno");
    time.textContent = "00:00:00";
    $("#fastSub").textContent = w.len > 0
      ? (n >= w.open && n < w.close ? t("Ventana para comer abierta hasta las {time}", { time: hhmm(w.close) }) : t("Ventana para comer: {a}–{b}", { a: hhmm(w.open), b: hhmm(w.close) }))
      : t("Ayuno de 24 h o más");
    $("#fastStage").textContent = t(fastBlocked() ? "No disponible para menores de 18 años." : "Pulsa empezar cuando termines tu última comida.");
    $("#fastToggle .lbl").textContent = t("Empezar ayuno");
    setIcon($("#fastToggle"), "play");
    fastRing.set({ active: false, elapsedH: 0, targetH: targetH() });
    renderPhases(0, false, targetH());
  }
  $("#fastToggle").disabled = fastBlocked() && !c;
  if (bump) { time.classList.remove("pulse"); void time.offsetWidth; time.classList.add("pulse"); }
}

// ----- Fases del ayuno: la actual, la línea de tiempo y el detalle -----

let fpSel = null;   // fase que la persona ha tocado (null = la actual)
let fpKey = "";
const rangeOf = (st) => (st.to == null ? `+${st.from} h` : `${st.from === 12 ? "~12" : st.from}–${st.to} h`);
// Posición en la línea: 0–24 h ocupa el 80 %; de 24 a 48 h, el 20 % restante.
const fpPos = (hrs) => (hrs <= 24 ? (hrs / 24) * 80 : 80 + (Math.min(hrs, 48) - 24) / 24 * 20);

function renderPhases(hrs, active, target) {
  const cur = active ? stageIndex(hrs) : -1;
  const sel = fpSel ?? Math.max(0, cur);
  const key = `${cur}|${sel}|${target}|${active}`;
  if (key !== fpKey) {
    const changedSel = fpKey && fpKey.split("|")[1] !== String(sel);
    fpKey = key;
    // Tarjeta de la fase actual (o un resumen antes de empezar)
    const st = STAGES[Math.max(0, cur)];
    $("#fpNow").replaceChildren(...(active
      ? [h("span", { class: "label-s" }, `${t("Fase {i} de {n}", { i: cur + 1, n: STAGES.length })} · ${rangeOf(st)}`),
         h("strong", { class: "fp-name" }, t(st.name)),
         h("div", { class: "fp-bar" }, h("i", { id: "fpFill" })),
         h("p", { class: "note", id: "fpWhen" })]
      : [h("span", { class: "label-s" }, t("Tu ayuno de {h} h", { h: target })),
         h("strong", { class: "fp-name" }, t("{n} fases", { n: STAGES.filter((s) => s.from < target).length })),
         h("p", { class: "note" }, t("Toca una fase para ver qué ocurre en tu cuerpo."))]));
    // Línea de tiempo
    const segs = STAGES.map((s, i) => {
      const a = fpPos(s.from), b = fpPos(s.to ?? 48);
      return h("button", {
        type: "button", class: "fp-seg" + (active && i < cur ? " done" : ""),
        style: `left:${a}%;width:${b - a}%`, "aria-pressed": String(i === sel),
        "aria-label": `${t("Fase {i} de {n}", { i: i + 1, n: STAGES.length })}: ${t(s.name)} (${rangeOf(s)})`,
        onclick: () => { fpSel = i === fpSel ? null : i; renderFast(); },
      }, h("b", {}, String(i + 1)), h("span", { class: "rg" }, rangeOf(s)));
    });
    const goal = h("b", { class: fpPos(target) > 70 ? "fp-goal flip" : "fp-goal", style: `left:${fpPos(target)}%`, "data-label": t("Meta {h} h", { h: target }) });
    const mark = h("i", { class: "fp-mark", id: "fpMark", "data-label": t("Ahora"), hidden: !active });
    $("#fpLine").replaceChildren(...segs, goal, mark);
    // Detalle de la fase elegida
    const d = STAGES[sel];
    const box = $("#fpDetail");
    box.replaceChildren(
      h("span", { class: "label-s" }, `${t("Fase {i} de {n}", { i: sel + 1, n: STAGES.length })} · ${rangeOf(d)}${sel === cur ? " · " + t("Ahora") : ""}`),
      h("h3", { class: "fp-dname" }, t(d.name)),
      h("p", { class: "fp-lead serif-it" }, t(d.text)),
      h("span", { class: "label-s" }, t("Qué ocurre")),
      h("ul", {}, d.what.map((x) => h("li", {}, t(x)))),
      h("span", { class: "label-s" }, t("Qué puedes notar")),
      h("p", {}, t(d.feel)),
      h("span", { class: "label-s" }, t("Consejo")),
      h("p", {}, t(d.tip)),
      h("p", { class: "note" }, t("¿Y la autofagia? En personas aún no se sabe a qué hora del ayuno empieza: casi todos los datos vienen de animales."), " ",
        h("a", { href: legalHref("ciencia.html") }, t("Fuentes"))),
    );
    if (changedSel && !reducedMotion.matches) { box.classList.remove("swap"); void box.offsetWidth; box.classList.add("swap"); }
  }
  // Lo que cambia cada segundo
  if (active) {
    const st = STAGES[cur], next = STAGES[cur + 1];
    const span = (st.to ?? 48) - st.from;
    const p = Math.min(1, (hrs - st.from) / span);
    $("#fpFill").style.setProperty("--p", `${p * 100}%`);
    $("#fpWhen").textContent = [
      t("En esta fase desde hace {d}", { d: fmtDuration((hrs - st.from) * 3600e3, false) }),
      next ? t("Siguiente: {name} en {d}", { name: t(next.name), d: fmtDuration((next.from - hrs) * 3600e3, false) }) : t("Última fase"),
    ].join(" · ");
    $("#fpMark").style.left = `${fpPos(hrs)}%`;
  }
}

$("#fastToggle").onclick = () => {
  if (F().current) {
    if (confirm(t("¿Terminar el ayuno ahora?"))) endFast();
  } else startFast();
};
setInterval(() => { if (!document.hidden && F().current) renderFast(); }, 1000);

// ----- Hoja del ayuno -----

const fastSheet = $("#fastSheet");
let pickProto = null;

function toLocalInput(ms) {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60e3);
  return d.toISOString().slice(0, 16);
}

function renderFastSheet() {
  pickProto = F().protocol;
  $("#fastPick").replaceChildren(...PROTOCOLS.map((p) =>
    h("button", { type: "button", "aria-pressed": String(p.id === pickProto), onclick: (ev) => {
      pickProto = p.id;
      for (const b of $("#fastPick").children) b.setAttribute("aria-pressed", String(b === ev.currentTarget));
      $("#fastCustomWrap").hidden = p.id !== "custom";
    } }, h("b", {}, p.id === "custom" ? t("A medida") : p.id), h("span", {}, t(p.hint)))));
  $("#fastCustomWrap").hidden = pickProto !== "custom";
  $("#fastCustom").value = F().customH;
  $("#fastWindow").value = F().windowStart;
  $("#fastCurrent").hidden = !F().current;
  if (F().current) $("#fastStart").value = toLocalInput(F().current.start);
  const w = eatingWindow();
  $("#fastWindowNote").textContent = w.len > 0 ? t("Ventana para comer: {a}–{b} ({n} h)", { a: hhmm(w.open), b: hhmm(w.close), n: w.len }) : t("Sin ventana diaria: ayuno de 24 h o más.");
  $("#fastWarn").closest(".warn").classList.toggle("strong", fastBlocked());

  const hist = F().history;
  const done = hist.filter((f) => f.end - f.start >= f.targetH * 3600e3);
  const avg = hist.length ? hist.reduce((s, f) => s + (f.end - f.start), 0) / hist.length : 0;
  const longest = hist.reduce((m, f) => Math.max(m, f.end - f.start), 0);
  // Racha: días seguidos (hasta hoy o ayer) con un ayuno completado.
  const byDay = fastsByDay();
  let streak = 0, k = dateKey(new Date());
  if (!byDay.get(k)) k = shiftDay(k, -1);
  while (byDay.get(k)) { streak++; k = shiftDay(k, -1); }
  const stat = (dt, dd) => [h("dt", {}, dt), h("dd", {}, dd)];
  $("#fastStats").replaceChildren(
    ...stat(t("Ayunos"), String(hist.length)),
    ...stat(t("Completados"), hist.length ? `${Math.round((done.length / hist.length) * 100)} %` : "—"),
    ...stat(t("Duración media"), hist.length ? fmtDuration(avg, false) : "—"),
    ...stat(t("Más largo"), hist.length ? fmtDuration(longest, false) : "—"),
    ...stat(t("Racha actual"), t(streak === 1 ? "{n} día" : "{n} días", { n: streak })),
  );

  const last = hist.slice(0, 10).reverse();
  const maxH = Math.max(24, ...last.map((f) => (f.end - f.start) / 3600e3));
  $("#fastBars").replaceChildren(...(last.length ? last.map((f, i) => {
    const hrs = (f.end - f.start) / 3600e3;
    return h("div", { class: "fbar", style: `--i:${i}` },
      h("span", { class: "mono" }, new Date(f.end).toLocaleDateString(locale, { day: "2-digit", month: "short" }).replace(/\./g, "")),
      h("span", { class: "track" },
        h("i", { class: hrs >= f.targetH ? "fill ok" : "fill", style: `width:${(hrs / maxH) * 100}%` }),
        h("b", { class: "goal", style: `left:${(f.targetH / maxH) * 100}%` })),
      h("span", { class: "mono" }, `${fmt1(hrs)} h`));
  }) : [h("p", { class: "empty" }, icon("chart"), t("Aún no hay ayunos terminados."))]));

  $("#fastStages").replaceChildren(...STAGES.map((st) => h("li", {}, h("b", {}, `${st.from === 12 ? "~12" : st.from} h`), h("span", {}, h("strong", {}, t(st.name)), " · ", t(st.text)))));

  $("#fastHistory").replaceChildren(...(hist.length ? hist.slice(0, 30).map((f, i) => {
    const ok = f.end - f.start >= f.targetH * 3600e3;
    return h("li", { style: `--i:${i}` },
      h("span", {}, `${new Date(f.start).toLocaleString(locale, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/\./g, "")} → ${hhmm(new Date(f.end))}`),
      h("span", { class: "mono" }, `${fmtDuration(f.end - f.start, false)} / ${f.targetH} h ${ok ? "✓" : ""}`),
      h("button", { type: "button", class: "del icon-btn", "aria-label": t("Borrar ayuno"), onclick: () => {
        if (!confirm(t("¿Borrar este ayuno del historial?"))) return;
        F().history.splice(F().history.indexOf(f), 1);
        save(); renderFastSheet();
      } }, icon("delete")));
  }) : [h("li", { class: "empty" }, icon("clock"), t("Aquí aparecerán tus ayunos cuando termines el primero."))]));
}

function openFastSheet(origin) { renderFastSheet(); openSheet(fastSheet, origin); }
$("#fastOpen").onclick = (ev) => openFastSheet(ev.currentTarget);
$("#fastProto").onclick = (ev) => openFastSheet(ev.currentTarget);

$("#fastForm").onsubmit = (ev) => {
  ev.preventDefault();
  if (pickProto === "custom") {
    const v = validNum($("#fastCustom").value, 10, 48);
    if (v == null || !Number.isInteger(v)) return toast(t("Las horas deben ser un número entero entre 10 y 48."));
    if (v > 24 && !confirm(t("Los ayunos de más de 24 horas deben hacerse solo con supervisión médica. ¿Guardar igualmente?"))) return;
    F().customH = v;
  }
  F().protocol = pickProto;
  if (/^\d{2}:\d{2}$/.test($("#fastWindow").value)) F().windowStart = $("#fastWindow").value;
  if (F().current) {
    const t = new Date($("#fastStart").value).getTime();
    if (!Number.isFinite(t) || t > Date.now() || Date.now() - t > 72 * 3600e3) return toast(t("El inicio debe estar en las últimas 72 horas."));
    F().current.start = t;
    F().current.notified = false;
  }
  save();
  renderFast(true);
  closeSheet(fastSheet);
  setTimeout(() => toast(t("Ayuno guardado")), 500);
};

// ---------- Hojas con revelado circular ----------

function openSheet(dlg, originEl) {
  const c = originEl ? centerOf(originEl) : { x: innerWidth / 2, y: innerHeight };
  // Si el botón está fuera de la pantalla, el círculo nace en el borde más cercano.
  const o = { x: Math.min(innerWidth, Math.max(0, c.x)), y: Math.min(innerHeight, Math.max(0, c.y)) };
  dlg.style.setProperty("--ox", `${o.x}px`);
  dlg.style.setProperty("--oy", `${o.y}px`);
  dlg.classList.remove("closing");
  sound.play("open");
  dlg.showModal();
  // En ordenador las hojas son un panel lateral: el círculo nace donde está el botón, relativo al panel.
  const r = dlg.getBoundingClientRect();
  if (r.left > 0) { dlg.style.setProperty("--ox", `${o.x - r.left}px`); dlg.style.setProperty("--oy", `${o.y - r.top}px`); }
  dlg.scrollTop = 0;
  // Con la hoja cubriendo la pantalla, el lienzo se pausa para ahorrar batería.
  setTimeout(() => { if (dlg.open) field.paused = true; }, 800);
}

function closeSheet(dlg) {
  if (!dlg.open || dlg.classList.contains("closing")) return;
  sound.play("close");
  field.paused = phone.matches && document.documentElement.dataset.tab !== "hoy";
  field.kick();
  const done = () => {
    dlg.classList.remove("closing");
    dlg.close();
    if (vizDirty && !document.querySelector("dialog[open]")) {
      pushViz(centerOf($("#openAdd")));
    }
  };
  if (reducedMotion.matches) return done();
  dlg.classList.add("closing");
  dlg.addEventListener("animationend", done, { once: true });
}

for (const dlg of document.querySelectorAll("dialog")) {
  dlg.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-close]")) closeSheet(dlg);
  });
  dlg.addEventListener("cancel", (ev) => {
    ev.preventDefault();
    if (dlg.id === "onboard" && !store.profile) return; // el registro es obligatorio la primera vez
    closeSheet(dlg);
  });
}

// ---------- Hoja "Añadir" ----------

const addSheet = $("#addSheet");
const mealSelect = $("#mealSelect");
mealSelect.replaceChildren(...MEALS.map((m) => h("option", { value: m }, t(m))));

function openAdd(origin, meal) {
  mealSelect.value = meal && MEALS.includes(meal) ? meal : defaultMeal();
  hideConfirm();
  renderRecents();
  openSheet(addSheet, origin);
}
$("#openAdd").onclick = (ev) => openAdd(ev.currentTarget);

// ----- Recientes: lo último que has comido, a un toque -----

function recentFoods(limit = 12) {
  const seen = new Map();
  for (const day of Object.keys(store.days).sort().reverse().slice(0, 60)) {
    for (const e of [...store.days[day]].reverse()) {
      const key = foodKey(e.name);
      if (!seen.has(key)) seen.set(key, e);
      if (seen.size >= limit) return [...seen.values()];
    }
  }
  return [...seen.values()];
}

function renderRecents() {
  const list = recentFoods();
  $("#recentsBox").hidden = list.length === 0;
  $("#recents").replaceChildren(...list.map((e) =>
    h("button", {
      type: "button", class: "recent",
      onclick: () => showConfirm({
        name: e.name, meta: t("Reciente"), kcal100: e.kcal100, source: e.source, estimated: e.estimated,
        qty: e.unit ? e.qty : e.grams, unit: e.unit || "g", units: e.units, grams: e.grams,
      }),
    },
    h("span", { class: "recent-name" }, e.name),
    h("span", { class: "mono" }, `${fmtQty(e)} · ${fmt(kcalOf(e.grams, e.kcal100))} kcal`))));
}
addSheet.addEventListener("close", stopScan);

const TABS = ["ai", "search", "barcode", "manual"];
function selectTab(name) {
  if (document.querySelector(`.tabs button[data-tab="${name}"]`)?.getAttribute("aria-selected") === "false") sound.play("select", TABS.indexOf(name));
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of document.querySelectorAll(".tab-panel")) p.hidden = p.dataset.panel !== name;
  $(".tabs .tab-ink").style.transform = `translateX(${TABS.indexOf(name) * 100}%)`;
  const panel = document.querySelector(`[data-panel="${name}"]`);
  // Reanimar la entrada del panel
  for (const [i, el] of [...panel.children].entries()) {
    el.style.animation = "none"; void el.offsetWidth;
    el.style.animation = `rise .6s var(--ease) both ${i * 70}ms`;
  }
  hideConfirm();
  if (name !== "barcode") stopScan();
}
for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => selectTab(b.dataset.tab);

// ----- Confirmar un producto (Buscar / Código) -----

let pending = null;
let pendingQ = null;
function showConfirm(item) {
  pending = item;
  $("#confirmName").textContent = item.name;
  $("#confirmMeta").textContent = `${item.meta ? item.meta + " · " : ""}${fmt1(item.kcal100)} kcal/100 g · ${t(item.source)}`;
  // Productos: ración y envase (si Open Food Facts o USDA los traen). Recientes: su propia medida.
  const units = item.units ?? [
    item.servingG && { name: t("ración"), grams: item.servingG },
    item.packageG && item.packageG !== item.servingG && { name: t("envase"), grams: item.packageG },
  ].filter(Boolean);
  const start = item.unit ? item : units.length && item.servingG ? { qty: 1, unit: units[0].name } : { qty: 100, unit: "g" };
  pendingQ = makeQty(item.name, { ...start, units, grams: item.grams });
  $("#confirmQty").replaceChildren(qtyEditor(pendingQ, item.name, updateConfirm));
  updateConfirm();
  const box = $("#confirmBox");
  box.hidden = false;
  box.style.animation = "none"; void box.offsetWidth; box.style.animation = "";
  box.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "center" });
}
function hideConfirm() { pending = null; pendingQ = null; $("#confirmBox").hidden = true; }
function updateConfirm() {
  if (!pending || !pendingQ) return;
  $("#confirmKcal").textContent = fmt(kcalOf(pendingQ.grams, pending.kcal100));
}
$("#confirmCancel").onclick = hideConfirm;
$("#confirmAdd").onclick = () => {
  const g = pendingQ && validNum(pendingQ.grams, 1, 5000);
  if (!pending || g == null) return toast(t("Indica la cantidad (1–5000 g en total)."));
  addEntries([{
    meal: mealSelect.value, name: pending.name, grams: g, kcal100: pending.kcal100, source: pending.source,
    ...(pending.estimated ? { estimated: true } : {}), ...qtyFields(pendingQ),
  }]);
  toast(t("Añadido: {name}", { name: pending.name }));
  hideConfirm();
};

// ----- IA -----

let aiItems = [];

// ----- Foto del plato -----
// Se reduce en el móvil (máx. 1024 px, JPEG) antes de enviarla y no se guarda en ningún sitio.

let photoData = null;
const AI_PLACEHOLDER = $("#aiText").placeholder;

async function shrinkPhoto(file, max = 1024) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode(); // los navegadores actuales ya aplican la orientación EXIF
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = h("canvas", { width: Math.max(1, Math.round(img.naturalWidth * s)), height: Math.max(1, Math.round(img.naturalHeight * s)) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function setPhoto(data) {
  photoData = data;
  $("#photoPrev").hidden = !data;
  $("#photoImg").src = data || "";
  $("#photoPick span").textContent = t(data ? "Cambiar foto" : "Foto del plato");
  $("#aiText").placeholder = data ? t("Opcional: añade detalles (p. ej. «el arroz era integral», «solo me comí la mitad»)") : AI_PLACEHOLDER;
}

$("#photoInput").onchange = async (ev) => {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  try {
    setPhoto(await shrinkPhoto(file));
    sound.play("add");
  } catch {
    setPhoto(null);
    toast(t("No se ha podido leer la foto. Prueba con otra."));
  }
};
$("#photoClear").onclick = () => setPhoto(null);

$("#aiRun").onclick = async () => {
  const text = $("#aiText").value.trim();
  if (!text && !photoData) return toast(t("Escribe qué has comido o haz una foto."));
  const btn = $("#aiRun");
  const label = btn.querySelector(".btn-text");
  btn.disabled = true;
  btn.classList.add("busy");
  const stop = scrambleLoop(label, t(photoData ? "Mirando la foto" : "Analizando"));
  try {
    const data = await api("/api/analyze", { method: "POST", body: JSON.stringify({ text, lang, ...(photoData ? { image: photoData } : {}) }) });
    aiItems = (data.items || []).map((it) => {
      const sel = it.selected >= 0 ? it.selected : -1;
      return {
        name: it.name,
        q: makeQty(it.name, { qty: it.qty, unit: it.unit, units: it.units, grams: it.grams }),
        gramsEstimated: it.gramsEstimated,
        candidates: it.candidates || [],
        aiKcal: it.aiKcalPer100g,
        selected: sel,
        kcal100: sel >= 0 ? it.candidates[sel].kcalPer100g : it.aiKcalPer100g,
        manual: false,
      };
    });
    if (aiItems.length === 0) toast(t(data.note || "No he reconocido ningún alimento."));
    renderAi();
  } catch (err) {
    toast(err.message);
  } finally {
    stop();
    label.textContent = t("Calcular");
    btn.disabled = false;
    btn.classList.remove("busy");
  }
};

function sourceOf(it) {
  if (it.manual) return { label: "Manual", estimated: false };
  if (it.selected >= 0) return { label: "USDA", estimated: false };
  return { label: "IA", estimated: true };
}

function renderAi() {
  const box = $("#aiResults");
  if (aiItems.length === 0) return box.replaceChildren();

  const totalOut = h("strong");
  const updateTotal = () => {
    const sum = aiItems.reduce((s, it) => s + (it.kcal100 != null && it.q.grams > 0 ? kcalOf(it.q.grams, it.kcal100) : 0), 0);
    countTo(totalOut, sum);
  };

  const cards = aiItems.map((it, i) => {
    const kcalOut = h("span");
    const eq = h("div", { class: "ai-eq" });
    const tagSlot = h("span");
    const refresh = () => {
      const ok = it.kcal100 != null && it.q.grams > 0;
      kcalOut.textContent = ok ? fmt(kcalOf(it.q.grams, it.kcal100)) : "—";
      eq.textContent = ok
        ? `${fmt1(it.q.grams)} g × ${fmt1(it.kcal100)} kcal/100 g = ${fmt(kcalOf(it.q.grams, it.kcal100))} kcal`
        : t("Faltan datos: escribe las kcal/100 g");
      const s = sourceOf(it);
      tagSlot.replaceChildren(h("span", { class: s.estimated ? "tag est" : "tag" }, s.estimated ? t("estimado por IA") : t(s.label)));
      updateTotal();
    };

    const select = h("select", { "aria-label": t("Fuente de datos") },
      it.candidates.map((c, j) => h("option", { value: String(j) }, `USDA · ${c.description} (${fmt1(c.kcalPer100g)} kcal/100 g)`)),
      h("option", { value: "-1" }, it.aiKcal != null ? t("Estimación de la IA ({k} kcal/100 g)", { k: fmt1(it.aiKcal) }) : t("Sin coincidencia: escribe las kcal/100 g")),
    );
    select.value = String(it.selected);

    const kcalInput = h("input", { type: "number", inputMode: "decimal", min: "0", max: "950", step: "any", value: it.kcal100 ?? "" });

    select.onchange = () => {
      it.selected = Number(select.value);
      it.manual = false;
      it.kcal100 = it.selected >= 0 ? it.candidates[it.selected].kcalPer100g : it.aiKcal;
      kcalInput.value = it.kcal100 ?? "";
      refresh();
    };
    kcalInput.oninput = () => { it.kcal100 = validNum(kcalInput.value, 0, 950); it.manual = true; refresh(); };

    const card = h("div", { class: "ai-item", style: `--i:${i}` },
      h("div", { class: "ai-item-head" },
        h("div", {}, h("div", { class: "ai-item-name" }, it.name), tagSlot),
        h("div", { class: "ai-item-kcal" }, kcalOut, h("small", {}, "kcal")),
        h("button", { class: "ai-remove icon-btn", type: "button", "aria-label": t("Quitar"), onclick: () => { aiItems.splice(i, 1); renderAi(); } }, icon("delete"))),
      eq,
      qtyEditor(it.q, it.name, refresh, { estimated: it.gramsEstimated }),
      select,
      h("div", { class: "row" },
        h("label", { class: "field" }, h("span", {}, "kcal / 100 g"), kcalInput)),
    );
    queueMicrotask(refresh);
    return card;
  });

  const addAll = h("button", { class: "btn solid", type: "button", onclick: () => {
    const bad = aiItems.find((it) => it.kcal100 == null || !(it.q.grams >= 1));
    if (bad) return toast(t("Revisa \"{name}\": faltan gramos o kcal.", { name: bad.name }));
    addEntries(aiItems.map((it) => {
      const s = sourceOf(it);
      return { meal: mealSelect.value, name: it.name, grams: it.q.grams, kcal100: it.kcal100, source: s.label, estimated: s.estimated, ...qtyFields(it.q) };
    }));
    const n = aiItems.length;
    aiItems = [];
    $("#aiText").value = "";
    setPhoto(null);
    renderAi();
    closeSheet(addSheet);
    setTimeout(() => toast(t(n === 1 ? "{n} alimento añadido" : "{n} alimentos añadidos", { n })), 550);
  } }, icon("check"), t("Añadir al diario"));

  box.replaceChildren(...cards,
    h("div", { class: "ai-total" }, h("div", { class: "sum" }, h("span", {}, t("Total (kcal)")), totalOut), addAll));
}

// ----- Buscar (Open Food Facts) -----

$("#searchForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const q = $("#searchInput").value.trim();
  const list = $("#searchResults");
  hideConfirm();
  const msg = h("li", { class: "msg" }, "…");
  list.replaceChildren(msg);
  const stop = scrambleLoop(msg, t("Buscando en Open Food Facts"));
  try {
    const { products } = await api(`/api/off/search?q=${encodeURIComponent(q)}&lang=${lang}`);
    stop();
    if (!products.length) return list.replaceChildren(h("li", { class: "msg" }, icon("info"), t("Sin resultados con calorías. Prueba otro nombre o usa la IA.")));
    list.replaceChildren(...products.map((p, i) => {
      const meta = [p.brand, p.quantity].filter(Boolean).join(" · ");
      return h("li", { style: `--i:${i}` }, h("button", { onclick: () => showConfirm({ name: p.name, meta, kcal100: p.kcalPer100g, source: srcLabel(p.source), servingG: p.servingG, packageG: p.packageG }) },
        h("span", { class: "t" }, p.name),
        h("span", { class: "sub" }, meta || "—"),
        h("span", { class: "k" }, fmt(p.kcalPer100g), h("small", {}, "kcal/100 g"))));
    }));
  } catch (err) {
    stop();
    list.replaceChildren(h("li", { class: "msg" }, icon("alert"), err.message));
  }
};

// ----- Código de barras -----

async function lookupBarcode(code) {
  const status = $("#barcodeStatus");
  const stop = scrambleLoop(status, t("Buscando {code}", { code }));
  try {
    const { product, missingNutrition } = await api(`/api/off/product/${encodeURIComponent(code)}?lang=${lang}`);
    stop();
    if (!product) {
      status.textContent = missingNutrition
        ? t("El producto existe pero no tiene calorías registradas. Usa la pestaña Manual.")
        : t("Producto no encontrado en Open Food Facts ni en la base de AESAN. Usa la pestaña Manual.");
      return;
    }
    status.textContent = "";
    showConfirm({ name: product.name, meta: [product.brand, product.quantity].filter(Boolean).join(" · "), kcal100: product.kcalPer100g, source: srcLabel(product.source), servingG: product.servingG, packageG: product.packageG });
  } catch (err) {
    stop();
    status.textContent = err.message;
  }
}

$("#barcodeForm").onsubmit = (ev) => {
  ev.preventDefault();
  const code = $("#barcodeInput").value.trim();
  if (!/^\d{6,14}$/.test(code)) return toast(t("El código debe tener entre 6 y 14 cifras."));
  lookupBarcode(code);
};

let scanStream = null;
let scanTimer = null;

async function getDetector() {
  const formats = ["ean_13", "ean_8", "upc_a", "upc_e"];
  if ("BarcodeDetector" in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      if (formats.some((f) => supported.includes(f))) return new window.BarcodeDetector({ formats });
    } catch { /* se usa el polyfill */ }
  }
  // Safari en iPhone no tiene BarcodeDetector: se carga un polyfill (ZXing en WebAssembly).
  const mod = await import("https://cdn.jsdelivr.net/npm/barcode-detector@3/pure/+esm");
  return new mod.BarcodeDetector({ formats });
}

$("#scanStart").onclick = async () => {
  const status = $("#barcodeStatus");
  hideConfirm();
  if (!navigator.mediaDevices?.getUserMedia) return (status.textContent = t("Este navegador no permite usar la cámara."));
  status.textContent = t("Abriendo cámara…");
  try {
    const detector = await getDetector();
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    const video = $("#scanVideo");
    video.srcObject = scanStream;
    await video.play();
    $("#scanner").hidden = false;
    $("#scanStart").hidden = true;
    status.textContent = t("Apunta al código de barras.");
    const tick = async () => {
      if (!scanStream) return;
      try {
        const codes = await detector.detect(video);
        const hit = codes.find((c) => /^\d{6,14}$/.test(c.rawValue));
        if (hit) {
          navigator.vibrate?.(60);
          stopScan();
          $("#barcodeInput").value = hit.rawValue;
          return lookupBarcode(hit.rawValue);
        }
      } catch { /* fotograma no válido: se reintenta */ }
      scanTimer = setTimeout(tick, 250);
    };
    tick();
  } catch (err) {
    stopScan();
    status.textContent = err?.name === "NotAllowedError"
      ? t("Permiso de cámara denegado. Actívalo en Ajustes del iPhone o escribe el código.")
      : t("No se pudo iniciar el escáner. Escribe el código a mano.");
  }
};
$("#scanStop").onclick = stopScan;

function stopScan() {
  clearTimeout(scanTimer);
  scanStream?.getTracks().forEach((t) => t.stop());
  scanStream = null;
  const video = $("#scanVideo");
  if (video) video.srcObject = null;
  $("#scanner").hidden = true;
  $("#scanStart").hidden = false;
}

// ----- Manual -----

$("#manualForm").onsubmit = (ev) => {
  ev.preventDefault();
  const name = $("#manName").value.trim();
  const g = validNum($("#manGrams").value, 1, 5000);
  const k = validNum($("#manKcal").value, 0, 950);
  if (!name || g == null || k == null) return toast(t("Revisa los datos."));
  addEntries([{ meal: mealSelect.value, name, grams: g, kcal100: k, source: "Manual" }]);
  toast(t("Añadido: {name}", { name }));
  ev.target.reset();
};

// ---------- Editar entrada ----------

const editSheet = $("#editSheet");
let editing = null;
let editQ = null;
$("#editMeal").replaceChildren(...MEALS.map((m) => h("option", { value: m }, t(m))));
function updateEditTotal() {
  const k = validNum($("#editKcal").value, 0, 950);
  $("#editTotal").textContent = editQ && k != null ? `${fmt1(editQ.grams)} g · ${fmt(kcalOf(editQ.grams, k))} kcal` : "";
}
$("#editKcal").oninput = updateEditTotal;
function openEdit(entry, originEl) {
  editing = entry;
  $("#editTitle").textContent = entry.name;
  editQ = makeQty(entry.name, { qty: entry.unit ? entry.qty : entry.grams, unit: entry.unit || "g", units: entry.units, grams: entry.grams });
  $("#editQty").replaceChildren(qtyEditor(editQ, entry.name, updateEditTotal));
  $("#editKcal").value = entry.kcal100;
  $("#editMeal").value = entry.meal;
  updateEditTotal();
  openSheet(editSheet, originEl);
}
$("#editForm").onsubmit = (ev) => {
  ev.preventDefault();
  const g = validNum(editQ?.grams, 1, 5000);
  const k = validNum($("#editKcal").value, 0, 950);
  if (g == null || k == null) return toast(t("Revisa los datos."));
  if (k !== editing.kcal100) { editing.source = "Manual"; editing.estimated = false; }
  editing.grams = g;
  editing.kcal100 = k;
  delete editing.qty; delete editing.unit; delete editing.units;
  Object.assign(editing, qtyFields(editQ));
  if (MEALS.includes($("#editMeal").value)) editing.meal = $("#editMeal").value;
  save(); render(); closeSheet(editSheet);
};
$("#editDelete").onclick = () => {
  if (!confirm(t("¿Eliminar \"{name}\"?", { name: editing.name }))) return;
  store.days[currentDay] = entriesOf(currentDay).filter((e) => e.id !== editing.id);
  sound.play("remove");
  save(); render(); closeSheet(editSheet);
};

// ---------- Ajustes ----------

const settingsSheet = $("#settingsSheet");
function fillSettings() {
  renderProfileCard();
  $("#setGoal").value = store.settings.goal;
  $("#setCode").value = store.settings.accessCode;
}
$("#topSettings").onclick = (ev) => $("#openSettings").onclick(ev);
$("#openSettings").onclick = (ev) => {
  if (phone.matches) return setTab("ajustes");
  fillSettings();
  openSheet(settingsSheet, ev.currentTarget);
};

// ---------- Móvil: tres pantallas con barra inferior (Hoy · Ayuno · Ajustes) ----------
// En ordenador todo se ve a la vez y los ajustes siguen siendo una hoja.
const phone = matchMedia("(max-width: 1099px)");
const tabbar = $("#tabbar");
const tabScroll = {};
function placeSettings() {
  const form = $("#settingsForm");
  const home = phone.matches ? $("#settingsScreen") : settingsSheet;
  if (form.parentElement !== home) home.append(form);
  if (phone.matches) fillSettings();
}
function moveInk() {
  const b = tabbar.querySelector('[aria-current="page"]');
  if (!b) return;
  tabbar.style.setProperty("--ink-x", `${b.offsetLeft}px`);
  tabbar.style.setProperty("--ink-w", `${b.offsetWidth}px`);
  tabbar.style.setProperty("--ink-h", `${b.offsetHeight}px`);
}
function setTab(tab, { push = true } = {}) {
  const html = document.documentElement;
  const prev = html.dataset.tab;
  if (tab === prev) { scrollTo({ top: 0, behavior: reducedMotion.matches ? "auto" : "smooth" }); return; }
  tabScroll[prev] = scrollY;
  if (prev === "hoy" && !$("#cal").hidden) toggleCal(false);
  html.dataset.tab = tab;
  for (const b of tabbar.querySelectorAll("button")) {
    if (b.dataset.tab === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  moveInk();
  if (tab === "ajustes") fillSettings();
  field.paused = tab !== "hoy";
  if (tab === "hoy") field.kick();
  scrollTo(0, tabScroll[tab] || 0);
  document.body.classList.remove("tab-enter"); void document.body.offsetWidth; document.body.classList.add("tab-enter");
  sound.play("select", ["hoy", "ayuno", "ajustes"].indexOf(tab));
  // El botón «atrás» del teléfono vuelve a Hoy.
  if (push && tab !== "hoy") history[prev === "hoy" ? "pushState" : "replaceState"]({ tab }, "");
  else if (push && tab === "hoy" && history.state?.tab) history.back();
}
tabbar.addEventListener("click", (e) => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); });
addEventListener("popstate", (e) => { if (phone.matches) setTab(e.state?.tab || "hoy", { push: false }); });
phone.addEventListener("change", () => { placeSettings(); if (!phone.matches) { field.paused = false; field.kick(); } else setTab("hoy", { push: false }); moveInk(); });
addEventListener("resize", moveInk);
placeSettings();
requestAnimationFrame(moveInk);
$("#settingsForm").onsubmit = (ev) => {
  ev.preventDefault();
  const goal = validNum($("#setGoal").value, 500, 10000);
  if (goal == null) return toast(t("El objetivo debe estar entre 500 y 10 000 kcal."));
  store.settings.goal = Math.round(goal);
  store.settings.accessCode = $("#setCode").value.trim();
  save(); render(); closeSheet(settingsSheet);
  setTimeout(() => toast(t("Ajustes guardados")), 500);
};

$("#exportData").onclick = async () => {
  const blob = new Blob([JSON.stringify(store, null, 2)], { type: "application/json" });
  const file = new File([blob], `calorias-${dateKey(new Date())}.json`, { type: "application/json" });
  // En iPhone, compartir permite guardarlo en Archivos o enviarlo.
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = h("a", { href: URL.createObjectURL(blob), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

$("#importData").onchange = async (ev) => {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data.days !== "object" || Array.isArray(data.days)) throw new Error();
    for (const [day, list] of Object.entries(data.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(list)) throw new Error();
      for (const e of list) {
        if (typeof e?.name !== "string" || validNum(e.grams, 0, 5000) == null || validNum(e.kcal100, 0, 950) == null || !MEALS.includes(e.meal)) throw new Error();
      }
    }
    if (!confirm(t("Esto sustituirá todos tus datos actuales por los de la copia. ¿Continuar?"))) return;
    store = {
      settings: { ...store.settings, ...(data.settings || {}) },
      days: data.days,
      profile: data.profile && typeof data.profile === "object" ? data.profile : store.profile,
      fasting: { ...FAST_DEFAULT, ...(data.fasting && typeof data.fasting === "object" ? data.fasting : store.fasting) },
      unitPrefs: objOr(data.unitPrefs, store.unitPrefs ?? {}),
    };
    if (!Array.isArray(store.fasting.history)) store.fasting.history = [];
    save(); render(); renderFast(); closeSheet(settingsSheet);
    setTimeout(() => toast(t("Copia importada")), 500);
  } catch {
    toast(t("El archivo no es una copia válida."));
  }
};

$("#editProfile").onclick = () => {
  closeSheet(settingsSheet);
  setTimeout(() => openOnboarding(true), reducedMotion.matches ? 0 : 520);
};

$("#wipeData").onclick = () => {
  if (!confirm(t("Se borrarán tu perfil, tu diario y tus ajustes de este dispositivo. No se puede deshacer. ¿Continuar?"))) return;
  localStorage.removeItem(STORE_KEY);
  location.reload();
};

function renderProfileCard() {
  const p = store.profile;
  const card = $("#profileCard");
  if (!p) return card.replaceChildren();
  card.replaceChildren(
    h("div", { class: "profile-line" }, `${t(p.sex === "m" ? "Hombre" : "Mujer")} · ${t("{n} años", { n: p.age })} · ${fmtHeight(p.height)} · ${fmtWeight(p.weight)}`),
    h("div", { class: "note" }, t("Metabolismo basal {bmr} · gasto estimado {tdee} kcal/día", { bmr: fmt(p.bmr), tdee: fmt(p.tdee) })));
}

// ---------- Registro inicial (perfil) ----------

const onboard = $("#onboard");
const OB_STEPS = ["welcome", "you", "height", "weight", "activity", "goal", "result"];
let ob = null;
let obStep = 0;
let obField = null;
let obCalc = null;

$("#obDots").replaceChildren(...OB_STEPS.map(() => h("i")));

function bmiOf(o) { return o.weight / (o.height / 100) ** 2; }
function loseAllowed(o) { return o.age >= 18 && bmiOf(o) >= 18.5; }

function computeProfile(o) {
  const bmr = 10 * o.weight + 6.25 * o.height - 5 * o.age + (o.sex === "m" ? 5 : -161);
  const tdee = bmr * o.activity;
  const delta = o.objective === "lose" ? -500 : o.objective === "gain" ? 300 : 0;
  let goal = tdee + delta;
  // Nunca por debajo del metabolismo basal ni de un mínimo prudente.
  const floor = Math.max(o.sex === "m" ? 1500 : 1200, bmr);
  let floored = false;
  if (delta < 0 && goal < floor) { goal = floor; floored = true; }
  return { bmr: Math.round(bmr), tdee: Math.round(tdee), goal: Math.round(goal / 10) * 10, delta, floored };
}

function setOption(group, value) {
  ob[group] = value;
  for (const b of document.querySelectorAll(`[data-group="${group}"] button`)) {
    b.setAttribute("aria-pressed", String(b.dataset.value === String(value)));
  }
}
for (const grp of document.querySelectorAll(".ob-options")) {
  grp.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || b.disabled) return;
    const name = grp.dataset.group;
    setOption(name, name === "activity" ? Number(b.dataset.value) : b.dataset.value);
  });
}

// Número grande + regla sincronizados.
// Reglas tipo cinta: la marca está fija en el centro y lo que se desliza es la escala.
// El input range sigue existiendo (oculto) para guardar el valor y para el teclado.
const VALUE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
function tapeRuler(range) {
  const cv = h("canvas", { class: "tape", "aria-hidden": "true" });
  range.after(cv);
  range.classList.add("tape-src");
  const ctx = cv.getContext("2d");
  let pos = Number(range.value), drag = null, raf = 0, vpx = 0, lastX = 0, lastT = 0;
  // Separación en píxeles por paso: holgada para acertar con el dedo.
  const spec = () => {
    const step = Number(range.step) || 1, min = Number(range.min), max = Number(range.max);
    const ft = range.id === "obHeightR" && units().height === "ft";
    const lb = range.id === "obWeightR" && units().weight === "lb";
    const px = range.id === "obHeightR" ? (ft ? 22 : 16) : (lb ? 12 : 11);
    return { step, min, max, ppu: px / step, major: ft ? 12 : 10, mid: ft ? 6 : 5, label: ft ? (v) => `${v / 12}′` : (v) => String(v) };
  };
  const clamp = (v, sp) => Math.min(sp.max, Math.max(sp.min, v));
  function draw() {
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const sp = spec(), cx = W / 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = getComputedStyle(cv).color;
    ctx.font = `10px ${getComputedStyle(document.documentElement).getPropertyValue("--mono")}`;
    ctx.textAlign = "center";
    const majorN = Math.round(sp.major / sp.step), midN = Math.round(sp.mid / sp.step);
    const n0 = Math.ceil(Math.max(sp.min, pos - cx / sp.ppu) / sp.step), n1 = Math.floor(Math.min(sp.max, pos + cx / sp.ppu) / sp.step);
    for (let n = n0; n <= n1; n++) {
      const v = n * sp.step, x = cx + (v - pos) * sp.ppu, d = Math.abs(x - cx) / cx;
      ctx.globalAlpha = Math.max(0.1, 1 - d * d * 0.95); // la escala se desvanece hacia los bordes
      const maj = n % majorN === 0, mid = n % midN === 0;
      const th = maj ? 24 : mid ? 16 : 9;
      ctx.fillRect(Math.round(x), H - th, 1, th);
      if (maj) ctx.fillText(sp.label(Number(v.toFixed(2))), x, H - 32);
    }
    // Marca fija en el centro
    ctx.globalAlpha = 1;
    ctx.fillRect(Math.round(cx) - 2, H - 40, 4, 40);
    ctx.beginPath(); ctx.moveTo(cx - 6, 0); ctx.lineTo(cx + 6, 0); ctx.lineTo(cx, 8); ctx.fill();
  }
  // Valor puesto desde el código (número escrito, cambio de unidad): la cinta lo sigue.
  Object.defineProperty(range, "value", {
    configurable: true,
    get() { return VALUE.get.call(this); },
    set(v) { VALUE.set.call(this, v); if (!drag && !raf) { pos = Number(VALUE.get.call(this)); draw(); } },
  });
  range.addEventListener("input", () => { if (!drag && !raf) { pos = Number(range.value); draw(); } });
  const commit = () => {
    const sp = spec();
    const v = String(Number((Math.round(clamp(pos, sp) / sp.step) * sp.step).toFixed(2)));
    if (v !== range.value) { VALUE.set.call(range, v); sound.play("tick"); range.dispatchEvent(new Event("input", { bubbles: true })); }
  };
  const done = () => { raf = 0; range.dispatchEvent(new Event("change", { bubbles: true })); };
  // Al soltar: inercia y, al frenar, se asienta en la marca más cercana.
  function glide() {
    let t0 = performance.now();
    const tick = (now) => {
      const sp = spec(), dt = Math.min(40, now - t0); t0 = now;
      pos = clamp(pos + (vpx * dt) / sp.ppu, sp);
      vpx *= Math.exp(-dt * 0.0045);
      if (pos === sp.min || pos === sp.max) vpx = 0;
      commit();
      if (Math.abs(vpx) > 0.04) { draw(); raf = requestAnimationFrame(tick); return; }
      const from = pos, to = Math.round(pos / sp.step) * sp.step, s0 = now;
      const settle = (n) => {
        const k = Math.min(1, (n - s0) / 180), e = 1 - Math.pow(1 - k, 3);
        pos = from + (to - from) * e; draw();
        if (k < 1) raf = requestAnimationFrame(settle); else { pos = to; commit(); draw(); done(); }
      };
      raf = requestAnimationFrame(settle);
    };
    raf = requestAnimationFrame(tick);
  }
  cv.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    cancelAnimationFrame(raf); raf = 0;
    cv.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, pos };
    vpx = 0; lastX = e.clientX; lastT = performance.now();
    cv.classList.add("grabbing");
  });
  cv.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const sp = spec(), now = performance.now(), dt = Math.max(1, now - lastT);
    vpx = 0.7 * vpx + 0.3 * (-(e.clientX - lastX) / dt);
    lastX = e.clientX; lastT = now;
    pos = clamp(drag.pos - (e.clientX - drag.x) / sp.ppu, sp);
    commit(); draw();
  });
  const end = (e) => {
    if (!drag) return;
    drag = null; cv.classList.remove("grabbing");
    if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
    if (performance.now() - lastT > 80) vpx = 0; // se detuvo antes de soltar: sin inercia
    glide();
  };
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);
  new ResizeObserver(draw).observe(cv);
  document.fonts?.ready.then(draw);
}
document.querySelectorAll("input.ruler").forEach(tapeRuler);

function linkNumber(inputSel, rangeSel, key) {
  const input = $(inputSel), range = rangeSel ? $(rangeSel) : null;
  const pulse = () => { input.classList.remove("pulse"); void input.offsetWidth; input.classList.add("pulse"); };
  input.addEventListener("input", () => {
    const n = Number(input.value);
    if (Number.isFinite(n)) { ob[key] = n; if (range) range.value = String(n); }
    updateBmi();
  });
  range?.addEventListener("input", () => { input.value = range.value; ob[key] = Number(range.value); pulse(); updateBmi(); });
}
linkNumber("#obAge", null, "age");
// Altura y peso: la regla y los números trabajan en la unidad elegida y guardan cm / kg.
{
  const hR = $("#obHeightR"), wR = $("#obWeightR"), hIn = $("#obHeight"), ftIn = $("#obFt"), inIn = $("#obIn"), wIn = $("#obWeight");
  const pulse = (el) => { el.classList.remove("pulse"); void el.offsetWidth; el.classList.add("pulse"); };
  const fromInches = (i) => { ob.height = Math.round(i * CM_IN * 10) / 10; };
  hR.addEventListener("input", () => {
    const v = Number(hR.value);
    if (units().height === "ft") { fromInches(v); ftIn.value = Math.floor(v / 12); inIn.value = v % 12; pulse(inIn); }
    else { ob.height = v; hIn.value = v; pulse(hIn); }
    updateBmi();
  });
  hIn.addEventListener("input", () => { const n = Number(hIn.value); if (Number.isFinite(n) && n) { ob.height = n; hR.value = n; } updateBmi(); });
  for (const el of [ftIn, inIn]) el.addEventListener("input", () => {
    const i = Number(ftIn.value || 0) * 12 + Number(inIn.value || 0);
    if (i > 0) { fromInches(i); hR.value = i; }
    updateBmi();
  });
  wR.addEventListener("input", () => {
    const v = Number(wR.value);
    ob.weight = units().weight === "lb" ? Math.round((v / LB_KG) * 10) / 10 : v;
    wIn.value = v; pulse(wIn); updateBmi();
  });
  wIn.addEventListener("input", () => {
    const n = Number(wIn.value);
    if (Number.isFinite(n) && n) { ob.weight = units().weight === "lb" ? Math.round((n / LB_KG) * 10) / 10 : n; wR.value = n; }
    updateBmi();
  });
  for (const sw of onboard.querySelectorAll(".unit-switch")) sw.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-u]");
    if (!b) return;
    store.settings.units = { ...units(), [sw.dataset.unit]: b.dataset.u };
    save();
    sound.play("select", b.dataset.u === "cm" || b.dataset.u === "kg" ? 1 : 3);
    paintUnits();
  });
}

// Pinta altura y peso (ob, siempre en cm / kg) en la unidad elegida.
function paintUnits() {
  const u = units(), ft = u.height === "ft", lb = u.weight === "lb";
  for (const sw of onboard.querySelectorAll(".unit-switch"))
    for (const b of sw.children) b.setAttribute("aria-pressed", String(b.dataset.u === u[sw.dataset.unit]));
  for (const el of onboard.querySelectorAll('[data-step="height"] .ob-number')) el.hidden = el.dataset.u !== u.height;
  const hR = $("#obHeightR"), wR = $("#obWeightR");
  if (ft) {
    const i = Math.round(ob.height / CM_IN);
    Object.assign(hR, { min: 48, max: 90, step: 1 }); hR.value = i;
    $("#obFt").value = Math.floor(i / 12); $("#obIn").value = i % 12;
    hR.setAttribute("aria-label", t("Altura en pies y pulgadas"));
  } else {
    Object.assign(hR, { min: 120, max: 230, step: 1 }); hR.value = Math.round(ob.height);
    $("#obHeight").value = Math.round(ob.height);
    hR.setAttribute("aria-label", t("Altura en centímetros"));
  }
  const wIn = $("#obWeight");
  if (lb) {
    const v = Math.round(ob.weight * LB_KG);
    Object.assign(wIn, { min: 66, max: 661, step: 1 }); Object.assign(wR, { min: 66, max: 440, step: 1 });
    wIn.value = v; wR.value = Math.min(440, v);
    wR.setAttribute("aria-label", t("Peso en libras"));
  } else {
    Object.assign(wIn, { min: 30, max: 300, step: 0.1 }); Object.assign(wR, { min: 30, max: 200, step: 0.5 });
    wIn.value = ob.weight; wR.value = Math.min(200, ob.weight);
    wR.setAttribute("aria-label", t("Peso en kilos"));
  }
  $("#obWeightU").textContent = u.weight;
}

function updateBmi() {
  if (!ob?.weight || !ob?.height) return;
  const b = bmiOf(ob);
  const cat = t(b < 18.5 ? "por debajo del rango saludable" : b < 25 ? "dentro del rango saludable" : b < 30 ? "por encima del rango saludable" : "bastante por encima del rango saludable");
  $("#obBmi").textContent = t("IMC {b} · {cat} (referencia OMS, orientativa)", { b: fmt1(b), cat });
}

function openOnboarding(fromSettings) {
  const p = store.profile;
  ob = {
    sex: p?.sex ?? null, age: p?.age ?? 30, height: p?.height ?? 170, weight: p?.weight ?? 70,
    activity: p?.activity ?? null, objective: p?.objective ?? null,
  };
  $("#obAge").value = ob.age;
  paintUnits();
  for (const g of ["sex", "activity", "objective"]) setOption(g, ob[g]);
  $("#obAccept").checked = Boolean(store.settings.acceptedAt);
  updateBmi();
  onboard.style.setProperty("--ox", "50vw");
  onboard.style.setProperty("--oy", "50vh");
  onboard.classList.remove("closing");
  if (!onboard.open) onboard.showModal();
  field.paused = true;
  showStep(fromSettings ? 1 : 0, 1);
}

function showStep(i, dir) {
  obStep = i;
  const name = OB_STEPS[i];
  for (const sec of onboard.querySelectorAll(".ob-step")) {
    const on = sec.dataset.step === name;
    sec.hidden = !on;
    if (on) {
      sec.style.setProperty("--dir", String(dir));
      sec.classList.remove("enter"); void sec.offsetWidth; sec.classList.add("enter");
    }
  }
  [...$("#obDots").children].forEach((d, k) => d.classList.toggle("on", k <= i));
  $("#obBack").hidden = i === 0;
  onboard.scrollTop = 0;
  if (name === "goal") prepareGoalStep();
  if (name === "result") showResult();
}

function prepareGoalStep() {
  const ok = loseAllowed(ob);
  const lose = onboard.querySelector('[data-group="objective"] [data-value="lose"]');
  lose.disabled = !ok;
  if (!ok && ob.objective === "lose") setOption("objective", null);
  $("#obGoalNote").textContent = ok ? ""
    : ob.age < 18
      ? t("Para menores de 18 años no se proponen déficits calóricos: consulta con tu pediatra o un profesional sanitario.")
      : t("Con tu IMC actual no se propone un déficit. Si quieres perder peso, consúltalo con un profesional sanitario.");
}

function validateStep(name) {
  if (name === "welcome" && !$("#obAccept").checked) return t("Acepta los términos y la privacidad para continuar.");
  if (name === "you") {
    if (!ob.sex) return t("Elige una opción.");
    const age = validNum($("#obAge").value, 14, 100);
    if (age == null || !Number.isInteger(age)) return t("La edad debe estar entre 14 y 100 años.");
    ob.age = age;
  }
  if (name === "height") {
    if (units().height === "ft") {
      const i = Number($("#obFt").value || 0) * 12 + Number($("#obIn").value || 0);
      const v = validNum(String(Math.round(i * CM_IN * 10) / 10), 120, 230);
      if (v == null || !Number.isInteger(Number($("#obIn").value || 0))) return t("La altura debe estar entre 3′ 11″ y 7′ 6″.");
      ob.height = v;
    } else {
      const v = validNum($("#obHeight").value, 120, 230);
      if (v == null) return t("La altura debe estar entre 120 y 230 cm.");
      ob.height = v;
    }
  }
  if (name === "weight") {
    const lb = units().weight === "lb";
    const v = validNum($("#obWeight").value, lb ? 66 : 30, lb ? 661 : 300);
    if (v == null) return lb ? t("El peso debe estar entre 66 y 661 lb.") : t("El peso debe estar entre 30 y 300 kg.");
    ob.weight = Math.round((lb ? v / LB_KG : v) * 10) / 10;
  }
  if (name === "activity" && !ob.activity) return t("Elige tu nivel de actividad.");
  if (name === "goal" && !ob.objective) return t("Elige un objetivo.");
  return null;
}

onboard.addEventListener("click", (ev) => {
  if (!ev.target.closest("[data-next]")) return;
  const err = validateStep(OB_STEPS[obStep]);
  if (err) { sound.play("error"); return toast(err); }
  sound.play("step", obStep + 1);
  if (OB_STEPS[obStep] === "welcome") store.settings.acceptedAt ??= new Date().toISOString();
  showStep(Math.min(obStep + 1, OB_STEPS.length - 1), 1);
});
$("#obBack").onclick = () => showStep(Math.max(0, obStep - 1), -1);

function showResult() {
  obCalc = computeProfile(ob);
  const c = obCalc;
  const act = t({ 1.2: "muy sedentaria", 1.375: "ligera", 1.55: "moderada", 1.725: "alta", 1.9: "muy alta" }[ob.activity]);
  $("#obMath").replaceChildren(
    h("li", {}, h("span", {}, t("Metabolismo basal (Mifflin-St Jeor)")), h("b", {}, fmt(c.bmr))),
    h("li", {}, h("span", {}, t("× {f} · actividad {act}", { f: ob.activity.toLocaleString(locale), act })), h("b", {}, fmt(c.tdee))),
    h("li", {}, h("span", {}, c.delta === 0 ? t("Objetivo: mantener") : t("{sign} {n} · objetivo", { sign: c.delta > 0 ? "+" : "−", n: fmt(Math.abs(c.delta)) })), h("b", {}, fmt(c.goal))),
    ...(c.floored ? [h("li", {}, h("span", {}, t("Ajustado al mínimo prudente")), h("b", {}, "↑"))] : []));
  countTo($("#obKcal"), c.goal);
  if (!obField) obField = new ParticleField($("#obField"));
  obField.paused = false;
  // La primera vez el grano del logo se deshace y sus puntos forman la cifra;
  // si vuelves atrás y cambias algo, los puntos se reagrupan en la cifra nueva.
  if (!obField.data) {
    obField.mode = "logo";
    obField.intro();
    obField.setData({ value: c.goal });
    setTimeout(() => obField.setMode("numero"), 900);
  } else {
    obField.mode = "numero";
    obField.morph(1);
    obField.setData({ value: c.goal });
  }
}

$("#obFinish").onclick = () => {
  sound.play("bloom");
  const c = obCalc;
  store.profile = {
    sex: ob.sex, age: ob.age, height: ob.height, weight: ob.weight, activity: ob.activity, objective: ob.objective,
    bmr: c.bmr, tdee: c.tdee, updatedAt: new Date().toISOString(),
  };
  store.settings.goal = c.goal;
  save();
  if (obField) obField.paused = true;
  closeSheet(onboard);
  render();
  setTimeout(() => toast(t("Objetivo: {n} kcal al día", { n: fmt(c.goal) })), 600);
};

// ---------- Donaciones ----------

{
  const links = DONATIONS.filter((d) => typeof d?.url === "string" && /^https:\/\//.test(d.url) && d.label);
  const box = $("#donateLinks");
  box.replaceChildren(...(links.length
    ? links.map((d) => h("a", { class: "btn solid-w", href: d.url, target: "_blank", rel: "noopener noreferrer", onpointerdown: () => rain?.burst(80) }, icon("heart"), d.label, " ↗"))
    : [h("p", { class: "empty" }, icon("gift"), t("Los enlaces para donar estarán disponibles muy pronto."))]));
}

/** Granero: los granos caen y se amontonan; si el montón crece demasiado, se derrumba. */
class GrainRain {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext("2d");
    this.grains = [];
    this.pile = [];
    this.cols = [];
    this.cell = 4;
    this.on = false;
    this.tick = this.tick.bind(this);
    new ResizeObserver(() => this.resize()).observe(canvas);
    new IntersectionObserver(([e]) => {
      const was = this.on;
      this.on = e.isIntersecting;
      if (this.on && !was) requestAnimationFrame(this.tick);
    }).observe(canvas);
    canvas.addEventListener("pointerdown", (e) => {
      const b = canvas.getBoundingClientRect();
      this.burst(40, e.clientX - b.left);
    });
  }
  resize() {
    const b = this.c.getBoundingClientRect();
    if (!b.width) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = b.width; this.h = b.height;
    this.c.width = Math.round(b.width * dpr); this.c.height = Math.round(b.height * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cols = new Array(Math.ceil(this.w / this.cell)).fill(0);
    this.pile = [];
  }
  burst(n, x = null) {
    for (let i = 0; i < n; i++) {
      this.grains.push({
        x: x == null ? Math.random() * this.w : Math.min(this.w - 1, Math.max(0, x + (Math.random() - 0.5) * 60)),
        y: -Math.random() * 60, vy: Math.random() * 1.5, out: false,
      });
    }
  }
  tick() {
    if (!this.on) return;
    requestAnimationFrame(this.tick);
    if (!this.w || reducedMotion.matches) return;
    if (Math.random() < 0.12) this.burst(1);
    const { cols, cell, h: H } = this;
    const keep = [];
    for (const g of this.grains) {
      g.vy = Math.min(g.vy + 0.14, 7);
      g.y += g.vy;
      if (g.out) { if (g.y < H + 10) keep.push(g); continue; }
      let c = Math.min(cols.length - 1, Math.max(0, Math.floor(g.x / cell)));
      if (g.y < H - cols[c] * cell) { keep.push(g); continue; }
      // Rueda hacia el vecino más bajo, como la arena.
      for (let k = 0; k < 8; k++) {
        const l = c > 0 ? cols[c - 1] : Infinity, r = c < cols.length - 1 ? cols[c + 1] : Infinity;
        if (Math.min(l, r) < cols[c] - 1) c = l < r || (l === r && Math.random() < 0.5) ? c - 1 : c + 1;
        else break;
      }
      cols[c]++;
      this.pile.push({ x: c * cell + cell / 2, y: H - (cols[c] - 0.5) * cell });
    }
    this.grains = keep;
    if (Math.max(...cols) * cell > H * 0.3) {
      // Derrumbe: el montón cae fuera del lienzo y se empieza de nuevo.
      for (const p of this.pile) this.grains.push({ x: p.x, y: p.y, vy: Math.random() * 2, out: true });
      this.pile = [];
      cols.fill(0);
    }
    const g = this.g;
    g.clearRect(0, 0, this.w, H);
    g.fillStyle = "#fff";
    g.beginPath();
    for (const p of this.pile) { g.moveTo(p.x + 1.5, p.y); g.arc(p.x, p.y, 1.5, 0, Math.PI * 2); }
    g.fill();
    for (const q of this.grains) g.fillRect(q.x - 1, q.y - 1.5, 2, 3);
  }
}
const rain = new GrainRain($("#donateField"));

// ---------- Inicio ----------

// Espera a las fuentes para que la cifra de partículas use Archivo.
Promise.race([
  document.fonts.load('900 100px "Archivo"').then(() => document.fonts.ready),
  new Promise((r) => setTimeout(r, 1500)),
]).finally(() => {
  render();
  renderFast();
  // el símbolo de la marca se mantiene un instante y se transforma en los datos
  if (!reducedMotion.matches) setTimeout(() => field.setMode(store.settings.mode), 1900);
  // Primera vez: registro del perfil (tras ver el símbolo un momento).
  if (!store.profile) {
    // Primera vez: entrada con el grano y, al disolverse, la bienvenida.
    if (document.documentElement.classList.contains("first")) {
      // La entrada vive dentro del diálogo de bienvenida: al disolverse, deja ver el primer paso.
      onboard.classList.add("from-intro");
      openOnboarding(false);
      onboard.append($("#intro"));
      playIntro({
        reducedMotion: reducedMotion.matches,
        onExit: () => {
          const sec = onboard.querySelector(".ob-step:not([hidden])");
          if (sec) { sec.classList.remove("enter"); void sec.offsetWidth; sec.classList.add("enter"); }
          onboard.addEventListener("close", () => onboard.classList.remove("from-intro"), { once: true });
          sound.play("bloom");
        },
      });
    }
    else setTimeout(() => openOnboarding(false), reducedMotion.matches ? 0 : 2100);
  } else if (document.documentElement.classList.contains("first")) {
    // Cada vez que se abre: entrada breve que se disuelve mientras el símbolo se convierte en los datos.
    playIntro({ quick: true, reducedMotion: reducedMotion.matches });
  }
});

let lastToday = dateKey(new Date());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && dateKey(new Date()) !== lastToday) {
    if (currentDay === lastToday) currentDay = dateKey(new Date());
    lastToday = dateKey(new Date());
    render();
  }
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// Código abierto: enlace al repositorio (AGPL-3.0) en el pie y en Ajustes, si está configurado.
if (/^https:\/\//.test(SOURCE_URL)) {
  for (const el of document.querySelectorAll("[data-source]")) { el.href = SOURCE_URL; el.hidden = false; }
}

// ---------- Idioma ----------

// Cabecera del calendario (lunes primero) y selectores de idioma.
$("#calWeek").replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((d) => h("span", {}, WEEKDAY[d])));
for (const sel of [$("#langSelect"), $("#obLang")]) {
  sel.replaceChildren(...LANGS.map((l) => h("option", { value: l.id }, l.name)));
  sel.value = lang;
  sel.onchange = () => setLang(sel.value);
}

// ---------- Sonidos de interfaz ----------
sound.enabled = store.settings.sound !== false;
// Primer gesto: desbloquea el audio. Cada botón suena con un clic suave.
document.addEventListener("pointerdown", (ev) => {
  sound.unlock();
  const el = ev.target.closest("button, a.btn, label.btn, .ob-options button, select, input[type=checkbox]");
  if (el && !el.disabled && !el.closest(".modes, .tabs, .fp-line")) sound.play("tap");
}, { capture: true, passive: true });
const soundBtn = $("#soundToggle");
const paintSound = () => {
  soundBtn.setAttribute("aria-pressed", String(sound.enabled));
  soundBtn.querySelector(".lbl").textContent = sound.enabled ? t("Sonidos: activados") : t("Sonidos: desactivados");
};
soundBtn.onclick = () => {
  sound.enabled = !sound.enabled;
  store.settings.sound = sound.enabled;
  save();
  paintSound();
  sound.play("select", 2);
};
paintSound();
