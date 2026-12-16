import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isValidCodeVerifier, randomToken, s256Challenge, verifyPkce, hashToken } from "./crypto";
import { buildRedirect, checkRedirectUri, safeCallbackPath } from "./redirect";
import { normalizeScope, sameResource } from "./authorize";

test("PKCE S256 matches the RFC 7636 appendix B example", () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assert.equal(s256Challenge(verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  assert.equal(verifyPkce(verifier, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"), true);
});

test("PKCE rejects a wrong or malformed verifier", () => {
  const challenge = s256Challenge("a".repeat(43));
  assert.equal(verifyPkce("b".repeat(43), challenge), false);
  assert.equal(verifyPkce("short", challenge), false);
  assert.equal(verifyPkce("a".repeat(43), "not-a-challenge"), false);
  assert.equal(isValidCodeVerifier("a".repeat(129)), false);
});

test("tokens are random and stored as sha256 hex", () => {
  const a = randomToken();
  assert.notEqual(a, randomToken());
  assert.ok(a.length >= 43);
  assert.equal(hashToken("x"), createHash("sha256").update("x").digest("hex"));
});

test("redirect URIs: only allowlisted https hosts, http only for localhost", () => {
  const allowed = ["chatgpt.com"];
  assert.equal(checkRedirectUri("https://chatgpt.com/connector_platform_oauth_redirect", allowed).ok, true);
  assert.equal(checkRedirectUri("https://chatgpt.com/connector/oauth/abc123", allowed).ok, true);
  assert.equal(checkRedirectUri("https://evil.com/cb", allowed).ok, false);
  assert.equal(checkRedirectUri("https://chatgpt.com.evil.com/cb", allowed).ok, false);
  assert.equal(checkRedirectUri("http://chatgpt.com/cb", allowed).ok, false);
  assert.equal(checkRedirectUri("https://chatgpt.com/cb#frag", allowed).ok, false);
  assert.equal(checkRedirectUri("https://user:pw@chatgpt.com/cb", allowed).ok, false);
  assert.equal(checkRedirectUri("javascript:alert(1)", allowed).ok, false);
  assert.equal(checkRedirectUri("http://localhost:6274/cb", allowed).ok, false);
  assert.equal(checkRedirectUri("http://localhost:6274/cb", [...allowed, "localhost"]).ok, true);
  assert.equal(checkRedirectUri("http://127.0.0.1:9000/cb", ["localhost"]).ok, true);
});

test("buildRedirect keeps the registered query and adds parameters", () => {
  const url = new URL(buildRedirect("https://chatgpt.com/cb?x=1", { code: "abc", state: "s t", iss: "https://erp" }));
  assert.equal(url.searchParams.get("x"), "1");
  assert.equal(url.searchParams.get("code"), "abc");
  assert.equal(url.searchParams.get("state"), "s t");
  assert.equal(buildRedirect("https://chatgpt.com/cb", { state: undefined }), "https://chatgpt.com/cb");
});

test("login callback only allows same-site paths", () => {
  assert.equal(safeCallbackPath("/oauth/authorize?client_id=x"), "/oauth/authorize?client_id=x");
  assert.equal(safeCallbackPath("//evil.com"), "/");
  assert.equal(safeCallbackPath("/\\evil.com"), "/");
  assert.equal(safeCallbackPath("https://evil.com"), "/");
  assert.equal(safeCallbackPath(null), "/");
});

test("scope defaults to read-only and rejects unknown scopes", () => {
  assert.equal(normalizeScope(undefined), "erp.read");
  assert.equal(normalizeScope(""), "erp.read");
  assert.equal(normalizeScope("erp.read erp.read"), "erp.read");
  assert.equal(normalizeScope("erp.write"), null);
  assert.equal(normalizeScope("erp.read admin"), null);
});

test("resource comparison ignores a trailing slash only", () => {
  assert.equal(sameResource("https://erp.example.com/api/mcp/", "https://erp.example.com/api/mcp"), true);
  assert.equal(sameResource("https://erp.example.com/api/mcp2", "https://erp.example.com/api/mcp"), false);
});
