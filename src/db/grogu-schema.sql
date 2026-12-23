-- grogu-mcp application schema: users, portfolios, interactions.
-- Identity comes from Auth0 (OAuth) via oauth_sub; NO passwords are stored here.
-- Idempotent: safe to run repeatedly.

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- for gen_random_uuid()

-- 1) Identity / profile. The password lives at the IdP (Auth0), never here.
CREATE TABLE IF NOT EXISTS users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  oauth_sub    text NOT NULL UNIQUE,            -- Auth0 subject (JWT "sub")
  email        text,
  display_name text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- 2) Portfolio (one named portfolio per user by default).
CREATE TABLE IF NOT EXISTS portfolios (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT 'default',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

-- Whether the person said this is their whole portfolio: true | false (partial) | NULL (not said).
ALTER TABLE portfolios ADD COLUMN IF NOT EXISTS completo boolean;

CREATE TABLE IF NOT EXISTS portfolio_items (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  portfolio_id uuid NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  producto     text NOT NULL,
  ticker_isin  text,
  monto        numeric,
  moneda       text,
  custodio     text,
  metadata     jsonb,                           -- full original position
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- 2b) Portfolio history: append-only, one row per save. portfolio_items holds the
-- current one. Weights only: absolute amounts are never stored here.
CREATE TABLE IF NOT EXISTS portfolio_versions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT 'default',
  items      jsonb NOT NULL,
  version    integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name, version)
);
ALTER TABLE portfolio_versions ADD COLUMN IF NOT EXISTS completo boolean; -- see portfolios.completo

-- 3) Interactions: only what passes through the MCP tools (NOT the full chat).
CREATE TABLE IF NOT EXISTS interactions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  tool       text NOT NULL,
  args       jsonb,                             -- sanitized tool arguments
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE interactions ADD COLUMN IF NOT EXISTS resultado jsonb; -- what the tool returned (canon: fichas)

-- 4) Investment manifesto ("Mi Filosofía de Inversión"): one current manifesto per user.
CREATE TABLE IF NOT EXISTS manifestos (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT 'default',
  titulo     text NOT NULL DEFAULT 'Mi Filosofía de Inversión',
  contenido  text NOT NULL,
  version    integer NOT NULL DEFAULT 1,
  metadata   jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

-- 4b) Manifesto version history: append-only, structured sections. Each save is an
-- immutable snapshot; "current" = MAX(version). History stays linear and
-- nothing is overwritten. (`restored_from` in old metadata: the retired restore tool.)
CREATE TABLE IF NOT EXISTS manifesto_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT 'default',
  titulo     text NOT NULL DEFAULT 'Mi Filosofía de Inversión',
  secciones  jsonb NOT NULL,
  version    integer NOT NULL,
  metadata   jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name, version)
);

-- Best-effort, idempotent seed: carry any pre-existing prose manifesto into the new
-- table as version 1. Sections start empty; the legacy prose is preserved in metadata
-- so nothing is lost (the user can re-run crear_manifiesto to fill the sections).
INSERT INTO manifesto_versions (user_id, name, titulo, secciones, version, metadata)
SELECT m.user_id, m.name, m.titulo,
       jsonb_build_object('filosofia', '', 'digo_vs_tengo', '', 'me_formo', '',
                          'principios', '', 'puntos_ciegos', ''),
       1,
       jsonb_build_object('legacy_contenido', m.contenido)
FROM manifestos m
WHERE NOT EXISTS (
  SELECT 1 FROM manifesto_versions v WHERE v.user_id = m.user_id AND v.name = m.name
);

-- 4c) LEGACY manifesto interview. No longer read or written by the app: migrate-grogu
-- imports it into manifesto_turns. Kept so nothing is lost.
CREATE TABLE IF NOT EXISTS manifesto_interview (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT 'default',
  answers    jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{seccion, pregunta, respuesta}]
  cursor     integer NOT NULL DEFAULT 0,          -- legacy (kept in sync with answers count; unused)
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, name)
);
-- Hybrid interview: Claude authors the question, the server gates one pending at a time.
ALTER TABLE manifesto_interview ADD COLUMN IF NOT EXISTS pending jsonb; -- {seccion, pregunta} | NULL

-- 4d) Open manifesto conversation: every question asked and every answer given.
-- Append-only: a correction is a NEW row pointing to the one it replaces.
CREATE TABLE IF NOT EXISTS manifesto_turns (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL DEFAULT 'default',
  pregunta    text,                                -- NULL = the person volunteered it
  respuesta   text,                                -- amounts replaced by [monto]
  temas       text[] NOT NULL DEFAULT '{}',
  estado      text NOT NULL CHECK (estado IN ('pendiente', 'respondida', 'omitida')),
  reemplaza_a bigint UNIQUE REFERENCES manifesto_turns(id),
  origen      text NOT NULL DEFAULT 'conversacion', -- conversacion | entrevista_previa | log
  origen_ref  text UNIQUE,                         -- makes legacy imports idempotent
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);
-- Only one question may be waiting for an answer.
CREATE UNIQUE INDEX IF NOT EXISTS uq_manifesto_turns_pendiente
  ON manifesto_turns(user_id, name) WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_manifesto_turns_user ON manifesto_turns(user_id, name, created_at);

