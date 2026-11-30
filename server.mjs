// Multi-user web server. Each browser gets its own session and its own GitHub login.
//   GET  /                         demo page
//   GET  /login                    start GitHub OAuth for this browser's user
//   GET  /auth/github/callback     GitHub sends the browser back here
//   GET  /api/session              who am I, am I connected
//   GET  /api/me                   call get_me on GitHub's MCP server as this user
//   POST /disconnect               forget this user's token
import express from "express";
import { loadConfig } from "./config.mjs";
import { makeCrypto } from "./crypto.mjs";
import { openStore } from "./db.mjs";
import { createMcp, UnauthorizedError } from "./mcp.mjs";

const config = loadConfig();
const store = openStore(config.dbPath);
const mcp = createMcp({ store, crypto: makeCrypto(config.encKey), config });

const app = express();
app.disable("x-powered-by");

// --- Sessions: a random cookie maps the browser to a user row -------------------------------
function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
}
app.use((req, res, next) => {
  let userId = store.userForSession(readCookie(req, "sid"));
  if (!userId) {
    const created = store.createUserWithSession();
    userId = created.userId;
    res.cookie("sid", created.sid, {
      httpOnly: true, sameSite: "lax", secure: config.secureCookies, maxAge: 30 * 24 * 3600 * 1000,
    });
  }
  req.userId = userId;
  next();
});

// --- Pages and API --------------------------------------------------------------------------
app.get("/", (req, res) => res.type("html").send(PAGE));

app.get("/api/session", (req, res) => {
  const user = store.getUser(req.userId);
  res.json({
    userId: req.userId.slice(0, 8), // short label only
    githubLogin: user?.github_login ?? null,
    connected: mcp.providerFor(req.userId).hasTokens(),
  });
});

app.get("/login", async (req, res, next) => {
  try {
    const result = await mcp.startLogin(req.userId);
    res.redirect(result.authUrl ?? "/");
  } catch (err) { next(err); }
});

app.get("/auth/github/callback", async (req, res, next) => {
  try {
    if (req.query.error) return res.status(400).send(`GitHub returned an error: ${String(req.query.error_description ?? req.query.error)}`);
    const params = new URL(req.originalUrl, config.baseUrl).searchParams;
    await mcp.finishLogin(req.userId, params);
    try { store.setGithubLogin(req.userId, (await mcp.whoAmI(req.userId)).login); } catch { /* label is optional */ }
    res.redirect("/");
  } catch (err) { next(err); }
});

app.get("/api/me", async (req, res) => {
  try {
    res.json(await mcp.whoAmI(req.userId));
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      // Token missing or rejected by GitHub: drop it so the user can log in again.
      mcp.providerFor(req.userId).invalidateCredentials("tokens");
      return res.status(401).json({ error: "not_connected", loginUrl: "/login" });
    }
    console.error(err);
    res.status(502).json({ error: "mcp_error" });
  }
});

// POST only: with SameSite=Lax cookies, other sites cannot trigger it.
app.post("/disconnect", (req, res) => {
  store.deleteOAuth(req.userId);
  store.setGithubLogin(req.userId, null);
  res.json({ ok: true });
});

app.use((err, req, res, _next) => {
  console.error(err.message);
  res.status(err.status ?? 500).send("Login failed. Go back to / and try again.");
});

app.listen(config.port, () => {
  console.log(`Listening on ${config.baseUrl}`);
  console.log(`OAuth callback URL to register: ${config.redirectUrl}`);
});

const PAGE = `<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GitHub MCP multi-user test</title>
<style>
  body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 16px}
  button,a.btn{font:inherit;padding:8px 14px;border:1px solid #888;border-radius:8px;background:#fff;cursor:pointer;text-decoration:none;color:#111;display:inline-block}
  pre{background:#f2f2f2;padding:12px;border-radius:8px;overflow:auto}
  .row{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
</style>
<h1>GitHub MCP multi-user test</h1>
<p>Session <code id="uid">...</code>: <span id="status">checking...</span></p>
<div class="row">
  <a class="btn" id="login" href="/login">Connect GitHub</a>
  <button id="me" type="button">Call get_me</button>
  <button id="off" type="button">Disconnect</button>
</div>
<pre id="out">Open this page in a second browser profile or a private window to act as a different user.</pre>
<script>
const $ = (id) => document.getElementById(id);
async function refresh() {
  const s = await (await fetch("/api/session")).json();
  $("uid").textContent = s.userId;
  $("status").textContent = s.connected ? "connected as " + (s.githubLogin ?? "(unknown)") : "not connected";
  $("login").hidden = s.connected; $("me").hidden = !s.connected; $("off").hidden = !s.connected;
}
$("me").onclick = async () => {
  const r = await fetch("/api/me");
  const j = await r.json();
  $("out").textContent = r.ok ? "get_me login: " + j.login : "Error: " + j.error;
  refresh();
};
$("off").onclick = async () => { await fetch("/disconnect", { method: "POST" }); $("out").textContent = "Disconnected."; refresh(); };
refresh();
</script>`;
