// SQLite storage (node:sqlite, built into Node 22).
//   users    one row per person (created on first visit)
//   sessions browser cookie -> user
//   oauth    per-user encrypted tokens, PKCE verifier and login state
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID } from "node:crypto";

export function openStore(path = "data.db") {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      github_login TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth (
      user_id TEXT PRIMARY KEY REFERENCES users(id),
      tokens TEXT,
      verifier TEXT,
      state TEXT,
      updated_at INTEGER NOT NULL
    );
  `);

  const q = {
    insertUser: db.prepare("INSERT INTO users (id, created_at) VALUES (?, ?)"),
    getUser: db.prepare("SELECT id, github_login FROM users WHERE id = ?"),
    setLogin: db.prepare("UPDATE users SET github_login = ? WHERE id = ?"),
    insertSession: db.prepare("INSERT INTO sessions (sid, user_id, created_at) VALUES (?, ?, ?)"),
    getSession: db.prepare("SELECT user_id FROM sessions WHERE sid = ?"),
    getOAuth: db.prepare("SELECT tokens, verifier, state FROM oauth WHERE user_id = ?"),
    upsertOAuth: db.prepare(`
      INSERT INTO oauth (user_id, tokens, verifier, state, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        tokens = excluded.tokens, verifier = excluded.verifier,
        state = excluded.state, updated_at = excluded.updated_at`),
    deleteOAuth: db.prepare("DELETE FROM oauth WHERE user_id = ?"),
  };

  return {
    // Creates a user and a session; returns the cookie value.
    createUserWithSession() {
      const userId = randomUUID();
      const sid = randomBytes(32).toString("hex");
      q.insertUser.run(userId, Date.now());
      q.insertSession.run(sid, userId, Date.now());
      return { userId, sid };
    },
    userForSession(sid) {
      const row = sid && q.getSession.get(sid);
      return row ? row.user_id : undefined;
    },
    getUser: (userId) => q.getUser.get(userId),
    setGithubLogin: (userId, login) => q.setLogin.run(login, userId),

    getOAuth: (userId) => q.getOAuth.get(userId),
    // Merge a partial update into the user's oauth row; pass null to clear a field.
    updateOAuth(userId, patch) {
      const cur = q.getOAuth.get(userId) ?? { tokens: null, verifier: null, state: null };
      const next = { ...cur, ...patch };
      q.upsertOAuth.run(userId, next.tokens, next.verifier, next.state, Date.now());
    },
    deleteOAuth: (userId) => q.deleteOAuth.run(userId),
    close: () => db.close(),
  };
}
