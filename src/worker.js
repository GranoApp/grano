// Cloudflare Worker: sirve la PWA (carpeta public/) y la API /api/*.
// Las claves (USDA y, si se usan, Gemini o Groq) viven aquí como secretos; nunca llegan al móvil.
//
// Proveedor de IA (se elige solo, en este orden):
//   - GEMINI_API_KEY definido  → Google Gemini
//   - GROQ_API_KEY definido    → Groq (modelos abiertos, API compatible con OpenAI)
//   - si no                    → Cloudflare Workers AI (binding "AI"; sin clave, 10 000 neuronas/día gratis)
//
// Flujo de /api/analyze ("método 3"):
//   1. La IA convierte el texto libre en alimentos + gramos (no calcula calorías).
//   2. Se buscan candidatos en USDA FoodData Central (kcal por 100 g reales).
//   3. La IA elige qué candidato corresponde a cada alimento (o ninguno).
//   4. La app multiplica kcal/100 g × gramos. Si no hay coincidencia en la base
//      de datos, se usa una estimación de la IA marcada como "estimado".
// Con foto (campo "image"), el paso 1 lo hace un modelo con visión a partir de la imagen
// (y del texto, si lo hay). La foto no se guarda: solo se reenvía al proveedor de IA.

const MAX_TEXT = 600;
const MAX_ITEMS = 15;
const MAX_UNITS = 4;
// Foto ya reducida en el móvil (≈1024 px, JPEG): unos 100–300 KB en base64.
const MAX_IMAGE_CHARS = 1_500_000;
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const CANDIDATES_PER_ITEM = 6;
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
const DEFAULT_GROQ_VISION_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct";
const DEFAULT_WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DEFAULT_WORKERS_AI_VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const LIMIT_MSG = "Se ha alcanzado el límite gratuito de la IA. Prueba en un rato o usa Buscar.";
const OFF_UA = "ContadorCaloriasPWA/1.0 (uso personal)";

