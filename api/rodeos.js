// api/rodeos.js — CRUD de rodeos (posición por GPS, sin vínculo a lotes) en Neon/Postgres.
// Sin DATABASE_URL responde { shared: false } y el cliente guarda en localStorage.
//   GET            → { ok, shared, rodeos }
//   POST {rodeo}   → upsert de un rodeo
//   DELETE ?id=    → elimina un rodeo
// Si EDIT_KEY está definida, POST/DELETE exigen el header x-edit-key.
const fs = require("fs");
const path = require("path");
const { neon } = require("@neondatabase/serverless");

function readSeed() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "rodeos.seed.json"), "utf8"));
  } catch {
    return [];
  }
}

function toRow(r) {
  return {
    id: String(r.id || "").slice(0, 40),
    nombre: String(r.nombre || "Rodeo").slice(0, 60),
    cabezas: r.cabezas === null || r.cabezas === "" || r.cabezas === undefined ? null : Math.round(Number(r.cabezas)),
    color: /^#[0-9a-fA-F]{3,8}$/.test(r.color) ? r.color : "#3b82f6",
    lat: Number(r.lat),
    lng: Number(r.lng),
    notas: String(r.notas || "").slice(0, 500),
  };
}

async function ensureTable(sql) {
  const [{ exists }] = await sql`SELECT to_regclass('public.rodeos') IS NOT NULL AS exists`;
  if (exists) return;
  await sql`
    CREATE TABLE IF NOT EXISTS rodeos (
      id         TEXT PRIMARY KEY,
      nombre     TEXT NOT NULL,
      cabezas    INTEGER,
      color      TEXT NOT NULL DEFAULT '#3b82f6',
      lat        DOUBLE PRECISION NOT NULL,
      lng        DOUBLE PRECISION NOT NULL,
      notas      TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  for (const s of readSeed().map(toRow)) {
    await sql`
      INSERT INTO rodeos (id, nombre, cabezas, color, lat, lng, notas)
      VALUES (${s.id}, ${s.nombre}, ${s.cabezas}, ${s.color}, ${s.lat}, ${s.lng}, ${s.notas})
      ON CONFLICT (id) DO NOTHING
    `;
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (!process.env.DATABASE_URL) {
    if (req.method !== "GET") return res.status(405).json({ error: "Sin base de datos" });
    return res.status(200).json({ ok: true, shared: false });
  }

  if (req.method !== "GET" && process.env.EDIT_KEY && req.headers["x-edit-key"] !== process.env.EDIT_KEY) {
    return res.status(401).json({ error: "Clave de edición inválida" });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);
    await ensureTable(sql);

    if (req.method === "GET") {
      const rodeos = await sql`SELECT id, nombre, cabezas, color, lat, lng, notas FROM rodeos ORDER BY nombre`;
      return res.status(200).json({ ok: true, shared: true, rodeos });
    }

    if (req.method === "POST") {
      const r = toRow(req.body?.rodeo || {});
      if (!r.id || !Number.isFinite(r.lat) || !Number.isFinite(r.lng)) {
        return res.status(400).json({ error: "Rodeo inválido: id, lat y lng son obligatorios" });
      }
      await sql`
        INSERT INTO rodeos (id, nombre, cabezas, color, lat, lng, notas, updated_at)
        VALUES (${r.id}, ${r.nombre}, ${r.cabezas}, ${r.color}, ${r.lat}, ${r.lng}, ${r.notas}, NOW())
        ON CONFLICT (id) DO UPDATE SET
          nombre = EXCLUDED.nombre, cabezas = EXCLUDED.cabezas, color = EXCLUDED.color,
          lat = EXCLUDED.lat, lng = EXCLUDED.lng, notas = EXCLUDED.notas, updated_at = NOW()
      `;
      return res.status(200).json({ ok: true });
    }

    if (req.method === "DELETE") {
      const { id } = req.query;
      if (!id) return res.status(400).json({ error: "Falta ?id=" });
      await sql`DELETE FROM rodeos WHERE id = ${id}`;
      return res.status(200).json({ ok: true });
    }

    return res.status(405).end();
  } catch (err) {
    console.error("rodeos:", err.message);
    return res.status(500).json({ error: err.message });
  }
};
