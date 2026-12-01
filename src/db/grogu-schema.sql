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

CREATE INDEX IF NOT EXISTS idx_portfolio_items_portfolio ON portfolio_items(portfolio_id);
CREATE INDEX IF NOT EXISTS idx_interactions_user ON interactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_manifestos_user ON manifestos(user_id);