// Idiomas de la interfaz: nombre del idioma para la IA y país de Open Food Facts que se busca primero.
const LANGS = {
  es: { name: "español" },
  en: { name: "English" },
  fr: { name: "français" },
  pt: { name: "português" },
  de: { name: "Deutsch" },
};
const langOf = (v) => (typeof v === "string" && v in LANGS ? v : "es");

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      // Cualquier otra ruta: archivos estáticos de la PWA.
      return env.ASSETS.fetch(request);
    }

    try {
      const denied = await guard(request, env);
      if (denied) return denied;

      if (url.pathname === "/api/analyze" && request.method === "POST") {
        return await handleAnalyze(request, env);
      }
      if (url.pathname === "/api/off/search" && request.method === "GET") {
        return await handleOffSearch(url, env, langOf(url.searchParams.get("lang")));
      }
      const m = url.pathname.match(/^\/api\/off\/product\/(\d{6,14})$/);
      if (m && request.method === "GET") {
        return await handleOffProduct(m[1], env, langOf(url.searchParams.get("lang")));
      }
      if (url.pathname === "/api/ping") return json({ ok: true });
      return json({ error: "Ruta no encontrada" }, 404);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Error interno del servidor" }, 500);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// ---------- Protección: código de acceso opcional + límite de peticiones ----------

async function guard(request, env) {
  if (env.ACCESS_CODE) {
    const given = request.headers.get("x-access-code") || "";
    if (!safeEqual(given, env.ACCESS_CODE)) {
      return json({ error: "Código de acceso incorrecto. Revísalo en Ajustes." }, 401);
    }
  }
  if (env.LIMITER) {
    const ip = request.headers.get("cf-connecting-ip") || "local";
    const { success } = await env.LIMITER.limit({ key: ip });
    if (!success) return json({ error: "Demasiadas peticiones. Espera un minuto." }, 429);
  }
  return null;
}

function safeEqual(a, b) {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

// ---------- /api/analyze ----------

async function handleAnalyze(request, env) {
  const ai = pickProvider(env);
  if (!ai) throw new HttpError(500, "No hay ningún proveedor de IA configurado en el servidor.");

  let body;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Cuerpo JSON no válido");
  }
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const image = typeof body?.image === "string" && body.image ? body.image : null;
  if (image && (image.length > MAX_IMAGE_CHARS || !IMAGE_RE.test(image))) {
    throw new HttpError(400, "La foto no es válida o es demasiado grande.");
  }
  if (!text && !image) throw new HttpError(400, "Escribe qué has comido.");
  if (text.length > MAX_TEXT) throw new HttpError(400, `Máximo ${MAX_TEXT} caracteres.`);

  // 1. Texto (y foto) → alimentos estructurados
  const lang = langOf(body?.lang);
  const userText = image
    ? (text ? `Foto del plato. Detalles que añade el usuario: ${text}` : "Foto del plato, sin texto.")
    : text;
  const parsed = await ai(env, parsePrompt(lang, Boolean(image)), userText, PARSE_SCHEMA, image);
  const items = sanitizeItems(parsed?.items);
  if (items.length === 0) {
    return json({
      items: [],
      note: image ? "No he reconocido ningún alimento en la foto." : "No he reconocido ningún alimento en el texto.",
    });
  }

  // 2. Candidatos de USDA para cada alimento (en paralelo)
  const usdaKey = env.USDA_API_KEY || "DEMO_KEY";
  const candidateLists = await Promise.all(
    items.map((it) => usdaSearch(usdaKey, it.usda_query).catch(() => []))
  );

  // 3. La IA elige el candidato correcto (solo si hay candidatos)
  let choice = items.map(() => -1);
  if (candidateLists.some((c) => c.length > 0)) {
    const matchInput = JSON.stringify(
      items.map((it, i) => ({
        item: i,
        food: it.name_es,
        usda_query: it.usda_query,
        candidates: candidateLists[i].map((c, j) => ({ candidate: j, description: c.description })),
      }))
    );
    try {
      const matched = await ai(env, MATCH_PROMPT, matchInput, MATCH_SCHEMA);
      for (const m of matched?.matches ?? []) {
        const i = Number(m?.item);
        const j = Number(m?.candidate);
        if (Number.isInteger(i) && i >= 0 && i < items.length &&
            Number.isInteger(j) && j >= 0 && j < candidateLists[i].length) {
          choice[i] = j;
        }
      }
    } catch (err) {
      // Si falla la segunda llamada, se usa la estimación de la IA; la app lo marca.
      if (err instanceof HttpError && err.status === 429) throw err;
      console.error("match failed", err);
    }
  }

  // 4. Respuesta: la app hace la multiplicación por gramos.
  const result = items.map((it, i) => ({
    name: it.name_es,
    grams: it.grams,
    gramsEstimated: it.grams_estimated,
    qty: it.qty,
    unit: it.unit, // "g" o el nombre de una de las medidas de "units"
    units: it.units, // [{ name, grams }] gramos de UNA medida (vaso, unidad, ración…)
    aiKcalPer100g: it.kcal_per_100g_estimate,
    candidates: candidateLists[i],
    selected: choice[i], // -1 = sin coincidencia → estimación IA
  }));
  return json({ items: result });
}

const photoRules = `
FOTO: se adjunta una foto de la comida. Identifica cada alimento VISIBLE (no supongas ingredientes ocultos salvo
los obvios, como el aceite de una fritura, que va incluido en el propio alimento). Estima la cantidad por su tamaño
aparente: un plato llano mide unos 26 cm, un cuenco unos 15 cm, un vaso unos 250 ml, un tenedor unos 19 cm.
Si el texto del usuario da cantidades o detalles, el texto manda sobre lo que ves. Todas las cantidades
deducidas de la foto llevan grams_estimated=true. Si en la foto no hay comida ni bebida, devuelve items vacío.`;

const parsePrompt = (lang, withPhoto = false) => `Eres un asistente de nutrición. El usuario describe lo que ha comido (puede escribir en cualquier idioma).
Extrae CADA alimento por separado. Reglas:
- name_es: nombre corto del alimento ESCRITO SIEMPRE EN ${LANGS[lang].name.toUpperCase()} (aunque el campo se llame name_es y aunque el usuario escriba en otro idioma), incluyendo la preparación si se indica.
- grams: peso TOTAL en gramos de lo consumido. Si el usuario da gramos, úsalos tal cual y grams_estimated=false.
  Si da unidades, cucharadas, vasos, raciones, etc., convierte a gramos con un peso típico y grams_estimated=true.
  Si no da cantidad, estima una ración típica y grams_estimated=true.
- units: de 1 a ${MAX_UNITS} medidas caseras con las que se suele medir ESE alimento, escritas en ${LANGS[lang].name}
  y en singular, cada una con "grams" = peso en gramos de UNA medida. Piensa en lo natural para cada alimento:
  bebidas → vaso, taza, lata, botella; piezas → unidad (con su tamaño si ayuda: "unidad mediana"), loncha, rebanada;
  platos y guarniciones → ración, plato, cuenco; condimentos y aceites → cucharada, cucharadita; pizza o tarta → porción.
  Ej.: leche → vaso 250, taza 240; huevo → unidad 60; aceite de oliva → cucharada 13, cucharadita 4.5;
  arroz cocido → ración 150, cuenco 200; pan → rebanada 30. No incluyas "g" ni "gramo" en units.
- unit y qty: la medida en la que el usuario expresó la cantidad y cuántas (ej.: "2 huevos" → unit "unidad", qty 2;
  "un vaso de leche" → unit "vaso", qty 1). Si dio gramos o mililitros → unit "g" y qty = gramos.
  Si no dio cantidad, usa la medida más natural de units y qty = 1 (o lo que corresponda).
  unit debe ser "g" o exactamente uno de los nombres de units, y qty × gramos de esa medida ≈ grams.${withPhoto ? photoRules : ""}
- usda_query: descripción en INGLÉS al estilo de USDA FoodData Central (SR Legacy), con estado y preparación
  (raw, cooked, boiled, roasted, fried...). Ej.: "Chicken, broilers or fryers, breast, meat only, cooked, roasted".
  Si dice "a la plancha" usa "grilled" o "roasted"; si no dice nada de un alimento que normalmente se cocina, asume cocinado.
- kcal_per_100g_estimate: tu mejor estimación de kcal por cada 100 g de ese alimento tal y como se ha comido.
- Para platos compuestos (p. ej. "paella"), un único elemento con el plato completo.
- Ignora todo lo que no sea comida o bebida. No inventes alimentos que no se mencionan.
- Máximo ${MAX_ITEMS} elementos.
- Recuerda: name_es en ${LANGS[lang].name}.`;

const PARSE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      maxItems: MAX_ITEMS,
      items: {
        type: "object",
        properties: {
          name_es: { type: "string" },
          grams: { type: "number" },
          grams_estimated: { type: "boolean" },
          qty: { type: "number" },
          unit: { type: "string" },
          units: {
            type: "array",
            maxItems: MAX_UNITS,
            items: {
              type: "object",
              properties: { name: { type: "string" }, grams: { type: "number" } },
              required: ["name", "grams"],
            },
          },
          usda_query: { type: "string" },
          kcal_per_100g_estimate: { type: "number" },
        },
        required: ["name_es", "grams", "grams_estimated", "qty", "unit", "units", "usda_query", "kcal_per_100g_estimate"],
      },
    },
  },
  required: ["items"],
};

