// Citizen Report App - Bincom Mobile App Assessment

const CATEGORIES = [
  "All",
  "Accident",
  "Fighting",
  "Rioting",
  "Fire",
  "Robbery",
  "Other"
];

function readStoredUser() {
  try {
    const user = JSON.parse(
      localStorage.getItem("citizenUser") || "null"
    );

    return user &&
      typeof user.name === "string" &&
      typeof user.email === "string"
      ? user
      : null;
  } catch (error) {
    console.warn("Could not read the saved account:", error.message);
    return null;
  }
}

let currentUser = readStoredUser();
let authToken = localStorage.getItem("citizenToken") || "";
let incidents = [];
let selectedCategory = "All";
let authMode = "login";
let currentLocation = {
  latitude: null,
  longitude: null
};
let lastIncidentTime =
  localStorage.getItem("citizenLastIncidentTime") || "";

function getApiBase() {
  const saved = localStorage.getItem("citizenApiBase");

  if (saved) {
    return saved.replace(/\/$/, "");
  }

  if (window.cordova) {
    return "https://bincom-citizen-reporting.onrender.com";
  }

  return window.location.origin !== "null"
    ? window.location.origin
    : "http://localhost:3000";
}

function getElement(id) {
  return document.getElementById(id);
}

// Corrected API function
async function api(path, options = {}) {
  const headers = {
    ...(options.headers || {})
  };

  if (
    options.body !== undefined &&
    !Object.keys(headers).some(
      (key) => key.toLowerCase() === "content-type"
    )
  ) {
    headers["Content-Type"] = "application/json";
  }

  if (authToken && path !== "/api/health") {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const response = await fetch(`${getApiBase()}${path}`, {
    ...options,
    headers
  });

  let body = {};

  try {
    body = await response.json();
  } catch (_) {}

  if (response.status === 401 && authToken) {
    clearAuthSession();
  }

  if (!response.ok) {
    throw new Error(
      body.error || "The server could not complete the request."
    );
  }

  return body;
}

function escapeHTML(value) {
  const div = document.createElement("div");
  div.textContent = String(value ?? "");
  return div.innerHTML;
}

function showScreen(screenId) {
  document.querySelectorAll(".screen").forEach((screen) => {
    screen.classList.remove("active");
  });

  const selected = getElement(screenId);

  if (selected) {
    selected.classList.add("active");
  }

  if (screenId === "homeScreen") {
    loadIncidents();
  }

  if (screenId === "myReportsScreen") {
    loadMyReports();
  }

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

function showAuthScreen() {
  if (currentUser) {
    if (!confirm(`Sign out ${currentUser.name}?`)) {
      return;
    }

    logout();
    return;
  }

  showScreen("authScreen");
}

function setAuthMode(mode) {
  authMode = mode;

  const registering = mode === "register";

  getElement("authTitle").textContent =
    registering ? "Create Account" : "Login";

  getElement("authDescription").textContent = registering
    ? "Create an account before submitting incidents."
    : "Sign in to report incidents and view your reports.";

  getElement("authName").hidden = !registering;
  getElement("authName").required = registering;
  getElement("nameLabel").hidden = !registering;

  getElement("authSubmit").textContent =
    registering ? "Create Account" : "Login";

  getElement("authModeButton").textContent = registering
    ? "Already have an account? Login"
    : "Create an account";

  getElement("authPassword").autocomplete =
    registering ? "new-password" : "current-password";
}

function setupAuthForm() {
  getElement("authModeButton").addEventListener("click", () => {
    setAuthMode(authMode === "login" ? "register" : "login");
  });

  getElement("authForm").addEventListener(
    "submit",
    async (event) => {
      event.preventDefault();

      const submit = getElement("authSubmit");
      submit.disabled = true;

      try {
        const body = {
          email: getElement("authEmail").value.trim(),
          password: getElement("authPassword").value
        };

        if (authMode === "register") {
          body.name = getElement("authName").value.trim();
        }

        const result = await api(
          authMode === "register"
            ? "/api/register"
            : "/api/login",
          {
            method: "POST",
            body: JSON.stringify(body)
          }
        );

        authToken = result.token;
        currentUser = result.user;

        localStorage.setItem("citizenToken", authToken);
        localStorage.setItem(
          "citizenUser",
          JSON.stringify(currentUser)
        );

        updateAuthHeader();
        getElement("authForm").reset();
        showScreen("homeScreen");

      } catch (error) {
        alert(error.message);
      } finally {
        submit.disabled = false;
      }
    }
  );
}

function validateApiBase(value) {
  let url;

  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(
      "Enter a valid server URL, including http:// or https://."
    );
  }

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Use an http:// or https:// server URL without a path, query, or password."
    );
  }

  if (
    window.cordova &&
    url.protocol === "http:" &&
    url.hostname !== "10.0.2.2"
  ) {
    throw new Error(
      "Android requires an HTTPS server, except for the Android emulator address http://10.0.2.2:3000."
    );
  }

  return url.origin;
}

