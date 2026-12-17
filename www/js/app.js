async function api(path, options = {}) {
  const headers = {
    ...(options.headers || {})
  };

  if (
    options.body !== undefined &&
    !Object.keys(headers).some((key) => key.toLowerCase() === "content-type")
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

  if (response.status === 401 && authToken) clearAuthSession();

  if (!response.ok) {
    throw new Error(body.error || "The server could not complete the request.");
  }

  return body;
}