const MATCH_PROMPT = `Recibes una lista de alimentos, cada uno con candidatos de la base de datos USDA.
Para cada alimento elige el candidato que describe el MISMO alimento con la MISMA preparación
(crudo vs. cocinado, frito vs. hervido, con piel vs. sin piel, etc.).
Si ningún candidato corresponde de forma razonable, devuelve candidate = -1.
No elijas un candidato de otro alimento distinto solo porque se parezca el nombre.
Devuelve exactamente un elemento en "matches" por cada alimento.`;

const MATCH_SCHEMA = {
  type: "object",
  properties: {
    matches: {
      type: "array",
      items: {
        type: "object",
        properties: {
          item: { type: "integer" },
          candidate: { type: "integer" },
        },
        required: ["item", "candidate"],
      },
    },
  },
  required: ["matches"],
};

function sanitizeItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw.slice(0, MAX_ITEMS)) {
    const name = String(it?.name_es ?? "").trim().slice(0, 80);
    const query = String(it?.usda_query ?? "").trim().slice(0, 120);
    const grams = Number(it?.grams);
    const est = Number(it?.kcal_per_100g_estimate);
    if (!name || !query || !(grams > 0) || grams > 5000) continue;
    out.push({
      name_es: name,
      usda_query: query,
      grams: Math.round(grams),
      grams_estimated: Boolean(it?.grams_estimated),
      ...sanitizeUnits(it, Math.round(grams)),
      kcal_per_100g_estimate: est >= 0 && est <= 950 ? Math.round(est) : null,
    });
  }
  return out;
}

