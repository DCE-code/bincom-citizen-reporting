const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { after, before, test } = require("node:test");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const serverFile = path.resolve(__dirname, "..", "server.js");
let server;
let dataDirectory;
let baseUrl;
let account;

async function getAvailablePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function request(endpoint, options) {
  const response = await fetch(`${baseUrl}${endpoint}`, options);
  const body = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : await response.text();
  return { response, body };
}

before(async () => {
  dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "citizen-reporting-"));
  const port = await getAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [serverFile], {
    cwd: path.dirname(serverFile),
    env: {
      ...process.env,
      PORT: String(port),
      CITIZEN_DATA_FILE: path.join(dataDirectory, "server-data.json")
    },
    stdio: "ignore"
  });

  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Test server exited with code ${server.exitCode}`);
    try {
      const { response } = await request("/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Test server did not start in time");
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
  }
  if (dataDirectory) await fs.rm(dataDirectory, { recursive: true, force: true });
});

test("serves the app and reports API health", async () => {
  const [page, health, cordovaScript] = await Promise.all([
    request("/"),
    request("/api/health"),
    request("/cordova.js")
  ]);
  assert.equal(page.response.status, 200);
  assert.match(page.body, /Citizen Report/);
  assert.deepEqual(health.body, { ok: true });
  assert.equal(cordovaScript.response.status, 200);
  assert.equal(cordovaScript.response.headers.get("content-type"), "application/javascript; charset=utf-8");
});

test("registers and authenticates accounts", async () => {
  const email = `reporter-${Date.now()}@example.com`;
  const registration = await request("/api/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Test Reporter", email, password: "securepass123" })
  });
  assert.equal(registration.response.status, 201);
  assert.equal(registration.body.user.email, email);
  assert.ok(registration.body.token);
  account = registration.body;

  const login = await request("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "securepass123" })
  });
  assert.equal(login.response.status, 200);
  assert.equal(login.body.user.id, account.user.id);

  const rejectedLogin = await request("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "incorrect-password" })
  });
  assert.equal(rejectedLogin.response.status, 401);

  const invalidJson = await request("/api/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{invalid"
  });
  assert.equal(invalidJson.response.status, 400);
  assert.equal(invalidJson.body.error, "Request body must be valid JSON.");
});

test("submits, filters, and returns only the signed-in user's reports", async () => {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${account.token}`
  };
  const submission = await request("/api/incidents", {
    method: "POST",
    headers,
    body: JSON.stringify({
      category: "Accident",
      title: "Test road incident",
      description: "Test report description",
      image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=",
      latitude: 6.45,
      longitude: 3.39
    })
  });
  assert.equal(submission.response.status, 201);

  const [allIncidents, filtered, recent, myReports, unauthorized] = await Promise.all([
    request("/api/incidents"),
    request("/api/incidents?category=Accident"),
    request(`/api/incidents?since=${encodeURIComponent(new Date(0).toISOString())}`),
    request("/api/my-incidents", { headers }),
    request("/api/my-incidents")
  ]);
  const submittedId = submission.body.incident.id;
  assert.equal(submission.body.incident.latitude, 6.45);
  assert.equal(submission.body.incident.longitude, 3.39);
  assert.match(submission.body.incident.image, /^data:image\/png;base64,/);
  assert.ok(allIncidents.body.incidents.some((incident) => incident.id === submittedId));
  assert.ok(filtered.body.incidents.some((incident) => incident.id === submittedId));
  assert.ok(recent.body.incidents.some((incident) => incident.id === submittedId));
  assert.deepEqual(myReports.body.incidents.map((incident) => incident.id), [submittedId]);
  assert.equal(unauthorized.response.status, 401);

  const invalidCategory = await request("/api/incidents", {
    method: "POST",
    headers,
    body: JSON.stringify({ category: "Unknown", title: "Test", description: "Invalid category" })
  });
  assert.equal(invalidCategory.response.status, 400);

  const invalidCoordinates = await request("/api/incidents", {
    method: "POST",
    headers,
    body: JSON.stringify({ category: "Accident", title: "Test", description: "Invalid coordinates", latitude: 100, longitude: 10 })
  });
  assert.equal(invalidCoordinates.response.status, 400);

  const invalidImage = await request("/api/incidents", {
    method: "POST",
    headers,
    body: JSON.stringify({ category: "Accident", title: "Test", description: "Invalid image", image: "javascript:alert(1)" })
  });
  assert.equal(invalidImage.response.status, 400);
});
