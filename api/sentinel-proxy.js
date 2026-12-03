// api/sentinel-proxy.js — proxy para Sentinel Hub Process API
// El token se obtiene server-side; el browser nunca ve las credenciales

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

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token error ${res.status}: ${text}`);
  }

  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiry = Date.now() + (data.expires_in - 60) * 1000;
  return cachedToken;
}

// Tile x/y/z → bbox en WGS84 (lon/lat) para CRS84
function tileToBboxWGS84(x, y, z) {
  const n = Math.pow(2, z);
  const lonLeft   = (x / n) * 360 - 180;
  const lonRight  = ((x + 1) / n) * 360 - 180;
  const latTop    = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
  const latBottom = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1) / n))) * 180 / Math.PI;
  return [lonLeft, latBottom, lonRight, latTop];
}

const EVALSCRIPTS = {
  TRUE_COLOR: `//VERSION=3
function setup(){return{input:["B02","B03","B04"],output:{bands:3}}}
function evaluatePixel(s){return[2.5*s.B04,2.5*s.B03,2.5*s.B02]}`,

  NDVI: `//VERSION=3
function setup(){return{input:["B04","B08"],output:{bands:3}}}
function evaluatePixel(s){
  const ndvi=(s.B08-s.B04)/(s.B08+s.B04);
  if(ndvi<-0.5)return[0.05,0.05,0.05];
  if(ndvi<0)return[0.75+1.5*ndvi,0.75+1.5*ndvi,0.75+1.5*ndvi];
  if(ndvi<0.2)return[1-5*ndvi,1,0];
  if(ndvi<0.5)return[0,1,0];
  return[0,0.6,0];
}`,

  FALSE_COLOR: `//VERSION=3
function setup(){return{input:["B03","B04","B08"],output:{bands:3}}}
function evaluatePixel(s){return[2.5*s.B08,2.5*s.B04,2.5*s.B03]}`,

  MOISTURE_INDEX: `//VERSION=3
function setup(){return{input:["B8A","B11"],output:{bands:3}}}
function evaluatePixel(s){
  const mi=(s.B8A-s.B11)/(s.B8A+s.B11);
  if(mi<-0.8)return[0.5,0.5,0.5];
  if(mi<0)return[mi+1,mi+1,1];
  if(mi<0.2)return[0,0.9,1-mi*4.5];
  return[0,0.5,0.9];
}`,
};

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();

  if (!process.env.SH_CLIENT_ID || !process.env.SH_CLIENT_SECRET) {
    return res.status(204).setHeader("Cache-Control", "no-store").end();
  }

  const { layers, x, y, z, maxcc, date } = req.query;

  if (!layers || x == null || y == null || z == null) {
    return res.status(400).json({ error: "Faltan parámetros: layers, x, y, z" });
  }

  const evalscript = EVALSCRIPTS[layers];
  if (!evalscript) {
    return res.status(400).json({ error: `Capa desconocida: ${layers}` });
  }

  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: "Formato de date inválido, usar YYYY-MM-DD" });
  }

  const bbox = tileToBboxWGS84(parseInt(x), parseInt(y), parseInt(z));

  const payload = {
    input: {
      bounds: {
        bbox,
        properties: { crs: "http://www.opengis.net/def/crs/OGC/1.3/CRS84" },
      },
      data: [{
        type: "sentinel-2-l2a",
        dataFilter: {
          maxCloudCoverage: parseInt(maxcc) || 30,
          // Con date se pide solo ese día; sin date se usa la imagen más reciente
          ...(date && { timeRange: { from: `${date}T00:00:00Z`, to: `${date}T23:59:59Z` } }),
        },
      }],
    },
    output: {
      width: 512,
      height: 512,
      responses: [{ identifier: "default", format: { type: "image/jpeg" } }],
    },
    evalscript,
  };

  try {
    const token = await getToken().catch(() => null);
    if (!token) {
      return res.status(204).setHeader("Cache-Control", "no-store").end();
    }

    const upstream = await fetch("https://sh.dataspace.copernicus.eu/api/v1/process", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Accept": "image/jpeg",
      },
      body: JSON.stringify(payload),
    });

    if (!upstream.ok) {
      const text = await upstream.text();
      console.error("SH Process API error:", upstream.status, text.slice(0, 300));
      return res.status(upstream.status).send(text);
    }

    res.setHeader("Content-Type", "image/jpeg");
    // s-maxage: CDN de Vercel cachea el tile por 12h (S2 actualiza cada ~5 días)
    // max-age: el browser lo cachea 12h también
    // stale-while-revalidate: si venció, sirve el tile viejo mientras refresca en segundo plano
    res.setHeader("Cache-Control", "public, s-maxage=43200, max-age=43200, stale-while-revalidate=3600");
    const buffer = await upstream.arrayBuffer();
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.warn("sentinel-proxy fallback:", err.message);
    res.status(204).setHeader("Cache-Control", "no-store").end();
  }
};
