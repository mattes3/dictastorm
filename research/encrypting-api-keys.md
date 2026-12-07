# Encrypting API Keys at rest with a host secret

Research for [#24](https://github.com/mattes3/dictastorm/issues/24). It weighs [ADR 0005](../docs/adr/0005-a-rooms-api-key-is-kept-in-plain-text-in-a-file-of-its-own.md) against encrypting each Room's API Key with a secret only the host has.

Today each Room's API Key sits in plain text in `DATA_DIR/rooms/<room>/api-key`, mode `0600`. Dictastorm is one Bun process, sized for tens of Rooms. Anyone with a Room's link may spend, replace or remove its API Key ([ADR 0004](../docs/adr/0004-each-room-brings-its-own-api-key-kept-on-the-server.md)). The full key never goes back to a browser.

Researched on 2026-12-07 against Bun 1.4.4.

## 1. What encryption at rest stops, and what it doesn't

The host secret must reach the same process that reads the API Keys, or Dictastorm could not call Claude. So encryption only helps when an attacker gets the files without the process and without its secret.

**It stops:**

- A copy of `DATA_DIR` read on its own: a backup or snapshot of the `data` volume, a disk image, a stray `rsync` or `tar`, a volume mounted into another container.
- A path-traversal or file-read bug that can read `DATA_DIR` but not the secret's file or the process's environment. This only holds if the secret does not live in `DATA_DIR` too.
- Someone who reads `api-key` by mistake while debugging, for example when attaching a Room's folder to a bug report.

**It does not stop:**

- Anyone with the Room's link. They can already spend the API Key through Dictastorm. This is by far the widest exposure, and it is by design (ADR 0004).
- Code execution as the server's user, or root on the host. Such an attacker reads the secret from the environment, from `/proc/<pid>/environ`, or from the secret's file, and decrypts every API Key. They could also just read the keys from memory.
- A backup that holds `DATA_DIR` and the secret together. In the shipped `docker-compose.yml` the secret would sit in `.env` next to the project, and `DATA_DIR` in the `data` volume. Whether the two travel together depends on the host's backups, not on Dictastorm.
- Leaks from the running process: a log line or error message that prints the decrypted API Key.

OWASP says the same in general terms. The right place to encrypt "will depend on the threat model", and disk-level encryption "will provide no protection if an attacker is able to compromise the server remotely" ([OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html), "Where to Perform Encryption"). It also asks that keys be "stored in a separate location from encrypted data" (same page, "Separation of Keys and Data"). That separation is the whole benefit here. Without it, encryption is decoration.

A leaked API Key has a cheap remedy. Its owner revokes it in the Claude Console and pastes a new one into the Room.

## 2. What Bun offers

| API | What it is | Fit for this job |
|---|---|---|
| Web Crypto (`crypto.subtle`, `crypto.getRandomValues`) | Bun lists `crypto`, `SubtleCrypto` and `CryptoKey` among its Web APIs ([Bun: Web APIs](https://bun.com/docs/runtime/web-apis)). | Yes. AES-GCM and HKDF both work in Bun 1.4.4 (checked with the script below). |
| `Bun.password` | Hashing and verifying passwords with argon2 or bcrypt ([Bun: Hashing](https://bun.com/docs/runtime/hashing)). One-way. | No. Dictastorm must get the API Key back to call Claude. A hash cannot give it back. |
| `Bun.secrets` | Stores credentials in the OS keychain: Keychain on macOS, libsecret (GNOME Keyring, KWallet) on Linux, Credential Manager on Windows ([Bun: Secrets](https://bun.com/docs/runtime/secrets)). | No. The docs call it "new and experimental" and "mostly useful for local development tools". They list production servers as a poor fit. A container has no Secret Service daemon. |

Node's `node:crypto` also works in Bun. Web Crypto is enough and keeps the code portable.

### A sound scheme

1. **The host secret.** 32 random bytes, for example `openssl rand -base64 32`. It is a key, not a password, so no slow password hash is needed.
2. **Key derivation.** Derive the AES key with HKDF-SHA-256 from the host secret, with a fixed `info` string such as `dictastorm api-key v1`. This keeps the AES key separate from any other future use of the same secret. Mark the derived `CryptoKey` as not extractable.
3. **Cipher.** AES-256-GCM. OWASP names GCM and CCM as the "first preference" among authenticated modes (Cryptographic Storage Cheat Sheet, "Cipher Modes"). GCM detects a changed or swapped file. CBC and CTR, which LibreChat uses (below), do not.
4. **Nonce per write.** A fresh 12-byte (96-bit) random IV from `crypto.getRandomValues` for every write, stored next to the ciphertext. MDN: the IV "must be unique for every encryption operation carried out with a given key", 96 bits is recommended, and it "does not have to be secret" ([MDN: AesGcmParams](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams)). NIST SP 800-38D (§8.3) caps random-IV GCM at 2^32 encryptions per key. Tens of Rooms that change their API Key now and then will never get near that. (The NIST PDF could not be turned into text here, so this limit is quoted from the standard as commonly cited, not re-read.)
5. **Associated data.** Pass the Room's ID as `additionalData`. Decryption then fails if someone copies one Room's `api-key` file into another Room. MDN: if the data given to `decrypt()` does not match, "the decryption will throw an exception".
6. **Storage format.** Keep ADR 0005's file of its own. Write one line into `DATA_DIR/rooms/<room>/api-key`, still mode `0600`:

   ```
   v1:<iv, base64url>:<ciphertext with GCM tag, base64url>
   ```

   The `v1` prefix names the scheme and the key version. A later rotation writes `v2`. A line without a prefix is a plain-text API Key from before the change, read once and rewritten encrypted.
7. **Hint.** The Console-style hint must still come from the decrypted API Key, or be stored beside it at write time. It must never need the full key in the browser.

Checked in Bun 1.4.4:

```ts
const te = new TextEncoder();
const secret = crypto.getRandomValues(new Uint8Array(32));
const ikm = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
const key = await crypto.subtle.deriveKey(
  { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: te.encode("dictastorm api-key v1") },
  ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const iv = crypto.getRandomValues(new Uint8Array(12));
const ct = await crypto.subtle.encrypt(
  { name: "AES-GCM", iv, additionalData: te.encode("room:abc") }, key, te.encode("sk-ant-…"));
// Decrypting with additionalData "room:other" throws OperationError.
```

It printed `v1:6DjnbpD6QMyCYlw2:rxBal21eDlpkL9yAuHlip7v5RHQCa49AeuN1DzZm374`, decrypted back, and threw `OperationError` for the wrong Room.

## 3. Supplying, rotating and backing up the secret

**Supplying.** Three ways, from weakest to strongest:

- An environment variable, such as `DICTASTORM_SECRET` in `.env`. Simple, and it matches today's `env_file: .env`. OWASP advises against it: environment variables risk "exposure through process listing, child-process inheritance" and "may be included in logs or system dumps" ([OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html), §2.7 and §5.1). Docker warns the same ([Docker: Secrets in Compose](https://docs.docker.com/compose/how-tos/use-secrets/)).
- A file. Docker Compose secrets mount a host file at `/run/secrets/<name>`, granted per service (same Docker page). Under systemd, `LoadCredential=` puts it in `$CREDENTIALS_DIRECTORY`. It is not inherited by child processes and is readable only by the service's user ([systemd: Credentials](https://systemd.io/CREDENTIALS/)). Gitea offers the same choice: `SECRET_KEY`, or `SECRET_KEY_URI = file:/etc/gitea/secret_key` ([Gitea config cheat sheet](https://docs.gitea.com/administration/config-cheat-sheet), `[security]`).
- Generated on first start and saved by Dictastorm itself, as n8n and LibreChat do. This is the easiest for the host. But if Dictastorm saves it inside `DATA_DIR`, it travels with every backup and the encryption protects nothing.

**Rotating.** With tens of Rooms, rotation is a small offline job: start with both the old and the new secret, decrypt each `api-key` with the old one, write it again with the new one and a new `v` prefix, then drop the old secret. Grafana and n8n do this with envelope encryption: a key-encryption key (the host secret) wraps data-encryption keys, and only those are re-wrapped ([Grafana: Configure database encryption](https://grafana.com/docs/grafana/latest/setup-grafana/configure-security/configure-database-encryption/); OWASP, "Encrypting Stored Keys"). Envelope encryption pays off for thousands of secrets or a KMS. For tens of small files it is more machinery than gain. Rotation buys little anyway: someone who had the old secret most likely had the API Keys too. The real remedy is for each Room to revoke its API Key in the Claude Console.

**Backing up.** The secret must be backed up, but apart from `DATA_DIR`. OWASP asks for backups of secrets that are encrypted, access-restricted and tested by restoring them (Secrets Management Cheat Sheet, §2.9). A password manager or an offline copy is enough for one host.

**If the secret is lost.** Every Room's API Key becomes unreadable at once. Every comparable tool says so plainly. n8n: "If you lose the key, n8n can't decrypt your stored credentials and you must re-create them" ([n8n: Set a custom encryption key](https://docs.n8n.io/hosting/configuration/configuration-examples/encryption-key/)). Gitea: if you lose `SECRET_KEY`, the data encrypted by it "can't be decrypted anymore". For Dictastorm the damage is limited. The Models are not encrypted and stay intact. Each Room would show "no API Key", and a Modeler would paste one again. But the host would have to tell every Room, and Dictastorm would need a clear message for a key it can no longer decrypt, not a crash.

## 4. What comparable self-hosted tools do

| Tool | What it stores | How | Secret comes from | If the secret is lost |
|---|---|---|---|---|
| **n8n** | Credentials for third-party services, in its database | Instance key wraps data keys; AES-256-CBC (legacy) or AES-256-GCM, with a key-id prefix on each value ([`packages/core/src/encryption/cipher.ts`](https://github.com/n8n-io/n8n/blob/master/packages/core/src/encryption/cipher.ts)) | Generated on first start into `~/.n8n`, or `N8N_ENCRYPTION_KEY` | Credentials must be re-created. n8n refuses to start with a different key. |
| **LibreChat** | User-provided API keys (`user_provided`) | AES-256-CTR with a random IV, `v3:<iv>:<ct>`. Older values use AES-CBC with a fixed IV ([`packages/data-schemas/src/crypto/index.ts`](https://github.com/danny-avila/LibreChat/blob/main/packages/data-schemas/src/crypto/index.ts), used by [`methods/key.ts`](https://github.com/danny-avila/LibreChat/blob/main/packages/data-schemas/src/methods/key.ts)). Not authenticated. | `CREDS_KEY` and `CREDS_IV` in `.env`. Generated into `.env.temp` if blank ([LibreChat .env docs](https://www.librechat.ai/docs/configuration/dotenv)) | Changing the key does not re-encrypt. Stored keys become unreadable. |
| **Grafana** | Data source and alerting secrets | Envelope encryption since v9: DEKs encrypt secrets, `secret_key` or a KMS (Enterprise) encrypts DEKs. AES-CFB by default, AES-GCM optional in Enterprise. CLI commands rotate and re-encrypt. | `secret_key` in `grafana.ini` | Not stated on that page. |
| **Gitea** | 2FA secrets, OAuth2 sources, Actions secrets | Encrypted with `SECRET_KEY` | `SECRET_KEY` or a file via `SECRET_KEY_URI`. Random per install by default | "can't be decrypted anymore" |
| **Open WebUI** | Admin-entered OpenAI-compatible API keys (`openai.api_keys`) | Plain JSON in the `config` table of its database ([`backend/open_webui/models/config.py`](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/models/config.py), [`config.py`](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py)) | No secret | Nothing to lose |

So most of these tools encrypt, and all of them make the host keep one more secret. They differ from Dictastorm in two ways. They hold many kinds of secrets for many users, behind logins. And their secret is often generated next to the data, so a whole-host backup carries both. Open WebUI, the closest in purpose (an LLM front end with a few API keys entered by an admin), keeps them in plain text.

## Recommendation

**Confirm ADR 0005.** Encryption at rest would stop only one threat: someone who gets `DATA_DIR` without the secret, for example from a volume backup. It does nothing against the widest exposure, which is the Room's link itself, and nothing against an attacker on the host. In exchange, every host must create, supply, back up and never lose a new secret, and Dictastorm must handle a lost or wrong secret. For tens of Rooms, whose leaked API Key is fixed by revoking it in the Claude Console, that trade does not pay. Two cheap steps cover most of the same ground: create `DATA_DIR/rooms` with mode `0700` next to the `0600` files, and tell hosts in the README that `DATA_DIR` holds API Keys and its backups need the same care. If the human decides the backup threat matters after all, the replacement is the scheme in section 2: a 32-byte host secret supplied as a file (Docker secret or systemd credential, `DICTASTORM_SECRET_FILE`, falling back to `DICTASTORM_SECRET`), kept outside `DATA_DIR`; HKDF-SHA-256 to an AES-256-GCM key; a fresh 96-bit random IV per write; the Room's ID as associated data; and one `v1:<iv>:<ciphertext>` line in the same `api-key` file, with plain-text files read once and rewritten. This is a recommendation only. The decision belongs to the human.
