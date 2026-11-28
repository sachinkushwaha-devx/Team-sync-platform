import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { User } from "../src/models/User.js";

process.env.NODE_ENV = "development";

const server = createApp().listen(0, "127.0.0.1");
let baseUrl;

before(async () => {
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

test("health endpoint reports the API is ready", async () => {
  const response = await fetch(`${baseUrl}/api/health`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, status: "ok" });
});

test("employee API requires an authenticated administrator", async () => {
  const response = await fetch(`${baseUrl}/api/employee`);

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Authentication required",
  });
});

test("preflight accepts the local Vite origin with credentials", async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "http://localhost:5173");
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
});

test("preflight rejects an origin that is not allowlisted", async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://untrusted.example",
      "Access-Control-Request-Method": "POST",
    },
  });

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Origin is not allowed by CORS",
  });
});

test("login rejects missing credentials before querying the database", async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Email and password are required",
  });
});

test("registration rejects invalid input before writing to the database", async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: "A", email: "not-an-email", password: "short" }),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Name must be between 3 and 100 characters",
  });
});

test("registration creates an authenticated employee session", async () => {
  const originalCreate = User.create;
  const originalAccessSecret = process.env.JWT_ACCESS_SECRET;
  const originalRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_ACCESS_SECRET = "test-access-secret-that-is-at-least-32-bytes";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret-that-is-at-least-32-bytes";
  User.create = async ({ fullName, email }) => ({
    _id: "507f1f77bcf86cd799439011",
    fullName,
    email,
    role: "employee",
  });

  try {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: "Test Employee",
        email: "employee@example.com",
        password: "password123",
      }),
    });
    const cookies = response.headers.get("set-cookie");

    assert.equal(response.status, 201);
    assert.equal((await response.json()).data.role, "employee");
    assert.match(cookies, /accessToken=/);
    assert.match(cookies, /refreshToken=/);
  } finally {
    User.create = originalCreate;
    if (originalAccessSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = originalAccessSecret;
    if (originalRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = originalRefreshSecret;
  }
});