const isGramUnit = (u) => /^(g|gr|gramos?|grams?|grammes?|gramas?|gramm|ml|mililitros?|millilit(er|re)s?)$/i.test(u);

/**
 * Medidas caseras de un alimento. Los gramos totales mandan: si la medida elegida
 * no cuadra con ellos (qty × gramos de la medida), se ajusta el peso de la medida.
 */
function sanitizeUnits(it, grams) {
  const units = [];
  for (const u of Array.isArray(it?.units) ? it.units : []) {
    const name = String(u?.name ?? "").trim().toLowerCase().slice(0, 24);
    const g = Number(u?.grams);
    if (!name || isGramUnit(name) || !(g >= 0.5 && g <= 2000)) continue;
    if (units.some((x) => x.name === name)) continue;
    units.push({ name, grams: Math.round(g * 10) / 10 });
    if (units.length >= MAX_UNITS) break;
  }
  let unit = String(it?.unit ?? "").trim().toLowerCase().slice(0, 24);
  let qty = Number(it?.qty);
  if (!unit || isGramUnit(unit) || !(qty > 0) || qty > 100) return { qty: grams, unit: "g", units };
  let chosen = units.find((x) => x.name === unit);
  if (!chosen) {
    if (units.length >= MAX_UNITS) units.pop();
    chosen = { name: unit, grams: 0 };
    units.unshift(chosen);
  }
  const perUnit = grams / qty;
  if (perUnit >= 0.5 && perUnit <= 2000) chosen.grams = Math.round(perUnit * 10) / 10;
  else return { qty: grams, unit: "g", units: units.filter((x) => x.grams > 0) };
  return { qty: Math.round(qty * 100) / 100, unit, units };
}

// ---------- Proveedores de IA ----------
// Todos reciben (env, instrucciones, texto, esquema JSON, foto opcional como data URL)
// y devuelven el objeto ya parseado. Con foto se usa el modelo con visión de cada proveedor.

/** Mensaje de usuario al estilo OpenAI: texto solo, o texto + imagen. */
const openAiUserContent = (userText, image) =>
  image ? [{ type: "text", text: userText }, { type: "image_url", image_url: { url: image } }] : userText;

function pickProvider(env) {
  if (env.GEMINI_API_KEY) return gemini;
  if (env.GROQ_API_KEY) return groq;
  if (env.AI) return workersAi;
  return null;
}