function setupApiSettingsForm() {
  const form = getElement("apiSettingsForm");
  const input = getElement("apiBaseUrl");
  const status = getElement("apiSettingsStatus");
  const submit = getElement("apiSettingsSubmit");

  input.value = getApiBase();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    status.textContent = "";
    submit.disabled = true;

    try {
      const base = validateApiBase(input.value);
      const previousBase = getApiBase();
      const previousSavedBase =
        localStorage.getItem("citizenApiBase");

      localStorage.setItem("citizenApiBase", base);

      try {
        const result = await api("/api/health");

        if (!result.ok) {
          throw new Error(
            "The server returned an unexpected health response."
          );
        }
      } catch (error) {
        if (previousSavedBase === null) {
          localStorage.removeItem("citizenApiBase");
        } else {
          localStorage.setItem(
            "citizenApiBase",
            previousSavedBase
          );
        }

        throw error;
      }

      input.value = base;

      if (previousBase !== base) {
        clearAuthSession();
      }

      localStorage.removeItem("citizenLastIncidentTime");
      lastIncidentTime = "";

      status.textContent = previousBase === base
        ? "Connected. This server is saved on this device."
        : "Connected. Sign in again to this server to submit and view your reports.";

      loadIncidents();

    } catch (error) {
      status.textContent =
        `Connection failed: ${error.message}`;
    } finally {
      submit.disabled = false;
    }
  });

  getElement("apiSettingsReset").addEventListener(
    "click",
    async () => {
      const previousBase = getApiBase();
      const previousSavedBase =
        localStorage.getItem("citizenApiBase");

      localStorage.removeItem("citizenApiBase");
      status.textContent = "Checking the default server...";

      try {
        const result = await api("/api/health");

        if (!result.ok) {
          throw new Error(
            "The default server returned an unexpected health response."
          );
        }

        input.value = getApiBase();

        if (previousBase !== getApiBase()) {
          clearAuthSession();
        }

        localStorage.removeItem("citizenLastIncidentTime");
        lastIncidentTime = "";

        status.textContent = previousBase === getApiBase()
          ? "Connected to the default server."
          : "Connected to the default server. Sign in again to submit and view your reports.";

        loadIncidents();

      } catch (error) {
        if (previousSavedBase !== null) {
          localStorage.setItem(
            "citizenApiBase",
            previousSavedBase
          );
        }

        input.value = getApiBase();

        status.textContent =
          `Default server unavailable: ${error.message}`;
      }
    }
  );
}

function clearAuthSession() {
  authToken = "";
  currentUser = null;

  localStorage.removeItem("citizenToken");
  localStorage.removeItem("citizenUser");

  updateAuthHeader();
}

function logout() {
  clearAuthSession();
  showScreen("homeScreen");
}

function updateAuthHeader() {
  getElement("authHeaderButton").textContent =
    currentUser ? "Logout" : "Login";

  getElement("authHeaderButton").title =
    currentUser ? currentUser.name : "";
}

