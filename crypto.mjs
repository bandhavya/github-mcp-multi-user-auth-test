// AES-256-GCM encryption for tokens stored in the database.
// Output is base64(iv | authTag | ciphertext). Tampering makes decrypt() throw.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function makeCrypto(hexKey) {
  const key = Buffer.from(hexKey, "hex");
  if (key.length !== 32) throw new Error("TOKEN_ENC_KEY must be 64 hex characters (32 bytes).");

  return {
    encrypt(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
    },
    decrypt(b64) {
      const buf = Buffer.from(b64, "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
      decipher.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
    },
  };
}