function parseJsonText(text) {
  try {
    return JSON.parse(String(text).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
  } catch {
    throw new HttpError(502, "La IA ha devuelto una respuesta no válida. Inténtalo de nuevo.");
  }
}

// Nota: el modo JSON nativo (response_format) de Workers AI devolvía listas vacías con este
// esquema en las pruebas; por eso el esquema va en las instrucciones y se limpia la respuesta.
async function workersAi(env, systemPrompt, userText, schema, image = null) {
  const model = image
    ? env.WORKERS_AI_VISION_MODEL || DEFAULT_WORKERS_AI_VISION_MODEL
    : env.WORKERS_AI_MODEL || DEFAULT_WORKERS_AI_MODEL;
  let out;
  try {
    out = await env.AI.run(model, {
      messages: [
        {
          role: "system",
          content: `${systemPrompt}\nResponde SOLO con un objeto JSON que cumpla este JSON Schema:\n${JSON.stringify(schema)}`,
        },
        { role: "user", content: openAiUserContent(userText, image) },
      ],
      max_tokens: 2048,
      temperature: 0.1,
    });
  } catch (err) {
    const msg = String(err?.message ?? err);
    console.error("Workers AI error", msg.slice(0, 300));
    if (/neuron|quota|limit|429|exceeded/i.test(msg)) throw new HttpError(429, LIMIT_MSG);
    throw new HttpError(502, "La IA no ha podido responder. Inténtalo de nuevo.");
  }
  const r = out?.response;
  if (r && typeof r === "object") return r;
  return parseJsonText(r ?? "");
}

async function groq(env, systemPrompt, userText, schema, image = null) {
  const model = image
    ? env.GROQ_VISION_MODEL || DEFAULT_GROQ_VISION_MODEL
    : env.GROQ_MODEL || DEFAULT_GROQ_MODEL;
  // Modo JSON básico (lo admiten todos los modelos de Groq); el esquema va en las instrucciones.
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `${systemPrompt}\nResponde SOLO con un objeto JSON que cumpla este JSON Schema:\n${JSON.stringify(schema)}`,
        },
        { role: "user", content: openAiUserContent(userText, image) },
      ],
    }),
  });
  if (res.status === 429) throw new HttpError(429, LIMIT_MSG);
  if (!res.ok) {
    console.error("Groq error", res.status, (await res.text()).slice(0, 300));
    throw new HttpError(502, `La IA ha devuelto un error (${res.status}).`);
  }
  const data = await res.json();
  return parseJsonText(data?.choices?.[0]?.message?.content ?? "");
}

async function gemini(env, systemPrompt, userText, schema, image = null) {
  // Los modelos Flash de Gemini ya admiten imágenes: el mismo modelo sirve para las fotos.
  const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const parts = [{ text: userText }];
  if (image) {
    const [, mimeType, data] = image.match(/^data:(image\/[a-z]+);base64,(.+)$/);
    parts.push({ inlineData: { mimeType, data } });
  }
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: schema,
        },
      }),
    }
  );
  if (res.status === 429) throw new HttpError(429, LIMIT_MSG);
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error("Gemini error", res.status, detail);
    throw new HttpError(502, `La IA ha devuelto un error (${res.status}).`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  return parseJsonText(text);
}

// ---------- USDA FoodData Central ----------

async function usdaSearch(apiKey, query) {
  const params = new URLSearchParams({
    api_key: apiKey,
    query,
    dataType: "Foundation,SR Legacy",
    pageSize: String(CANDIDATES_PER_ITEM),
  });
  const res = await fetch(`https://api.nal.usda.gov/fdc/v1/foods/search?${params}`, {
    cf: { cacheTtl: 86400, cacheEverything: true },
  });
  if (!res.ok) {
    console.error("USDA error", res.status);
    return [];
  }
  const data = await res.json();
  const out = [];
  for (const f of data?.foods ?? []) {
    const kcal = usdaKcal(f.foodNutrients ?? []);
    if (kcal == null) continue;
    out.push({ fdcId: f.fdcId, description: String(f.description ?? "").slice(0, 160), kcalPer100g: kcal });
  }
  return out;
}