function getLocation() {
  const status = getElement("locationStatus");

  currentLocation = {
    latitude: null,
    longitude: null
  };

  getElement("latitude").value = "";
  getElement("longitude").value = "";

  if (!navigator.geolocation) {
    status.textContent = "Geolocation is not supported.";
    return;
  }

  status.textContent = "Getting your location...";

  navigator.geolocation.getCurrentPosition(
    (position) => {
      currentLocation = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude
      };

      getElement("latitude").value =
        currentLocation.latitude;

      getElement("longitude").value =
        currentLocation.longitude;

      status.textContent =
        `Location captured: ${currentLocation.latitude.toFixed(5)}, ${currentLocation.longitude.toFixed(5)}`;
    },
    () => {
      status.textContent =
        "Location unavailable. Please allow location access.";
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0
    }
  );
}

function setupIncidentForm() {
  getElement("incidentForm").addEventListener(
    "submit",
    async (event) => {
      event.preventDefault();

      if (!authToken) {
        alert("Please login before submitting a report.");
        showScreen("authScreen");
        return;
      }

      const category = getElement("category").value;
      const title = getElement("title").value.trim();
      const description =
        getElement("description").value.trim();
      const photo = getElement("photo").files[0];

      if (!category || !title || !description) {
        alert("Please complete all required fields.");
        return;
      }

      const submit = getElement("incidentForm")
        .querySelector('button[type="submit"]');

      submit.disabled = true;

      try {
        let image = "";

        if (photo) {
          if (!photo.type.startsWith("image/")) {
            throw new Error("Please select an image file.");
          }

          if (photo.size > 2 * 1024 * 1024) {
            throw new Error(
              "Please choose an image smaller than 2 MB."
            );
          }

          image = await new Promise((resolve, reject) => {
            const reader = new FileReader();

            reader.onload = () => resolve(reader.result);

            reader.onerror = () => reject(
              new Error("The selected picture could not be read.")
            );

            reader.readAsDataURL(photo);
          });
        }

        await api("/api/incidents", {
          method: "POST",
          body: JSON.stringify({
            category,
            title,
            description,
            image,
            latitude: getElement("latitude").value || null,
            longitude: getElement("longitude").value || null
          })
        });

        alert("Incident submitted successfully.");

        getElement("incidentForm").reset();
        getElement("locationStatus").textContent =
          "Location not captured";

        currentLocation = {
          latitude: null,
          longitude: null
        };

        showScreen("homeScreen");

      } catch (error) {
        alert(error.message);
      } finally {
        submit.disabled = false;
      }
    }
  );
}

function renderCategoryFilters() {
  getElement("categoryFilters").innerHTML =
    CATEGORIES.map((category) => `
      <button
        type="button"
        class="${category === selectedCategory ? "active" : ""}"
        onclick="filterIncidents('${category}')"
      >
        ${escapeHTML(category)}
      </button>
    `).join("");
}

function filterIncidents(category) {
  selectedCategory = category;
  renderCategoryFilters();
  loadIncidents();
}

async function loadIncidents() {
  const container = getElement("incidentList");

  container.innerHTML =
    '<div class="empty-state"><p>Loading incidents...</p></div>';

  try {
    const query = selectedCategory === "All"
      ? ""
      : `?category=${encodeURIComponent(selectedCategory)}`;

    const result = await api(`/api/incidents${query}`);

    if (!lastIncidentTime && result.incidents.length) {
      lastIncidentTime = result.incidents[0].createdAt;

      localStorage.setItem(
        "citizenLastIncidentTime",
        lastIncidentTime
      );
    }

    incidents = result.incidents;
    renderIncidentCards(result.incidents, container);

  } catch (error) {
    container.innerHTML = `
      <div class="empty-state">
        <p>
          Could not load incidents:
          ${escapeHTML(error.message)}
          <br>
          Check that the server is running.
        </p>
      </div>
    `;
  }
}

