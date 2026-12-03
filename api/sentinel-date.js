// api/sentinel-date.js — retorna la fecha de la imagen S2 más reciente sobre el área

let cachedToken = null;
let tokenExpiry = 0;

async function getToken() {
  if (cachedToken && Date.now() < tokenExpiry) return cachedToken;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: process.env.SH_CLIENT_ID,
    client_secret: process.env.SH_CLIENT_SECRET,
  });
  const res = await fetch("https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`Token error ${res.status}`);
  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiry = Date.now() + (data.expires_in - 60) * 1000;
  return cachedToken;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method !== "GET") return res.status(405).end();

  if (!process.env.SH_CLIENT_ID || !process.env.SH_CLIENT_SECRET) {
    return res.status(200).json({ date: null });
  }

  // bbox del campo: puede venir como query params o usamos el centro del campo
  const { minx, miny, maxx, maxy, maxcc = "30" } = req.query;

  // Requiere bbox
  if (!minx || !miny || !maxx || !maxy) {
    return res.status(400).json({ error: "Faltan parámetros: minx, miny, maxx, maxy" });
  }

  try {
    const token = await getToken();

    const body = {
      collections: ["sentinel-2-l2a"],
      bbox: [parseFloat(minx), parseFloat(miny), parseFloat(maxx), parseFloat(maxy)],
      limit: 100,
      // Ventana acotada: así el límite de 100 alcanza sin depender del orden
      datetime: `${new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10)}T00:00:00Z/${new Date().toISOString().slice(0, 10)}T23:59:59Z`,
      filter: `eo:cloud_cover <= ${parseInt(maxcc)}`,
      "filter-lang": "cql2-text",
    };

    const r = await fetch("https://sh.dataspace.copernicus.eu/api/v1/catalog/1.0.0/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    if (!r.ok) {
      const text = await r.text();
      return res.status(r.status).json({ error: text });
    }

    const data = await r.json();
    const features = (data.features || []).slice().sort((a, b) =>
      (b.properties?.datetime || "").localeCompare(a.properties?.datetime || ""));
    if (!features.length) return res.status(200).json({ date: null, dates: [] });

    // datetime es ISO 8601, ej: "2026-05-08T10:23:45Z"
    const datetime = features[0].properties?.datetime || features[0].id;

    // Días (YYYY-MM-DD, UTC) con imagen disponible, de más reciente a más antiguo
    const dates = [...new Set(
      features.map(f => (f.properties?.datetime || "").slice(0, 10)).filter(Boolean)
    )];

    res.setHeader("Cache-Control", "public, s-maxage=3600, max-age=3600");
    return res.status(200).json({ date: datetime, dates });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
