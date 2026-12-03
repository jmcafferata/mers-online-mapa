// MERS Online — mapa satelital con rodeos arrastrables ubicados por GPS

const $ = (id) => document.getElementById(id);
const statusEl = $("status");

const LS_RODEOS = "mers_rodeos_v1";
const LS_KEY = "mers_edit_key";
const COLORES = ["#3b82f6", "#f59e0b", "#e879f9", "#ef4444", "#06b6d4", "#a3e635", "#f97316", "#ffffff"];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const round6 = (n) => Math.round(n * 1e6) / 1e6;

// ── Mapa y capas base ─────────────────────────────────────────────────────
const map = L.map("map", { zoomControl: true, scrollWheelZoom: true });

const sateliteEsri = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 19,
    attribution:
      "Tiles &copy; Esri &mdash; Esri, Maxar, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN",
  }
);

const sateliteGoogle = L.tileLayer("https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}", {
  maxZoom: 21,
  attribution: "Imagery &copy; Google",
});

// Sentinel-2 L2A vía proxy serverless (el token de Sentinel Hub nunca llega al browser)
const shAttrib =
  'Imagery &copy; <a href="https://www.sentinel-hub.com/" target="_blank">Sentinel Hub / ESA</a>';

let s2SelectedDate = null; // YYYY-MM-DD; null = imagen más reciente por tile
const SENTINEL_BASE = ((window.MERS_CONFIG && window.MERS_CONFIG.sentinelBase) || "").replace(/\/$/, "");

function shTileUrl(layer) {
  const date = s2SelectedDate ? `&date=${s2SelectedDate}` : "";
  return `${SENTINEL_BASE}/api/sentinel-proxy?layers=${layer}&x={x}&y={y}&z={z}&maxcc=30${date}`;
}

function shLayer(layer) {
  return L.tileLayer(shTileUrl(layer), { maxZoom: 19, tileSize: 512, zoomOffset: -1, attribution: shAttrib });
}

const shLayers = {
  TRUE_COLOR: shLayer("TRUE_COLOR"),
  NDVI: shLayer("NDVI"),
  FALSE_COLOR: shLayer("FALSE_COLOR"),
  MOISTURE_INDEX: shLayer("MOISTURE_INDEX"),
};

const lotesLayer = L.layerGroup(); // referencia visual, no interactiva
const rodeosLayer = L.layerGroup().addTo(map);

// Sentinel-2 necesita un backend con credenciales: el api/ propio o SENTINEL_BASE (config.js).
function setupLayers(sentinelAvailable) {
  const base = { "🛰 Esri / Maxar": sateliteEsri, "🛰 Google Satélite": sateliteGoogle };
  if (sentinelAvailable) {
    Object.assign(base, {
      "🌿 S2 Color Natural (reciente)": shLayers.TRUE_COLOR,
      "📊 S2 NDVI (vegetación)": shLayers.NDVI,
      "🎨 S2 Falso Color NIR": shLayers.FALSE_COLOR,
      "💧 S2 Índice de Humedad": shLayers.MOISTURE_INDEX,
    });
  }
  (sentinelAvailable ? shLayers.TRUE_COLOR : sateliteEsri).addTo(map);
  L.control
    .layers(base, { "🐄 Rodeos": rodeosLayer, "🟩 Lotes": lotesLayer }, { position: "topright", collapsed: true })
    .addTo(map);
}

// ── Selector de fecha de la imagen Sentinel-2 (◀ fecha ▶) ──────────────────
const s2Picker = $("s2Picker");
let s2Dates = []; // más reciente → más antigua
let s2Index = 0;

