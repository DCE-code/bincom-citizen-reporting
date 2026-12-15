const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const port = Number(process.env.PORT) || 3000;
const dataFile = process.env.CITIZEN_DATA_FILE || path.join(__dirname, "server-data.json");
const webRoot = path.join(__dirname, "www");
const categories = new Set(["Accident", "Fighting", "Rioting", "Fire", "Robbery", "Other"]);
let db = { users: [], incidents: [] };

try {
  if (fs.existsSync(dataFile)) db = JSON.parse(fs.readFileSync(dataFile, "utf8"));
} catch (error) {
  console.error("Could not load server data:", error.message);
  throw error;
}

const sessions = new Map();

function saveDb() {
  const temporaryFile = `${dataFile}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(db, null, 2));
  fs.renameSync(temporaryFile, dataFile);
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
    let tooLarge = false;
    request.on("data", (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (body.length > 8 * 1024 * 1024) {
        tooLarge = true;
        reject(new Error("Request is too large."));
      }
    });
    request.on("end", () => {
      if (tooLarge) return;
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Request body must be valid JSON."));
      }
    });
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
      if (name.length < 2 || name.length > 80 || email.length > 254
          || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 6 || password.length > 128) {
        return sendJson(response, 400, { error: "Enter a name (2-80 characters), valid email and a password of 6-128 characters." });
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
      const image = body?.image == null ? "" : body.image;
      const latitude = body?.latitude == null || body.latitude === "" ? null : Number(body.latitude);
      const longitude = body?.longitude == null || body.longitude === "" ? null : Number(body.longitude);
      if (!categories.has(category) || title.length < 1 || title.length > 120 || description.length < 1 || description.length > 2000) {
        return sendJson(response, 400, { error: "Choose a valid category, a title (1-120 characters) and a description (1-2000 characters)." });
      }
      if ((latitude === null) !== (longitude === null)
          || (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90))
          || (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180))) {
        return sendJson(response, 400, { error: "Provide both valid latitude and longitude coordinates, or leave both empty." });
      }
      if (typeof image !== "string" || image.length > 3 * 1024 * 1024
          || (image && !/^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image))) {
        return sendJson(response, 400, { error: "The picture must be a supported image smaller than 2 MB." });
      }
      const incident = {
        id: crypto.randomUUID(),
        reporterId: user.id,
        reporterName: user.name,
        category,
        title,
        description,
        image,
        latitude,
        longitude,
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

  if (url.pathname === "/cordova.js" && request.method === "GET") {
    response.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
    return response.end("");
  }

  const relativePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const filePath = path.resolve(webRoot, relativePath);
  const pathFromRoot = path.relative(webRoot, filePath);
  if (pathFromRoot.startsWith("..") || path.isAbsolute(pathFromRoot)) return sendJson(response, 403, { error: "Forbidden" });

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
