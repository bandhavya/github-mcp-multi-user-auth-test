import test from "node:test";
import assert from "node:assert/strict";
import { makeCrypto } from "./crypto.mjs";
import { openStore } from "./db.mjs";
import { DbOAuthProvider } from "./db-oauth-provider.mjs";

const KEY = "ab".repeat(32);
const setup = () => {
  const store = openStore(":memory:");
  const crypto = makeCrypto(KEY);
  const provider = (userId) =>
    new DbOAuthProvider(userId, { store, crypto, clientId: "id", clientSecret: "secret", redirectUrl: "http://x/cb", scope: "read:user" });
  return { store, crypto, provider };
};

test("encryption round-trips and rejects tampering", () => {
  const c = makeCrypto(KEY);
  const enc = c.encrypt("hello");
  assert.notEqual(enc, "hello");
  assert.equal(c.decrypt(enc), "hello");
  assert.notEqual(c.encrypt("hello"), enc, "random IV: same input encrypts differently");
  const bad = Buffer.from(enc, "base64"); bad[bad.length - 1] ^= 1;
  assert.throws(() => c.decrypt(bad.toString("base64")));
});

test("each user only ever sees their own tokens", () => {
  const { store, provider } = setup();
  const alice = store.createUserWithSession().userId;
  const bob = store.createUserWithSession().userId;
  provider(alice).saveTokens({ access_token: "ALICE-TOKEN", token_type: "bearer" });
  assert.equal(provider(bob).tokens(), undefined, "Bob has no token yet");
  provider(bob).saveTokens({ access_token: "BOB-TOKEN", token_type: "bearer" });
  assert.equal(provider(alice).tokens().access_token, "ALICE-TOKEN");
  assert.equal(provider(bob).tokens().access_token, "BOB-TOKEN");
});

test("tokens and verifiers are encrypted in the database", () => {
  const { store, provider } = setup();
  const u = store.createUserWithSession().userId;
  provider(u).saveTokens({ access_token: "PLAINTEXT-SECRET" });
  provider(u).saveCodeVerifier("PLAIN-VERIFIER");
  const row = store.getOAuth(u);
  assert.ok(!row.tokens.includes("PLAINTEXT-SECRET"));
  assert.ok(!row.verifier.includes("PLAIN-VERIFIER"));
  assert.equal(provider(u).codeVerifier(), "PLAIN-VERIFIER");
});

test("login state is per user, random, and single use", () => {
  const { store, provider } = setup();
  const alice = store.createUserWithSession().userId;
  const bob = store.createUserWithSession().userId;
  const sa = provider(alice).state();
  const sb = provider(bob).state();
  assert.notEqual(sa, sb);
  assert.equal(provider(alice).expectedState(), sa);
  assert.equal(provider(bob).expectedState(), sb);
  provider(alice).clearState();
  assert.equal(provider(alice).expectedState(), null);
  assert.equal(provider(bob).expectedState(), sb, "clearing Alice's state leaves Bob's alone");
});

test("saving one field keeps the others (tokens survive a new login state)", () => {
  const { store, provider } = setup();
  const u = store.createUserWithSession().userId;
  provider(u).saveTokens({ access_token: "T" });
  provider(u).state();
  assert.equal(provider(u).tokens().access_token, "T");
});

test("invalidateCredentials only affects that user", () => {
  const { store, provider } = setup();
  const alice = store.createUserWithSession().userId;
  const bob = store.createUserWithSession().userId;
  provider(alice).saveTokens({ access_token: "A" });
  provider(bob).saveTokens({ access_token: "B" });
  provider(alice).invalidateCredentials("tokens");
  assert.equal(provider(alice).hasTokens(), false);
  assert.equal(provider(bob).tokens().access_token, "B");
});

test("sessions map cookies to distinct users", () => {
  const { store } = setup();
  const a = store.createUserWithSession(), b = store.createUserWithSession();
  assert.notEqual(a.userId, b.userId);
  assert.equal(store.userForSession(a.sid), a.userId);
  assert.equal(store.userForSession(b.sid), b.userId);
  assert.equal(store.userForSession("nope"), undefined);
});
