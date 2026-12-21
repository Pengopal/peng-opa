import express from "express";
import request from "supertest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SECURITY_HEADERS, serveWebApp, useSecurityHeaders } from "./web-security.js";

function app() {
  const dist = mkdtempSync(join(tmpdir(), "web-"));
  writeFileSync(join(dist, "index.html"), "<html>app</html>");
  writeFileSync(join(dist, "robots.txt"), "User-agent: *");
  const server = express();
  useSecurityHeaders(server);
  serveWebApp(server, dist, /^\/(api|v1|health)(\/|$)/);
  return server;
}

test("pages get the app, with security headers and without naming Express", async () => {
  const res = await request(app()).get("/policies/abc");
  expect(res.status).toBe(200);
  expect(res.text).toBe("<html>app</html>");
  expect(res.headers["x-powered-by"]).toBeUndefined();
  expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(res.headers["strict-transport-security"]).toContain("max-age=31536000");
});

test("only the landing page is open to search; app pages are noindex", async () => {
  const landing = await request(app()).get("/");
  expect(landing.status).toBe(200);
  expect(landing.headers["x-robots-tag"]).toBeUndefined();
  for (const path of ["/home", "/policies/abc", "/sign-in", "/invite/secret", "/no-such-page"]) {
    const res = await request(app()).get(path);
    expect(res.status, path).toBe(200);
    expect(res.headers["x-robots-tag"], path).toBe("noindex");
  }
});

test("scanners asking for secrets and server files get a 404, not the app", async () => {
  for (const path of ["/.env", "/portal/.env", "/.git/config", "/wp-login.php", "/service-account.json", "/assets/missing.js"]) {
    const res = await request(app()).get(path);
    expect(res.status, path).toBe(404);
    expect(res.text).not.toContain("app");
  }
  expect((await request(app()).get("/robots.txt")).status).toBe(200);
});

test("vercel.json sends the web app with the same security headers", () => {
  const { services } = JSON.parse(readFileSync(join(import.meta.dirname, "../../../../vercel.json"), "utf8"));
  const everywhere = services.web.headers.find((h: { source: string }) => h.source === "/(.*)").headers as { key: string; value: string }[];
  expect(Object.fromEntries(everywhere.map((h) => [h.key, h.value]))).toEqual(SECURITY_HEADERS);
});