async function loadMyReports() {
  const container = getElement("myReports");

  if (!authToken) {
    container.innerHTML =
      '<div class="empty-state"><p>Please login to view your reports.</p></div>';
    return;
  }

  container.innerHTML =
    '<div class="empty-state"><p>Loading your reports...</p></div>';

  try {
    const result = await api("/api/my-incidents");

    renderIncidentCards(result.incidents, container);

  } catch (error) {
    container.innerHTML = `
      <div class="empty-state">
        <p>${escapeHTML(error.message)}</p>
      </div>
    `;
  }
}

function renderIncidentCards(items, container) {
  if (!items.length) {
    container.innerHTML =
      '<div class="empty-state"><p>No incidents found.</p></div>';
    return;
  }

  container.innerHTML = items.map((incident) => `
    <article class="incident-card">
      <span class="category">
        ${escapeHTML(incident.category)}
      </span>

      <h3>${escapeHTML(incident.title)}</h3>

      ${
        incident.image
          ? `<img class="incident-image"
              src="${escapeHTML(incident.image)}"
              alt="Incident picture">`
          : ""
      }

      <p>${escapeHTML(incident.description)}</p>

      ${
        incident.latitude != null &&
        incident.longitude != null
          ? `<p class="coordinates">
              Latitude: ${escapeHTML(incident.latitude)}
              |
              Longitude: ${escapeHTML(incident.longitude)}
            </p>`
          : '<p class="coordinates">Location not provided</p>'
      }

      <p class="coordinates">
        Reported by ${escapeHTML(incident.reporterName)}
        on ${escapeHTML(
          new Date(incident.createdAt).toLocaleString()
        )}
      </p>
    </article>
  `).join("");
}

async function checkNewIncidents() {
  try {
    const query = lastIncidentTime
      ? `?since=${encodeURIComponent(lastIncidentTime)}`
      : "";

    const result = await api(`/api/incidents${query}`);

    if (result.incidents.length) {
      const newest = result.incidents[0].createdAt;

      if (lastIncidentTime && newest !== lastIncidentTime) {
        notifyNewIncident(result.incidents[0]);
      }

      lastIncidentTime = newest;

      localStorage.setItem(
        "citizenLastIncidentTime",
        newest
      );

      if (
        getElement("homeScreen").classList.contains("active")
      ) {
        loadIncidents();
      }

      if (
        getElement("myReportsScreen").classList.contains("active")
      ) {
        loadMyReports();
      }
    }

  } catch (error) {
    console.warn(
      "Could not check for new incidents:",
      error.message
    );
  }
}

function notifyNewIncident(incident) {
  const title = "New incident reported";

  if (
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    new Notification(title, {
      body: incident.title
    });
    return;
  }

  if (
    window.cordova &&
    navigator.notification &&
    navigator.notification.alert
  ) {
    navigator.notification.alert(
      incident.title,
      null,
      title
    );
    return;
  }

  let toast = getElement("incidentNotification");

  if (!toast) {
    toast = document.createElement("div");
    toast.id = "incidentNotification";
    toast.className = "notification-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);
  }

  toast.textContent = `${title}: ${incident.title}`;
  toast.classList.add("visible");

  window.clearTimeout(toast.hideTimeout);

  toast.hideTimeout = window.setTimeout(
    () => toast.classList.remove("visible"),
    5000
  );
}

document.addEventListener("DOMContentLoaded", () => {
  if (!lastIncidentTime) {
    lastIncidentTime = new Date().toISOString();

    localStorage.setItem(
      "citizenLastIncidentTime",
      lastIncidentTime
    );
  }

  setupAuthForm();
  setupIncidentForm();
  setupApiSettingsForm();

  updateAuthHeader();
  renderCategoryFilters();
  setAuthMode("login");
  loadIncidents();

  if (
    "Notification" in window &&
    Notification.permission === "default" &&
    window.isSecureContext
  ) {
    Notification.requestPermission().catch((error) => {
      console.warn(
        "Notification permission was not granted:",
        error
      );
    });
  }

  setInterval(checkNewIncidents, 15000);
});

document.addEventListener(
  "resume",
  checkNewIncidents,
  false
);