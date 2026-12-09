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

-- 3) Interactions: only what passes through the MCP tools (NOT the full chat).
CREATE TABLE IF NOT EXISTS interactions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  tool       text NOT NULL,
  args       jsonb,                             -- sanitized tool arguments
  created_at timestamptz NOT NULL DEFAULT now()
);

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
-- immutable snapshot; "current" = MAX(version). Restore appends a copy of a past
-- version, so history stays linear and nothing is overwritten.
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

-- 4c) Manifesto interview progress (tool-driven, one question at a time). The
-- cursor + answers live here so the NEXT question can only be handed out after
-- the previous answer is recorded: the server gates the cadence, not the model.
-- One in-progress interview per (user, name); cleared when the manifesto is saved.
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

CREATE INDEX IF NOT EXISTS idx_portfolio_items_portfolio ON portfolio_items(portfolio_id);
CREATE INDEX IF NOT EXISTS idx_interactions_user ON interactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_manifestos_user ON manifestos(user_id);
CREATE INDEX IF NOT EXISTS idx_manifesto_versions_user ON manifesto_versions(user_id, name, version DESC);