// Energía en kcal/100 g. Prioridad: 1008 (Energy, kcal), 2048 y 2047 (Atwater), o kJ convertido.
function usdaKcal(nutrients) {
  const byId = (id) => nutrients.find((n) => n.nutrientId === id && n.value != null);
  for (const id of [1008, 2048, 2047]) {
    const n = byId(id);
    if (n && String(n.unitName).toUpperCase() === "KCAL") return round1(n.value);
  }
  const kj = byId(1062);
  if (kj) return round1(kj.value / 4.184);
  return null;
}

// ---------- Open Food Facts ----------

// Búsqueda internacional: Open Food Facts (mundial, ~3,5 M productos de 180+ países) y,
// en paralelo, los productos de marca de USDA FoodData Central (EE. UU. y cada vez más
// mercados). Se muestran primero los de Open Food Facts y se quitan los duplicados por EAN.
async function handleOffSearch(url, env, lang) {
  const q = (url.searchParams.get("q") || "").trim();
  if (q.length < 2 || q.length > 80) throw new HttpError(400, "Búsqueda no válida");
  // Se quitan los caracteres con significado en la sintaxis de búsqueda.
  const clean = q.replace(/[:"()\[\]{}\\]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length < 2) throw new HttpError(400, "Búsqueda no válida");
  const offSearch = async () => {
    const params = new URLSearchParams({
      q: clean,
      langs: lang,
      page_size: "25",
      fields: `code,product_name,product_name_es,product_name_${lang},brands,quantity,product_quantity,product_quantity_unit,serving_quantity,serving_quantity_unit,nutriments`,
    });
    const res = await fetch(`https://search.openfoodfacts.org/search?${params}`, {
      headers: { "user-agent": OFF_UA },
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    if (!res.ok) throw new Error("off " + res.status);
    const data = await res.json();
    return (data?.hits ?? []).map((p) => ({ ...offProduct(p, lang), source: "Open Food Facts" })).filter((p) => p.name);
  };
  const [off, usda] = await Promise.allSettled([offSearch(), usdaBranded(env, { query: clean, pageSize: 10 })]);
  const list = [...(off.status === "fulfilled" ? off.value : []), ...(usda.status === "fulfilled" ? usda.value : [])];
  if (!list.length && off.status === "rejected" && usda.status === "rejected") throw new HttpError(502, "Open Food Facts no responde ahora mismo.");
  const seen = new Set();
  const products = list.filter((p) => {
    const k = p.code ? p.code.replace(/^0+/, "") : p.name + p.brand;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 30);
  return json({ products });
}

// Productos de marca de USDA FoodData Central (valores por 100 g). Solo con clave propia:
// la DEMO_KEY admite 30 peticiones por hora y se reserva para el análisis con IA.
async function usdaBranded(env, { query, gtin, pageSize = 10 }) {
  if (!env.USDA_API_KEY) return [];
  const res = await fetch(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${env.USDA_API_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: gtin || query, dataType: ["Branded"], pageSize }),
  });
  if (!res.ok) throw new Error("usda " + res.status);
  const data = await res.json();
  const strip = (c) => String(c ?? "").replace(/^0+/, "");
  const out = [];
  for (const f of data?.foods ?? []) {
    if (gtin && strip(f.gtinUpc) !== strip(gtin)) continue;
    const kcal = usdaKcal(f.foodNutrients ?? []);
    if (kcal == null || kcal < 0 || kcal > 950) continue;
    out.push({
      code: String(f.gtinUpc ?? ""),
      name: titleCase(String(f.description ?? "")).slice(0, 100),
      brand: titleCase(String(f.brandName || f.brandOwner || "")).slice(0, 60),
      quantity: f.packageWeight ? String(f.packageWeight).slice(0, 30) : "",
      kcalPer100g: kcal,
      servingG: gramsOf(f.servingSize, f.servingSizeUnit),
      source: "USDA",
    });
  }
  return out;
}

const titleCase = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(\-\/&])(\p{L})/gu, (m, a, c) => a + c.toUpperCase()) : s);

