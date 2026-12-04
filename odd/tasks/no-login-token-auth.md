# Feature: no-login-token-auth

## Objective
Permitir usar el MCP **sin login interactivo ni creación de usuario**, conservando
la persistencia **por cuenta (no por chat)**. La cuenta se identifica con una
**token pre-compartida por cuenta**, embebida en la URL del connector (`/mcp?k=<token>`).

## Problem
Hoy la única fuente de identidad es el `sub` de Auth0: `worker.ts` verifica el JWT
→ `authInfo`; `userContext.authSub` lee `authInfo.clientId`; `user.id` sale de
`upsertUser(oauth_sub)`. Con `AUTH_ENABLED=false`, `authInfo` es `undefined` →
`authSub` null → `recordToolCall` null → **anónimo total, sin persistencia**.
Por eso "sin login" no puede significar "sin identidad": "por cuenta" exige un
identificador estable entre chats. La token pre-compartida lo provee sin login.

## Decisions
- **No se borra OAuth.** Se agrega `AUTH_MODE` = `oauth` (default) | `token` | `none`.
  El modo `token` es el nuevo sin-login. Backward-compat: si `AUTH_MODE` no está,
  se deriva de `AUTH_ENABLED` (oauth si !=='false', none si ==='false').
- **Identidad por token**: se lee de la URL (`?k=<token>`) como fuente primaria y de
  un header `X-Grogu-Token` como respaldo. El sujeto = `tok_<sha256(token)[0:32]>`.
  Se construye `authInfo = { clientId: sujeto }`, así TODO el stack de persistencia
  (upsertUser → user.id → portafolios/manifiestos/entrevista) funciona sin cambios.
- **Open namespace**: cualquier token válido (≥ longitud mínima) es su propia cuenta
  aislada, creada al vuelo. Sin registro, sin UI de alta. Nunca se guarda la token
  cruda (solo se usa para derivar el sujeto).
- En modo `token`, missing/short token → 401 claro (no cae a anónimo silencioso).
- En modo `token` NO hay Auth0, JWKS ni `/.well-known/oauth-protected-resource`.

## Scope
- `src/auth/tokenAuth.ts`: `tokenToSub(token)` + `isValidToken(token)` (longitud mínima). Puro.
- `src/worker.ts`: resolver `AUTH_MODE`; en handleFetch, rama token (leer token
  query+header, 401 si falta/corta, armar authInfo); conservar oauth y none. `Env` + wiring.
- Config: variable `AUTH_MODE` en wrangler (doc), nota de cómo generar/entregar una token.
- Tests por capa (TDD).

## Out of scope
- Borrar OAuth / Auth0 del código.
- Allowlist de tokens / endpoint emisor / UI de revocación (hardening futuro).
- Cambiar el modelo de persistencia o las tools.

## Constraints
- TDD ENABLED (vitest). Checks por tarea: `npm test` + tsc (main + worker).
- Riesgo a validar EN VIVO: que el host de Claude reenvíe el `?k=` en el POST /mcp.
  El header de respaldo cubre el caso de que lo descarte.

## Tasks
- [x] T1 — `tokenAuth.ts`: tokenToSub (hash→sub) + isValidToken (min length 24), con tests puros. (RED 8→GREEN, 206 pass, tsc main+worker OK)
- [x] T2 — handleFetch modo token: leer token (query ?k= + header X-Grogu-Token), 401 si falta/corta, armar authInfo; AUTH_MODE resuelto en worker + Env (back-compat con AUTH_ENABLED). (RED 4→GREEN, 210 pass, tsc main+worker OK)
- [x] T3 — Config/docs: AUTH_MODE en wrangler.jsonc (default "oauth", sin cambiar el modo vivo) + sección "No-login (token) mode" en DEPLOY.md (cómo generar/entregar token, tradeoff de seguridad). (210 pass, tsc main+worker OK; sin test: solo config/docs)

## Acceptance criteria
- Con `AUTH_MODE=token` y `/mcp?k=<token>` válida: las tools identifican una cuenta
  estable (mismo sujeto para la misma token, en cualquier chat) y persisten por cuenta.
- Sin token (o muy corta) en modo token → 401, sin caer a anónimo.
- Modo `oauth` intacto; modo `none` sigue siendo anónimo.
- `npm test` + tsc (main + worker) verdes por tarea.

## Delivery
`ask-on-risk`. Commits por tarea en rama `feat/no-login-token-auth`. Push/merge = decisión del usuario.

## Progress log
- 2026-12-04: doc creado. Usuario eligió token por cuenta en la URL. Rama desde main. Próximo: T1 (RED).
- 2026-12-04: T1 (7d6e24a) tokenAuth.ts. T2 (d84149c) modo token en handleFetch + AUTH_MODE.
  T3 (pending commit) config wrangler + DEPLOY.md. 210 tests + tsc main/worker verdes.
  Modo vivo sigue en "oauth" (no se cambió el deployment). Para activar: AUTH_MODE="token".
  PENDIENTE DE VALIDAR EN VIVO: que Claude reenvíe ?k= en el POST /mcp (header de respaldo cubre).
  Rama sin mergear ni pushear.