-- 4e) What is understood about each topic. Append-only; current = highest version.
-- A topic without rows has not been touched yet.
CREATE TABLE IF NOT EXISTS manifesto_topics (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT 'default',
  tema       text NOT NULL,
  estado     text NOT NULL CHECK (estado IN ('parcial', 'cubierto', 'prefiere_no_hablar')),
  resumen    text NOT NULL,
  falta      text,
  version    integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name, tema, version)
);

-- 4f) Answers to the invitation to share the portfolio (optional). Append-only; the
-- latest one applies, so a new chat does not invite again.
CREATE TABLE IF NOT EXISTS manifesto_portfolio_choices (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT 'default',
  eleccion   text NOT NULL CHECK (eleccion IN ('mas_adelante', 'prefiere_no_compartir')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_manifesto_portfolio_choices_user
  ON manifesto_portfolio_choices(user_id, name, id DESC);

-- 4g) Admin resets. The rows a person had under name 'default' are renamed to `name`
-- (never deleted): the MCP tools only read 'default', so they become inactive.
CREATE TABLE IF NOT EXISTS archivos (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tipo       text NOT NULL CHECK (tipo IN ('portafolio', 'filosofia')),
  name       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_archivos_user ON archivos(user_id, id DESC);

-- 4h) Login accounts: username/email + password for admins and investors. Only the
-- password HASH is stored (PBKDF2). An investor account links to its users row; an
-- admin account has user_id NULL. Accounts are deactivated, never deleted.
CREATE TABLE IF NOT EXISTS cuentas (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid REFERENCES users(id) ON DELETE CASCADE,
  username      text NOT NULL,
  email         text,
  password_hash text NOT NULL,
  rol           text NOT NULL CHECK (rol IN ('admin', 'inversionista')),
  activo        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cuentas_username ON cuentas (lower(username));
-- At most one account per investor.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cuentas_user ON cuentas (user_id) WHERE user_id IS NOT NULL;

-- 4i) API / session tokens. Issued by the auth service (and by the admin login as a
-- session). Only the sha256 HASH of the opaque token is stored, so a DB dump cannot
-- replay it. Revocable (revoked_at) and expiring (expires_at).
CREATE TABLE IF NOT EXISTS api_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id    uuid NOT NULL REFERENCES cuentas(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  proposito    text NOT NULL DEFAULT 'api',          -- 'api' | 'sesion' | 'refresh'
  expires_at   timestamptz,
  revoked_at   timestamptz,
  last_used_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_cuenta ON api_tokens(cuenta_id);

-- 5) Access tokens (admin allowlist). A token is minted in the admin UI and tied
-- to a real person. Only the DERIVED subject (tok_<sha256>) is stored — the raw
-- token is NEVER persisted. At /mcp the subject is looked up to accept/reject the
-- connection and to know who is connecting. Identity is confidential (DB only).
CREATE TABLE IF NOT EXISTS access_tokens (
  subject    text PRIMARY KEY,                   -- = tokenToSub(rawToken); raw token NEVER stored
  nombre     text NOT NULL,
  apellidos  text NOT NULL,
  email      text,
  empresa    text,
  notas      text,
  activo     boolean NOT NULL DEFAULT true,
  token_enc  text,                               -- AES-256-GCM of the raw token (recoverable for "copy URL"); NULL = not recoverable
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Recoverable (encrypted) token, added after the initial table shipped.
ALTER TABLE access_tokens ADD COLUMN IF NOT EXISTS token_enc text;
-- Email is optional (bulk rosters may carry only nombre/apellidos).
ALTER TABLE access_tokens ALTER COLUMN email DROP NOT NULL;

-- 6) Login throttling. One row per (IP, usuario) key tracks failed login attempts
-- inside a sliding window; the login path reads it to apply a temporary 429 backoff
-- and deletes the row on a successful login. Pure rate-limiting state, safe to truncate.
CREATE TABLE IF NOT EXISTS intentos_login (
  clave          text PRIMARY KEY,                 -- ip|usuario (usuario en minúsculas)
  intentos       integer NOT NULL DEFAULT 0,
  ventana_inicio timestamptz NOT NULL DEFAULT now(),
  actualizado    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_intentos_login_actualizado ON intentos_login(actualizado);

CREATE INDEX IF NOT EXISTS idx_portfolio_items_portfolio ON portfolio_items(portfolio_id);
CREATE INDEX IF NOT EXISTS idx_interactions_user ON interactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_manifestos_user ON manifestos(user_id);
CREATE INDEX IF NOT EXISTS idx_manifesto_versions_user ON manifesto_versions(user_id, name, version DESC);
