// Reads settings from environment variables (see .env.example).
const need = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return v;
};

export function loadConfig(env = process.env) {
  const baseUrl = (env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return {
    port: Number(env.PORT ?? 3000),
    baseUrl,
    clientId: need("GITHUB_OAUTH_CLIENT_ID"),
    clientSecret: need("GITHUB_OAUTH_CLIENT_SECRET"),
    encKey: need("TOKEN_ENC_KEY"),
    scope: env.GITHUB_OAUTH_SCOPE ?? "repo read:org read:user",
    mcpUrl: new URL(env.GITHUB_MCP_URL ?? "https://api.githubcopilot.com/mcp/"),
    redirectUrl: `${baseUrl}/auth/github/callback`,
    secureCookies: baseUrl.startsWith("https://"),
    dbPath: env.DB_PATH ?? "data.db",
  };
}
