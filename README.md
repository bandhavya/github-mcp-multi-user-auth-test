# github-mcp-multi-user-auth-test

A web server where **many users** each connect their own GitHub account to GitHub's remote MCP
server (`https://api.githubcopilot.com/mcp/`). It is the multi-user version of
`../github-mcp-auth-test`, which is a single-user CLI.

## What changed from the CLI

| CLI (`github-mcp-auth-test`) | This server |
|---|---|
| Callback `http://localhost:8765/callback`, a throwaway listener | Callback is a route: `BASE_URL/auth/github/callback` |
| One `.mcp-oauth.json` = one user | SQLite, one row per user, tokens encrypted (AES-256-GCM) |
| No notion of who is running it | Session cookie maps each browser to a user |
| Secret on each person's machine | Secret only on the server |
| One long-lived client | A new `Client` per request, bound to that user's token |

You still register **one** OAuth App. Every user authorizes that same app and gets their own token.

## Files

| File | Purpose |
|---|---|
| `server.mjs` | Express app: sessions, `/login`, `/auth/github/callback`, `/api/me`, `/disconnect`, demo page |
| `mcp.mjs` | `withGitHubClient`, `startLogin`, `finishLogin`: builds a client per request for one user |
| `db-oauth-provider.mjs` | `DbOAuthProvider(userId)`: the SDK's provider interface, backed by the database |
| `db.mjs` | SQLite tables: `users`, `sessions`, `oauth` |
| `crypto.mjs` | AES-256-GCM encrypt/decrypt for stored tokens |
| `config.mjs` | Environment variables |
| `multi-user.test.mjs` | Tests for user isolation, encryption and login state |

## Setup

Requires Node 22.5+ (uses the built-in `node:sqlite`).

```bash
npm install
cp .env.example .env
```

1. Create an OAuth App: GitHub, Settings, Developer settings, OAuth Apps, New OAuth App.
   Set **Authorization callback URL** to `http://localhost:3000/auth/github/callback`
   (must equal `BASE_URL` + `/auth/github/callback` exactly).
2. Put the Client ID and a new Client secret in `.env`.
3. Generate an encryption key and put it in `.env` as `TOKEN_ENC_KEY`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
4. Start:
   ```bash
   npm start
   ```
   Open http://localhost:3000.

## Try it with two users

1. Browser profile A: open `http://localhost:3000`, click **Connect GitHub**, sign in as account 1, authorize. The page shows "connected as <login 1>".
2. Browser profile B (or a private window, signed in to GitHub as account 2): do the same.
3. Click **Call get_me** in each. Each shows its own login. Different session IDs appear at the top of each page.

If both windows share one browser profile that is signed in to GitHub, GitHub will authorize the same account twice. Use separate profiles or sign out in between.

## Request flow

1. Browser calls any route with its `sid` cookie. The server finds (or creates) the user.
2. `/login`: `startLogin(userId)` builds a client with that user's provider and connects.
   GitHub answers 401, the SDK calls `state()`, `saveCodeVerifier()` and `redirectToAuthorization(url)`.
   The URL is captured and the browser is redirected to GitHub.
3. User approves. GitHub redirects the browser to `/auth/github/callback?code&state`.
4. `finishLogin(userId, params)` checks `state` against the one saved for this user, then
   `finishAuth` exchanges code + client secret + PKCE verifier for tokens. They are encrypted and saved under this user's ID.
5. `/api/me`: `withGitHubClient(userId, fn)` builds a new client, connects with that user's token, runs the call and closes the client.

## How it works in detail

### The building blocks

- **One OAuth App, many users.** The app's Client ID and secret live in the server's environment.
  Each user who clicks **Connect GitHub** authorizes that same app and gets their own access token.
- **Session cookie = user.** The `sid` cookie (32 random bytes, `HttpOnly`, `SameSite=Lax`, `Secure` on https)
  maps a browser to a row in `users`. Every database read and write is keyed by that user ID.
- **Stateless MCP.** GitHub's MCP server uses the stateless protocol (spec 2026-07-28): `server/discover`,
  no `initialize`, no `Mcp-Session-Id`. A "connection" is just an authorized request, so nothing needs to stay open between requests.
- **A new `Client` per request.** `withGitHubClient(userId, fn)` creates a client, connects with that
  user's token, runs `fn`, and closes the client in a `finally` block. No client object outlives its request,
  so one user's token cannot leak into another user's call.
- **`DbOAuthProvider(userId)`.** The MCP SDK asks a provider for tokens, the PKCE verifier and the OAuth `state`.
  This provider answers from the row that belongs to `userId`, and encrypts tokens and verifier before saving.

### Login, step by step

