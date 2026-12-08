import { DurableObject } from "cloudflare:workers";

const bytes = new TextEncoder();
const hex = (data) =>
  Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
const digest = async (text) =>
  hex(await crypto.subtle.digest("SHA-256", bytes.encode(text)));

async function keyEncryptionKey(env) {
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(env.TUTOR_VAULT_V1), (c) => c.charCodeAt(0)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}

export class TutorAccess extends DurableObject {
  // Credentials live in a separate object per Clerk account. The object identity and
  // provider are authenticated as part of the ciphertext, including its format version.
  cipher(provider, iv) {
    return {
      name: "AES-GCM",
      iv,
      additionalData: bytes.encode(
        "v1/" + this.ctx.id.toString() + "/" + provider,
      ),
    };
  }

  async saveKey(provider, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      this.cipher(provider, iv),
      await keyEncryptionKey(this.env),
      bytes.encode(key),
    );
    await this.ctx.storage.put("credential", { provider, iv, ciphertext });
  }

  async provider() {
    return (await this.ctx.storage.get("credential"))?.provider || null;
  }

  async removeKey() {
    await this.ctx.storage.delete("credential");
  }

  async credential() {
    const record = await this.ctx.storage.get("credential");
    if (!record) return null;
    const plain = await crypto.subtle.decrypt(
      this.cipher(record.provider, record.iv),
      await keyEncryptionKey(this.env),
      record.ciphertext,
    );
    return { provider: record.provider, key: new TextDecoder().decode(plain) };
  }

  // The invitation ledger is a single named object. Each conditional UPDATE
  // atomically claims or consumes an invitation even across concurrent requests.
  ledger() {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, label TEXT NOT NULL,
      expires INTEGER NOT NULL, learner TEXT UNIQUE, allowance INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0)`);
    return sql;
  }

  async issue(label, allowance) {
    const code = "VL-" + hex(crypto.getRandomValues(new Uint8Array(16)));
    const id = crypto.randomUUID();
    this.ledger().exec(
      "INSERT INTO invitations(id,digest,label,expires,allowance) VALUES (?,?,?,?,?)",
      id,
      await digest(code),
      label,
      Date.now() + 7 * 86400000,
      allowance,
    );
    return code;
  }

  list() {
    return this.ledger()
      .exec(
        "SELECT id,label,expires,learner IS NOT NULL AS claimed,used,allowance FROM invitations ORDER BY rowid DESC",
      )
      .toArray();
  }

  revoke(id) {
    this.ledger().exec("DELETE FROM invitations WHERE id=?", id);
  }

  async redeem(code, learner) {
    const hash = await digest(code);
    const sql = this.ledger();
    return this.ctx.storage.transactionSync(() => {
      const row = sql
        .exec("SELECT id,learner,expires FROM invitations WHERE digest=?", hash)
        .toArray()[0];
      if (!row || (row.learner && row.learner !== learner)) return false;
      if (row.learner === learner) return true;
      if (row.expires <= Date.now()) return false;
      // A new invitation replaces this user's old grant, never making its code reusable.
      sql.exec("DELETE FROM invitations WHERE learner=?", learner);
      sql.exec("UPDATE invitations SET learner=? WHERE id=?", learner, row.id);
      return true;
    });
  }

  remaining(learner) {
    return (
      this.ledger()
        .exec(
          "SELECT allowance-used AS remaining FROM invitations WHERE learner=?",
          learner,
        )
        .toArray()[0]?.remaining ?? null
    );
  }

  reserve(learner) {
    return (
      this.ledger()
        .exec(
          "UPDATE invitations SET used=used+1 WHERE learner=? AND used<allowance RETURNING id",
          learner,
        )
        .toArray()[0]?.id ?? null
    );
  }

  refund(id) {
    this.ledger().exec(
      "UPDATE invitations SET used=used-1 WHERE id=? AND used>0",
      id,
    );
  }
}
