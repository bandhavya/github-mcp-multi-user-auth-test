// OAuthClientProvider for the MCP SDK, bound to ONE user.
// The CLI version kept tokens in a single file. Here every call reads and writes the row
// that belongs to `userId`, so one user's login can never be used for another user.
import { randomBytes } from "node:crypto";

export class DbOAuthProvider {
  constructor(userId, { store, crypto, clientId, clientSecret, redirectUrl, scope, onRedirect }) {
    this.userId = userId;
    this.store = store;
    this.crypto = crypto;
    this.clientId = clientId;
    this.clientSecret = clientSecret; // same for every user; lives in env only
    this._redirectUrl = redirectUrl;
    this.scope = scope;
    this.onRedirect = onRedirect; // the web server sets this to capture the GitHub URL
  }

  get redirectUrl() { return this._redirectUrl; }

  get clientMetadata() {
    return {
      client_name: "github-mcp-multi-user-auth-test",
      redirect_uris: [this._redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: this.scope,
      token_endpoint_auth_method: "client_secret_post",
    };
  }

  // The OAuth App credentials: identical for all users.
  clientInformation() {
    return { client_id: this.clientId, client_secret: this.clientSecret };
  }

  // A fresh random value per login attempt, saved for THIS user and checked on the callback.
  state() {
    const state = randomBytes(24).toString("hex");
    this.store.updateOAuth(this.userId, { state });
    return state;
  }
  expectedState() { return this.store.getOAuth(this.userId)?.state; }
  clearState() { this.store.updateOAuth(this.userId, { state: null }); }

  hasTokens() { return Boolean(this.store.getOAuth(this.userId)?.tokens); }

  tokens() {
    const row = this.store.getOAuth(this.userId);
    return row?.tokens ? JSON.parse(this.crypto.decrypt(row.tokens)) : undefined;
  }
  saveTokens(tokens) {
    this.store.updateOAuth(this.userId, { tokens: this.crypto.encrypt(JSON.stringify(tokens)) });
  }

  saveCodeVerifier(verifier) {
    this.store.updateOAuth(this.userId, { verifier: this.crypto.encrypt(verifier) });
  }
  codeVerifier() {
    const row = this.store.getOAuth(this.userId);
    if (!row?.verifier) throw new Error("No login in progress for this user");
    return this.crypto.decrypt(row.verifier);
  }

  // On a server we cannot open a browser. Hand the URL to the route, which redirects the HTTP response.
  redirectToAuthorization(url) {
    this.onRedirect?.(url);
  }

  invalidateCredentials(scope) {
    const patch = {};
    if (scope === "all" || scope === "tokens") patch.tokens = null;
    if (scope === "all" || scope === "verifier") patch.verifier = null;
    if (Object.keys(patch).length) this.store.updateOAuth(this.userId, patch);
  }
}