| # | Who | What happens |
|---|---|---|
| 1 | Browser | `GET /` with no cookie. The server inserts a `users` row and a `sessions` row and sets `sid`. |
| 2 | Browser | Clicks **Connect GitHub** (`GET /login`). `startLogin` builds a client bound to this user. |
| 3 | Server | `client.connect()` sends `server/discover` with no token. GitHub answers `401`. |
| 4 | SDK | Calls `state()` (24 random bytes, saved to this user's row) and `saveCodeVerifier()` (PKCE secret, encrypted). |
| 5 | Server | `redirectToAuthorization(url)` captures the GitHub URL. The client is closed and the browser gets a `302` to `github.com`. |
| 6 | User | Signs in to GitHub and clicks **Authorize**. GitHub redirects to `BASE_URL/auth/github/callback?code&state`. |
| 7 | Server | `finishLogin` compares `state` with the one saved for this user. A mismatch returns `400`. The state is cleared, so it works once. |
| 8 | Server | `finishAuth` posts code + client secret + PKCE verifier to GitHub and receives the access token. |
| 9 | Server | The token is encrypted (AES-256-GCM) and saved in this user's `oauth` row. The user is redirected to `/`. |
| 10 | Server | `get_me` runs once to store the GitHub login as a label on the user row. |

### Calling GitHub as a user

`GET /api/me` finds the user from the cookie, then `withGitHubClient` does: check the user has a token
(otherwise `401 not_connected`, no client is created), create a client, load and decrypt that user's token,
connect with `Authorization: Bearer`, call `get_me`, close the client. GitHub runs the tool as the token's owner,
so each user gets their own login back. If GitHub rejects the token, the server clears it so the user can log in again.

### Many users (interactive walkthrough)

This repo exists to show the **many users** case: one server and one OAuth App serving several people at once.
An interactive walkthrough covers it step by step: Alice and Bob each open the site, connect their own GitHub
account, and call `get_me`, with the lifecycle of every request shown (client created, connected, closed).
It is the **Many users (web server)** tab in the
[MCP OAuth Walkthrough](https://claude.ai/artifact/KkzjCb1mBYJ6R2QVYvBXin). The same page also covers the
single-user CLI flow and why one token file breaks down with a second user. The walkthrough is a private
Claude artifact, so you need access to it to open the link.

What the many-user design guarantees:

- Alice's and Bob's tokens are in different rows, found only through their own cookies.
- The `state` value is per user and single use, so a callback cannot be applied to someone else's session.
- Clients are never shared or cached between requests.
- The client secret is only on the server, never on users' machines.

### Data model (SQLite)

| Table | Columns | Purpose |
|---|---|---|
| `users` | `id`, `github_login`, `created_at` | One row per person, created on first visit. `github_login` is just a label. |
| `sessions` | `sid`, `user_id`, `created_at` | Cookie value to user. |
| `oauth` | `user_id`, `tokens`, `verifier`, `state`, `updated_at` | `tokens` and `verifier` are encrypted. `state` is the single-use login check. |

Encrypted values are stored as `base64(iv | authTag | ciphertext)`. A wrong key or tampered data makes decryption throw.

### Routes

| Route | Purpose |
|---|---|
| `GET /` | Demo page |
| `GET /login` | Start GitHub OAuth for this browser's user |
| `GET /auth/github/callback` | Where GitHub sends the browser back |
| `GET /api/session` | Short user ID, GitHub login, connected or not |
| `GET /api/me` | Call `get_me` on GitHub's MCP server as this user |
| `POST /disconnect` | Delete this user's token (POST only, so other sites cannot trigger it) |

### Environment variables

| Variable | Required | Default | Notes |
|---|---|---|---|
| `GITHUB_OAUTH_CLIENT_ID` | yes | | From your OAuth App |
| `GITHUB_OAUTH_CLIENT_SECRET` | yes | | From your OAuth App. Server only |
| `TOKEN_ENC_KEY` | yes | | 64 hex characters (32 bytes) |
| `BASE_URL` | no | `http://localhost:3000` | Callback is `BASE_URL/auth/github/callback` |
| `PORT` | no | `3000` | |
| `GITHUB_OAUTH_SCOPE` | no | `repo read:org read:user` | Fallback scopes |
| `GITHUB_MCP_URL` | no | `https://api.githubcopilot.com/mcp/` | |
| `DB_PATH` | no | `data.db` | SQLite file |

## Troubleshooting

- **"The redirect_uri is not associated with this application"**: the OAuth App's **Authorization callback URL**
  does not exactly equal `BASE_URL` + `/auth/github/callback`. Check `http` vs `https`, `localhost` vs `127.0.0.1`,
  the port, and trailing slashes. Also confirm `GITHUB_OAUTH_CLIENT_ID` belongs to that same app.
- **Connect GitHub just reloads the page**: `/login` redirects to `/` when the user already has a valid token
  or no authorization URL was produced. Check the status line on the page and the server's terminal output.
- **Both browser windows show the same GitHub user**: they share one signed-in GitHub session. Use separate
  browser profiles or sign out of GitHub between logins.
- **`State mismatch`**: the callback came from a different browser session than the one that started the login,
  or the login was already completed. Start again from `/`.

## Tests

```bash
npm test
```

Covers: each user only sees their own tokens, tokens are encrypted in the database, login state is
per user and single use, sessions map to distinct users. The live GitHub login itself needs a real
OAuth App and is tested manually (see above).

## Notes and limits

- **Scopes:** the SDK requests the scopes the MCP server advertises in its metadata and uses
  `GITHUB_OAUTH_SCOPE` only as a fallback. Check the consent screen to see what is requested.
- **Anonymous users:** a user row is created on a browser's first visit. Clearing cookies creates a new user and the old row is orphaned. For a real product, tie users to your own accounts or to the GitHub user ID.
- **Production:** run behind HTTPS (cookies become `Secure` when `BASE_URL` is https), keep `TOKEN_ENC_KEY` in a secret manager, and consider a hosted database. This demo uses a local SQLite file.
- **Never commit** `.env` or `data.db*` (git-ignored).
- **Disconnect** removes the token from this server. It does not revoke the grant at GitHub; revoke it in GitHub, Settings, Applications.