function formatS2Date(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function renderS2Picker() {
  const s2Active = Object.values(shLayers).some((l) => map.hasLayer(l));
  if (!s2Dates.length || !s2Active) {
    s2Picker.style.display = "none";
    return;
  }
  s2Picker.style.display = "";
  $("s2Date").textContent = `📡 S2: ${formatS2Date(s2Dates[s2Index])}`;
  $("s2Prev").disabled = s2Index >= s2Dates.length - 1;
  $("s2Next").disabled = s2Index <= 0;
}

function setS2Index(i) {
  s2Index = Math.max(0, Math.min(s2Dates.length - 1, i));
  s2SelectedDate = s2Dates[s2Index];
  Object.entries(shLayers).forEach(([name, lyr]) => lyr.setUrl(shTileUrl(name)));
  renderS2Picker();
}

$("s2Prev").addEventListener("click", () => setS2Index(s2Index + 1));
$("s2Next").addEventListener("click", () => setS2Index(s2Index - 1));
map.on("baselayerchange", renderS2Picker);

async function cargarFechasS2(bounds) {
  try {
    const params = new URLSearchParams({
      minx: bounds.getWest().toFixed(6),
      miny: bounds.getSouth().toFixed(6),
      maxx: bounds.getEast().toFixed(6),
      maxy: bounds.getNorth().toFixed(6),
      maxcc: 30,
    });
    const r = await fetch(`${SENTINEL_BASE}/api/sentinel-date?${params}`);
    if (!r.ok) return;
    const j = await r.json();
    if (j.dates && j.dates.length) {
      s2Dates = j.dates;
      setS2Index(0);
    }
  } catch (_) {}
}

// ── Lotes (solo contorno de referencia) ────────────────────────────────────
async function cargarLotes() {
  try {
    const r = await fetch("data/fields.geojson");
    if (!r.ok) return null;
    const gj = await r.json();
    const layer = L.geoJSON(gj, {
      interactive: false,
      style: { color: "#fde68a", weight: 1.5, fill: false },
      onEachFeature: (f, l) =>
        l.bindTooltip(esc(f.properties?.name || ""), { permanent: true, direction: "center", className: "lote-label" }),
    });
    lotesLayer.addLayer(layer);
    return layer.getBounds();
  } catch (_) {
    return null;
  }
}

// ── Persistencia: API compartida (Neon) o localStorage si no hay backend ──
let storageMode = "local"; // "local" | "shared"
let apiAvailable = false; // hay backend (api/rodeos responde JSON con ok)

function setStatus(text, warn = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("warn", warn);
}

function showStorageStatus() {
  setStatus(storageMode === "shared" ? "☁ Guardado compartido" : "💾 Guardado en este dispositivo");
}

async function api(method, { body, query = "" } = {}, retried = false) {
  const headers = { "Content-Type": "application/json" };
  const key = localStorage.getItem(LS_KEY);
  if (key) headers["x-edit-key"] = key;
  const r = await fetch(`api/rodeos${query}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (r.status === 401 && !retried) {
    const entered = window.prompt("Clave de edición:");
    if (entered) {
      localStorage.setItem(LS_KEY, entered);
      return api(method, { body, query }, true);
    }
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function loadRodeos() {
  try {
    const j = await api("GET");
    apiAvailable = !!(j && j.ok);
    if (j && j.shared) {
      storageMode = "shared";
      return j.rodeos || [];
    }
  } catch (_) {}

  storageMode = "local";
  const raw = localStorage.getItem(LS_RODEOS);
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch (_) {}
  }
  try {
    const r = await fetch("data/rodeos.seed.json");
    if (r.ok) return await r.json();
  } catch (_) {}
  return [];
}

function saveLocal() {
  localStorage.setItem(LS_RODEOS, JSON.stringify([...rodeos.values()].filter((e) => !e.pending).map((e) => e.data)));
}

async function persist(r) {
  if (storageMode === "local") return saveLocal();
  try {
    await api("POST", { body: { rodeo: r } });
    showStorageStatus();
  } catch (_) {
    setStatus("⚠ No se pudo guardar", true);
  }
}

async function persistDelete(id) {
  if (storageMode === "local") return saveLocal();
  try {
    await api("DELETE", { query: `?id=${encodeURIComponent(id)}` });
    showStorageStatus();
  } catch (_) {
    setStatus("⚠ No se pudo eliminar", true);
  }
}

// ── Rodeos: marcadores arrastrables ────────────────────────────────────────
const rodeos = new Map(); // id → { data, marker, pending }

function makeIcon(r) {
  const cab = Number.isFinite(Number(r.cabezas)) && r.cabezas !== "" && r.cabezas !== null ? `${Number(r.cabezas)} cab.` : "";
  return L.divIcon({
    className: "rodeo-icon",
    iconSize: [0, 0],
    html: `<div class="rodeo-pin" style="--c:${esc(r.color)}"><span class="pin-emoji">🐄</span><span class="pin-name">${esc(r.nombre)}</span>${cab ? `<em>${cab}</em>` : ""}</div>`,
  });
}

function addRodeo(r, pending = false) {
  const marker = L.marker([r.lat, r.lng], { icon: makeIcon(r), draggable: true, autoPan: true }).addTo(rodeosLayer);
  const entry = { data: r, marker, pending };
  rodeos.set(r.id, entry);

  marker.on("click", () => abrirEditor(r.id));
  marker.on("dragend", () => {
    const p = marker.getLatLng();
    r.lat = round6(p.lat);
    r.lng = round6(p.lng);
    if (editing && editing.id === r.id) actualizarCoords();
    if (!entry.pending) persist(r);
  });
  return entry;
}

// ── Editor ─────────────────────────────────────────────────────────────────
let editing = null; // { id, snapshot, isNew }

function renderSwatches(selected) {
  $("fColores").innerHTML = COLORES.map(
    (c) => `<button type="button" class="swatch${c === selected ? " sel" : ""}" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`
  ).join("");
}

function actualizarCoords() {
  const r = rodeos.get(editing.id).data;
  $("fCoords").textContent = `${r.lat.toFixed(6)}, ${r.lng.toFixed(6)}`;
}

function refrescarIcono(entry) {
  entry.marker.setIcon(makeIcon(entry.data));
}

function abrirEditor(id, isNew = false) {
  if (editing) cerrarEditor(true);
  const entry = rodeos.get(id);
  if (!entry) return;
  const r = entry.data;
  editing = { id, isNew, snapshot: { nombre: r.nombre, cabezas: r.cabezas, color: r.color, notas: r.notas } };

  $("editorTitle").textContent = isNew ? "Nuevo rodeo" : "Editar rodeo";
  $("fNombre").value = r.nombre;
  $("fCabezas").value = r.cabezas ?? "";
  $("fNotas").value = r.notas || "";
  $("fEliminar").style.display = isNew ? "none" : "";
  renderSwatches(r.color);
  actualizarCoords();
  $("editorOverlay").style.display = "";
}

// revert: descarta los cambios de texto/color (la posición ya quedó guardada al arrastrar)
function cerrarEditor(revert) {
  if (!editing) return;
  const entry = rodeos.get(editing.id);
  if (revert && entry) {
    if (editing.isNew) {
      rodeosLayer.removeLayer(entry.marker);
      rodeos.delete(editing.id);
    } else {
      Object.assign(entry.data, editing.snapshot);
      refrescarIcono(entry);
    }
  }
  editing = null;
  $("editorOverlay").style.display = "none";
}

function editarCampo(campo, valor) {
  if (!editing) return;
  const entry = rodeos.get(editing.id);
  entry.data[campo] = valor;
  refrescarIcono(entry);
}

$("fNombre").addEventListener("input", (e) => editarCampo("nombre", e.target.value));
$("fCabezas").addEventListener("input", (e) => editarCampo("cabezas", e.target.value === "" ? null : Number(e.target.value)));
$("fNotas").addEventListener("input", (e) => editarCampo("notas", e.target.value));
$("fColores").addEventListener("click", (e) => {
  const btn = e.target.closest(".swatch");
  if (!btn) return;
  editarCampo("color", btn.dataset.color);
  renderSwatches(btn.dataset.color);
});

$("fGps").addEventListener("click", () => {
  if (!editing || !navigator.geolocation) {
    setStatus("⚠ GPS no disponible", true);
    return;
  }
  const entry = rodeos.get(editing.id);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      entry.data.lat = round6(pos.coords.latitude);
      entry.data.lng = round6(pos.coords.longitude);
      entry.marker.setLatLng([entry.data.lat, entry.data.lng]);
      map.setView([entry.data.lat, entry.data.lng], Math.max(map.getZoom(), 16));
      actualizarCoords();
      if (!entry.pending) persist(entry.data);
    },
    () => setStatus("⚠ No se pudo obtener la ubicación", true),
    { enableHighAccuracy: true, timeout: 15000 }
  );
});

$("editor").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editing) return;
  const entry = rodeos.get(editing.id);
  entry.data.nombre = entry.data.nombre.trim() || "Rodeo";
  refrescarIcono(entry);
  entry.pending = false;
  const data = entry.data;
  editing = null;
  $("editorOverlay").style.display = "none";
  await persist(data);
});

$("fCancelar").addEventListener("click", () => cerrarEditor(true));

$("fEliminar").addEventListener("click", async () => {
  if (!editing) return;
  const id = editing.id;
  const entry = rodeos.get(id);
  if (!window.confirm(`¿Eliminar "${entry.data.nombre}"?`)) return;
  rodeosLayer.removeLayer(entry.marker);
  rodeos.delete(id);
  editing = null;
  $("editorOverlay").style.display = "none";
  await persistDelete(id);
});

$("addRodeo").addEventListener("click", () => {
  const c = map.getCenter();
  const r = {
    id: "r" + Date.now().toString(36),
    nombre: "Nuevo rodeo",
    cabezas: null,
    color: COLORES[rodeos.size % COLORES.length],
    lat: round6(c.lat),
    lng: round6(c.lng),
    notas: "",
  };
  addRodeo(r, true);
  abrirEditor(r.id, true);
  $("fNombre").select();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") cerrarEditor(true);
});

// ── Inicio ─────────────────────────────────────────────────────────────────
(async function init() {
  const [lotesBounds, lista] = await Promise.all([cargarLotes(), loadRodeos()]);
  setupLayers(apiAvailable || !!SENTINEL_BASE);
  lista.forEach((r) => addRodeo(r));
  showStorageStatus();

  if (rodeos.size) {
    map.fitBounds(L.latLngBounds([...rodeos.values()].map((e) => e.marker.getLatLng())), { padding: [60, 60], maxZoom: 15 });
  } else if (lotesBounds) {
    map.fitBounds(lotesBounds, { padding: [24, 24] });
  } else {
    map.setView([-34.6, -58.4], 5);
  }

  if (lotesBounds && (apiAvailable || SENTINEL_BASE)) cargarFechasS2(lotesBounds);
})();
