const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const port = Number(process.env.PORT) || 3000;
const dataFile = process.env.CITIZEN_DATA_FILE || path.join(__dirname, "server-data.json");
const webRoot = path.join(__dirname, "www");
let db = { users: [], incidents: [] };

try {
  if (fs.existsSync(dataFile)) db = JSON.parse(fs.readFileSync(dataFile, "utf8"));
} catch (error) {
  console.error("Could not load server data:", error.message);
}

const sessions = new Map();
const safeParse = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

function saveDb() {
  fs.writeFileSync(dataFile, JSON.stringify(db, null, 2));
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  return crypto.timingSafeEqual(
    Buffer.from(crypto.scryptSync(password, stored.salt, 64).toString("hex"), "hex"),
    Buffer.from(stored.hash, "hex")
  );
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 8 * 1024 * 1024) {
        reject(new Error("Request is too large"));
        request.destroy();
      }
    });
    request.on("end", () => resolve(body ? safeParse(body, null) : {}));
  });
}

function getUser(request) {
  const authorization = request.headers.authorization || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const userId = sessions.get(token);
  return db.users.find((user) => user.id === userId) || null;
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (request.method === "OPTIONS") return sendJson(response, 204, {});

  if (url.pathname === "/api/health" && request.method === "GET") {
    return sendJson(response, 200, { ok: true });
  }

  if (url.pathname === "/api/register" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const name = String(body?.name || "").trim();
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      if (name.length < 2 || !email.includes("@") || password.length < 6) {
        return sendJson(response, 400, { error: "Enter a name, valid email and a password of at least 6 characters." });
      }
      if (db.users.some((user) => user.email === email)) {
        return sendJson(response, 409, { error: "An account already exists for this email." });
      }
      const user = {
        id: crypto.randomUUID(),
        name,
        email,
        password: hashPassword(password),
        createdAt: new Date().toISOString()
      };
      db.users.push(user);
      saveDb();
      const token = crypto.randomBytes(32).toString("hex");
      sessions.set(token, user.id);
      return sendJson(response, 201, { token, user: publicUser(user) });
    } catch (error) {
      return sendJson(response, 400, { error: error.message });
    }
  }

  if (url.pathname === "/api/login" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const user = db.users.find((candidate) => candidate.email === email);
      if (!user || !verifyPassword(password, user.password)) {
        return sendJson(response, 401, { error: "Invalid email or password." });
      }
      const token = crypto.randomBytes(32).toString("hex");
      sessions.set(token, user.id);
      return sendJson(response, 200, { token, user: publicUser(user) });
    } catch (error) {
      return sendJson(response, 400, { error: error.message });
    }
  }

  if (url.pathname === "/api/incidents" && request.method === "GET") {
    const category = url.searchParams.get("category");
    const since = url.searchParams.get("since");
    let incidents = [...db.incidents];
    if (category) incidents = incidents.filter((incident) => incident.category === category);
    if (since) incidents = incidents.filter((incident) => incident.createdAt > since);
    return sendJson(response, 200, {
      incidents: incidents.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    });
  }

  if (url.pathname === "/api/incidents" && request.method === "POST") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Please log in." });
    try {
      const body = await readJson(request);
      const category = String(body?.category || "").trim();
      const title = String(body?.title || "").trim();
      const description = String(body?.description || "").trim();
      if (!category || !title || !description) {
        return sendJson(response, 400, { error: "Category, title and description are required." });
      }
      const incident = {
        id: crypto.randomUUID(),
        reporterId: user.id,
        reporterName: user.name,
        category,
        title,
        description,
        image: String(body?.image || "").slice(0, 3 * 1024 * 1024),
        latitude: body?.latitude ?? null,
        longitude: body?.longitude ?? null,
        createdAt: new Date().toISOString()
      };
      db.incidents.unshift(incident);
      saveDb();
      return sendJson(response, 201, { incident });
    } catch (error) {
      return sendJson(response, 400, { error: error.message });
    }
  }

  if (url.pathname === "/api/my-incidents" && request.method === "GET") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Please log in." });
    const incidents = db.incidents
      .filter((incident) => incident.reporterId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return sendJson(response, 200, { incidents });
  }

  const relativePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const filePath = path.resolve(webRoot, relativePath);
  if (!filePath.startsWith(webRoot)) return sendJson(response, 403, { error: "Forbidden" });

  fs.readFile(filePath, (error, content) => {
    if (error) return sendJson(response, 404, { error: "Not found" });
    const types = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
    response.writeHead(200, { "Content-Type": types[path.extname(filePath)] || "application/octet-stream" });
    response.end(content);
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Citizen Reporting server: http://localhost:${port}`);
});
