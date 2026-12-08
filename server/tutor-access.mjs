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
  // atomically manages the five sponsored seats across concurrent requests.
  ledger() {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, label TEXT NOT NULL,
      expires INTEGER NOT NULL, learner TEXT UNIQUE, allowance INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS invitation_codes (
      id TEXT PRIMARY KEY REFERENCES invitations(id) ON DELETE CASCADE, iv BLOB NOT NULL, sealed BLOB NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tutor_windows (
      learner TEXT PRIMARY KEY, started INTEGER NOT NULL, attempts INTEGER NOT NULL,
      ticket TEXT, until_ms INTEGER NOT NULL DEFAULT 0)`);
    // Version 1 grants used a deadline and a lifetime allowance. Keep their IDs,
    // digests, encrypted copies, users and historical usage when upgrading in place.
    sql.exec("CREATE TABLE IF NOT EXISTS tutor_policy(version INTEGER PRIMARY KEY)");
    if (!sql.exec("SELECT version FROM tutor_policy WHERE version=1").toArray().length) {
      this.ctx.storage.transactionSync(() => {
        sql.exec("UPDATE invitations SET expires=0, allowance=0");
        sql.exec("INSERT INTO tutor_policy(version) VALUES(1)");
      });
    }
    return sql;
  }

  async issue(label) {
    const code = "VL-" + hex(crypto.getRandomValues(new Uint8Array(16)));
    const id = crypto.randomUUID();
    const hash = await digest(code);
    const secret = this.env.TUTOR_VAULT_V1
      ? await this.sealCode(id, code)
      : null;
    const sql = this.ledger();
    this.ctx.storage.transactionSync(() => {
      sql.exec(
        "INSERT INTO invitations(id,digest,label,expires,allowance) VALUES (?,?,?,?,?)",
        id,
        hash,
        label,
        0,
        0,
      );
      if (secret)
        sql.exec(
          "INSERT INTO invitation_codes(id,iv,sealed) VALUES(?,?,?)",
          id,
          secret.iv,
          secret.sealed,
        );
    });
    return code;
  }

  async sealCode(id, code) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      this.cipher("invitation/" + id, iv),
      await keyEncryptionKey(this.env),
      bytes.encode(code),
    );
    return { iv, sealed };
  }

  async reveal(id) {
    const row = this.ledger()
      .exec(
        `SELECT c.iv,c.sealed FROM invitation_codes c JOIN invitations i USING(id)
      WHERE i.id=? AND i.learner IS NULL`,
        id,
      )
      .toArray()[0];
    if (!row) return null;
    const plain = await crypto.subtle.decrypt(
      this.cipher("invitation/" + id, row.iv),
      await keyEncryptionKey(this.env),
      row.sealed,
    );
    // It may have been revoked or claimed while the encryption key was loading.
    const available =
      this.ledger()
        .exec(
          "SELECT id FROM invitations WHERE id=? AND learner IS NULL",
          id,
        )
        .toArray().length > 0;
    return available ? new TextDecoder().decode(plain) : null;
  }

  // Restore a previously issued invitation from the operator’s original copy.
  // The digest must match a live grant. This method has no public HTTP route.
  async restoreCode(code) {
    const hash = await digest(code);
    const sql = this.ledger();
    const row = sql
      .exec(
        "SELECT id FROM invitations WHERE digest=? AND learner IS NULL",
        hash,
      )
      .toArray()[0];
    if (!row) return false;
    const { iv, sealed } = await this.sealCode(row.id, code);
    return (
      sql
        .exec(
          `INSERT OR REPLACE INTO invitation_codes(id,iv,sealed)
      SELECT id,?,? FROM invitations WHERE id=? AND learner IS NULL RETURNING id`,
          iv,
          sealed,
          row.id,
        )
        .toArray().length > 0
    );
  }

  list() {
    return this.ledger()
      .exec(
        "SELECT i.id,i.label,i.learner IS NOT NULL AS claimed,i.used,c.id IS NOT NULL AND i.learner IS NULL AS recoverable FROM invitations i LEFT JOIN invitation_codes c USING(id) ORDER BY i.rowid DESC",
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
        .exec("SELECT id,learner FROM invitations WHERE digest=?", hash)
        .toArray()[0];
      if (!row || (row.learner && row.learner !== learner)) return false;
      if (row.learner === learner) return true;
      // A second code presented by the same account stays available to share.
      if (sql.exec("SELECT id FROM invitations WHERE learner=?", learner).toArray().length) return true;
      if (sql.exec("SELECT COUNT(*) AS n FROM invitations WHERE learner IS NOT NULL").one().n >= 5)
        return false;
      sql.exec("UPDATE invitations SET learner=? WHERE id=?", learner, row.id);
      sql.exec("DELETE FROM invitation_codes WHERE id=?", row.id);
      return true;
    });
  }

  sponsored(learner) {
    return this.ledger().exec("SELECT id FROM invitations WHERE learner=?", learner).toArray().length > 0;
  }

  reserve(learner) {
    const sql = this.ledger();
    return this.ctx.storage.transactionSync(() => {
      const grant = sql.exec("SELECT id FROM invitations WHERE learner=?", learner).toArray()[0];
      if (!grant) return { status: "inactive" };
      const now = Date.now();
      const prior = sql.exec("SELECT * FROM tutor_windows WHERE learner=?", learner).toArray()[0];
      const sameWindow = prior && now - prior.started < 60000;
      if (prior?.until_ms > now || (sameWindow && prior.attempts >= 6))
        return { status: "busy" };
      const ticket = crypto.randomUUID();
      sql.exec("INSERT OR REPLACE INTO tutor_windows(learner,started,attempts,ticket,until_ms) VALUES(?,?,?,?,?)",
        learner, sameWindow ? prior.started : now, sameWindow ? prior.attempts + 1 : 1, ticket, now + 120000);
      return { status: "ok", id: grant.id, ticket };
    });
  }

  finish(learner, grant, answered) {
    const sql = this.ledger();
    this.ctx.storage.transactionSync(() => {
      const released = sql.exec("UPDATE tutor_windows SET ticket=NULL,until_ms=0 WHERE learner=? AND ticket=? RETURNING learner",
        learner, grant.ticket).toArray().length;
      if (released && answered)
        sql.exec("UPDATE invitations SET used=used+1 WHERE id=? AND learner=?", grant.id, learner);
    });
  }
}
