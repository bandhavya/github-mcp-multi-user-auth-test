// Builds an MCP client per request, bound to one user's token.
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from "@modelcontextprotocol/client";
import { DbOAuthProvider } from "./db-oauth-provider.mjs";

export { UnauthorizedError };

export function createMcp({ store, crypto, config }) {
  const providerFor = (userId, onRedirect) =>
    new DbOAuthProvider(userId, {
      store, crypto, onRedirect,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      redirectUrl: config.redirectUrl,
      scope: config.scope,
    });

  const newClient = () =>
    new Client({ name: "github-mcp-multi-user-auth-test", version: "0.1.0" }, { versionNegotiation: { mode: "auto" } });
  const newTransport = (provider) => new StreamableHTTPClientTransport(config.mcpUrl, { authProvider: provider });

  // Runs fn(client) as this user. The client lives only for this call.
  async function withGitHubClient(userId, fn) {
    const provider = providerFor(userId);
    if (!provider.hasTokens()) throw new UnauthorizedError("User has not connected GitHub yet");
    const client = newClient();
    await client.connect(newTransport(provider));
    try {
      return await fn(client);
    } finally {
      await client.close();
    }
  }

  // Step 1 of login: returns { authUrl } to send the browser to, or { connected: true } if already logged in.
  async function startLogin(userId) {
    let authUrl;
    const provider = providerFor(userId, (url) => { authUrl = url; });
    const client = newClient();
    try {
      await client.connect(newTransport(provider));
      return { connected: true };
    } catch (err) {
      if (err instanceof UnauthorizedError && authUrl) return { authUrl: authUrl.toString() };
      throw err;
    } finally {
      await client.close().catch(() => {});
    }
  }

  // Step 2 of login: GitHub sent the browser back with ?code&state. Checks state, then exchanges the code.
  async function finishLogin(userId, params) {
    const provider = providerFor(userId);
    const expected = provider.expectedState();
    const got = params.get("state");
    if (!expected || got !== expected) {
      throw Object.assign(new Error("State mismatch: login was not started by this browser session"), { status: 400 });
    }
    provider.clearState(); // single use
    await newTransport(provider).finishAuth(params);
  }

  async function whoAmI(userId) {
    const me = await withGitHubClient(userId, (c) => c.callTool({ name: "get_me", arguments: {} }));
    return JSON.parse(me.content[0].text);
  }

  return { withGitHubClient, startLogin, finishLogin, whoAmI, providerFor };
}
