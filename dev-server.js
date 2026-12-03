// dev-server.js — servidor local: estáticos + endpoints /api (puerto 3333)
const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const envFile = path.join(__dirname, ".env.local");
if (fs.existsSync(envFile)) {
  fs.readFileSync(envFile, "utf8").split(/\r?\n/).forEach((line) => {
    line = line.trim();
    if (!line || line.startsWith("#")) return;
    const eq = line.indexOf("=");
    if (eq < 0) return;
    const k = line.slice(0, eq).trim();
    if (k) process.env[k] = line.slice(eq + 1).trim();
  });
}

const PORT = process.env.PORT || 3333;

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "application/javascript",
  ".json": "application/json", ".geojson": "application/json", ".png": "image/png",
  ".jpg": "image/jpeg", ".ico": "image/x-icon",
};

const apiHandlers = {
  "/api/sentinel-proxy": require("./api/sentinel-proxy"),
  "/api/sentinel-date": require("./api/sentinel-date"),
  "/api/rodeos": require("./api/rodeos"),
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const handler = apiHandlers[url.pathname];

  if (handler) {
    req.query = Object.fromEntries(url.searchParams.entries());
    req.body = await new Promise((resolve) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        try { resolve(JSON.parse(data)); } catch { resolve({}); }
      });
    });
    const mockRes = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; return this; },
      status(code) { this.statusCode = code; return this; },
      json(obj) { this.headers["Content-Type"] = "application/json"; this.send(JSON.stringify(obj)); },
      send(data) { res.writeHead(this.statusCode, this.headers); res.end(data); },
      end(data) { res.writeHead(this.statusCode, this.headers); res.end(data); },
    };
    try {
      await handler(req, mockRes);
    } catch (e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  const filePath = path.join(__dirname, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname));
  if (!filePath.startsWith(__dirname)) { res.writeHead(403); return res.end(); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
}).listen(PORT, () => console.log(`\n  ✓ MERS Online: http://localhost:${PORT}\n`));
