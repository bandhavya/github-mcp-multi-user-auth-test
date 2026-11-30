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
