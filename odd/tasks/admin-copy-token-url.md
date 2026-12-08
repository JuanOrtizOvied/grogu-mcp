# Feature: admin-copy-token-url

## Objective
Let the admin copy the full MCP connector URL (with token) for EACH allowed access
from the /admin list — not only at creation time.

## Constraint / tradeoff (decided with user)
The raw token is currently hash-only (access_tokens stores only tok_<hash>), so an
existing row's URL cannot be rebuilt. User chose: **store the token ENCRYPTED at rest
(AES-256-GCM)** with a key held in the Worker (secret TOKEN_ENC_KEY), not in the DB.
- A DB dump alone does NOT reveal tokens; only the Worker/admin can decrypt.
- Leak of BOTH the DB and the key exposes all accesses (accepted tradeoff).
- This reverses the earlier "raw token never stored" guarantee — deliberate.

## Design
- src/admin/tokenCrypto.ts: deriveKey(secret)=sha256(secret) (32 bytes); encryptToken
  (iv(12)|tag(16)|ct, base64); decryptToken → plaintext or null on any failure.
- Schema: access_tokens.token_enc text NULL (idempotent ALTER). Legacy rows stay null
  (no copy button for them).
- registerAccessToken stores token_enc (worker encrypts the raw token before calling).
- adminRoutes: AdminDeps.decryptToken; the list renders a "Copiar URL" button per active
  row with a recoverable token (client-side navigator.clipboard). Creation banner also
  gets a copy button. No key configured → no row buttons (graceful).
- worker.ts: wire encrypt (into registerAccessToken) + decryptToken from env.TOKEN_ENC_KEY.
  Env += TOKEN_ENC_KEY.

## Tasks
- [x] T1 — tokenCrypto.ts (AES-256-GCM) + tests; access_tokens.token_enc column; registerAccessToken + AccessTokenRow store/return token_enc + tests. (1 commit)
- [x] T2 — admin list "Copiar URL" per active recoverable row + creation copy button + worker wiring (encrypt/decrypt, TOKEN_ENC_KEY) + tests; DEPLOY.md note. (1 commit)

## Checks
- `npm test`, `tsc -p tsconfig.json`, `tsc -p tsconfig.worker.json`. Column via `npm run migrate:grogu`.

## Delivery
`ask-on-risk`. Branch `feat/admin-copy-token-url`. TDD: enabled (vitest).

## Security notes
- TOKEN_ENC_KEY via `wrangler secret put`; never in repo. Rotating it makes old ciphertexts undecryptable (re-issue those tokens).
- The admin page now renders live tokens (decrypted) for authed admins over HTTPS — inherent to the feature.