// Base de AESAN (productos vendidos en España, 2022) troceada por las dos últimas cifras del EAN.
async function aesanProduct(code, env) {
  if (!env.ASSETS) return null;
  const ean = code.length === 12 ? "0" + code : code;
  const res = await env.ASSETS.fetch(new Request(`https://assets.local/data/aesan/${ean.slice(-2)}.json`));
  if (!res.ok) return null;
  const row = (await res.json())[ean];
  if (!row) return null;
  return { code: ean, name: row[0], brand: row[1], quantity: "", kcalPer100g: row[2], source: "AESAN 2022" };
}

// Código de barras: Open Food Facts (mundial) → USDA marcas (por GTIN) → AESAN (España).
async function handleOffProduct(code, env, lang) {
  const fromOff = await offProductLookup(code, lang);
  if (fromOff.product) return json(fromOff);
  const usda = await usdaBranded(env, { gtin: code, pageSize: 5 }).catch(() => []);
  if (usda.length) return json({ product: usda[0] });
  const aesan = await aesanProduct(code, env).catch(() => null);
  if (aesan) return json({ product: aesan });
  if (fromOff.offDown) throw new HttpError(502, "Open Food Facts no responde ahora mismo.");
  return json(fromOff);
}

async function offProductLookup(code, lang = "es") {
  const res = await fetch(
    `https://world.openfoodfacts.org/api/v2/product/${code}?fields=code,product_name,product_name_es,product_name_${lang},brands,quantity,product_quantity,product_quantity_unit,serving_quantity,serving_quantity_unit,nutriments`,
    { headers: { "user-agent": OFF_UA }, cf: { cacheTtl: 86400, cacheEverything: true } }
  );
  if (res.status === 404) return { product: null };
  if (!res.ok) return { product: null, offDown: true };
  const data = await res.json();
  const product = data?.status === 1 ? offProduct({ code, ...data.product }, lang) : null;
  return { product, missingNutrition: data?.status === 1 && !product };
}

function offProduct(p, lang = "es") {
  const n = p?.nutriments ?? {};
  let kcal = num(n["energy-kcal_100g"]);
  if (kcal == null) {
    const kj = num(n["energy-kj_100g"]) ?? (n.energy_unit === "kJ" ? num(n.energy_100g) : null);
    if (kj != null) kcal = kj / 4.184;
  }
  const name = String(p?.[`product_name_${lang}`] || p?.product_name || p?.product_name_es || "").trim();
  if (kcal == null || kcal < 0 || kcal > 950 || !name) return null;
  return {
    code: String(p.code ?? ""),
    name: name.slice(0, 100),
    brand: firstBrand(p.brands),
    quantity: String(p.quantity ?? "").slice(0, 30),
    kcalPer100g: round1(kcal),
    servingG: gramsOf(p.serving_quantity, p.serving_quantity_unit),
    packageG: gramsOf(p.product_quantity, p.product_quantity_unit),
  };
}

/** Peso de una ración o envase en g (o ml, que se toman como g). null si no es fiable. */
function gramsOf(value, unit) {
  const v = num(value);
  if (v == null || v < 1 || v > 3000) return null;
  const u = String(unit ?? "g").trim().toLowerCase();
  if (!/^(g|gr|grm|ml|mlt)?$/.test(u)) return null;
  return round1(v);
}

// "brands" llega como texto ("A, B") o como lista (["xx:A"]).
function firstBrand(b) {
  const first = Array.isArray(b) ? b[0] : String(b ?? "").split(",")[0];
  return String(first ?? "").replace(/^[a-z]{2}:/, "").trim().slice(0, 60);
}

function num(v) {
  const x = typeof v === "string" ? parseFloat(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function round1(x) {
  return Math.round(x * 10) / 10;
}
