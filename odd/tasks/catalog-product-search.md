# Feature: catalog-product-search

## Objetivo
Dar al MCP una tool que, al construir un portafolio, busque cada producto en la tabla
`public.catalog_product` (Postgres del backend boba-fett) por similitud de texto. Si hay un
match con similitud ≥ 0.95 devuelve ese producto (ya clasificado); si no, indica a Claude que
busque el producto en la web y lo clasifique.

## Problema
Hoy el MCP no consulta el catálogo de productos ya investigados. Reclasificar a mano productos
que ya existen en la BD es re-trabajo y arriesga inconsistencias con la clasificación oficial.

## Por qué
`catalog_product` (526 filas) ya tiene la clasificación curada (asset_class, geographic_focus,
underlying, currency, investment_horizon). Reutilizarla cuando el producto coincide evita
re-trabajo; solo se recurre a la web para lo que no está en el catálogo.

## Decisiones del usuario
- Umbral de similitud: **≥ 0.95** (confirmado). Por debajo → búsqueda web.
- Búsqueda web: la hace **Claude (host)**, no el servidor. El servidor solo consulta la BD y,
  si no hay match ≥0.95, su respuesta instruye a Claude a buscar en la web y clasificar. (2026-11-27)

## Hallazgos de exploración (BD local)
- Postgres 18.1, DB `boba-fett-backend`. Extensiones: **pg_trgm**, unaccent, pgcrypto (NO pgvector).
  → Similitud = trigramas de texto (0..1), no embeddings.
- `public.catalog_product`: id, code(unique), name(not null), ticker_isin, manager,
  asset_class jsonb, geographic_focus jsonb, underlying jsonb, currency, investment_horizon,
  created_at, is_deleted(not null), deleted_at. Índices: solo btree(code),(id) — sin GIN trigram
  (seqscan OK para 526 filas).
- jsonb shape: `asset_class/geographic_focus/underlying = [{"name","slugs":[...],"percentage"}]`.
- `similarity()`: idéntico=1.000; truncar 2 chars → 0.810. 0.95 es casi coincidencia exacta.

## Contrato técnico
- Acceso a BD: dependencia `pg` (Pool lazy desde `process.env.DATABASE_URL`). `dotenv` carga `.env`
  en dev. `.env` gitignoreado (nunca commitear credenciales); `.env.example` con placeholder.
- Búsqueda: SQL parametrizado
  `GREATEST(similarity(unaccent(lower(name)), unaccent(lower($1))),
            CASE WHEN $2<>'' AND lower(ticker_isin)=lower($2) THEN 1 ELSE 0 END) AS score`
  `WHERE is_deleted=false ORDER BY score DESC LIMIT $3`.
- Tool `buscar_producto`: input `{ consulta, ticker_isin?, umbral=0.95, limite=5 }`;
  output structuredContent `{ encontrado, umbral, score?, producto?, candidatos:[{name,score,...}], mensaje }`.
  Cuando `encontrado=false`, `mensaje` instruye a Claude a buscar en la web y clasificar con la taxonomía.
- Diseño testeable: la lógica de búsqueda recibe un ejecutor de query inyectable; unit tests con
  ejecutor falso (sin BD). Test de integración vivo gateado por `DATABASE_URL` (skip si ausente).

## Alcance autorizado
- `src/db/pool.ts` (Pool pg lazy) + carga de dotenv.
- `src/db/catalogSearch.ts` (búsqueda + shaping, ejecutor inyectable) + tests unit.
- Tool `buscar_producto` en buildServer (dependencia de búsqueda inyectable) + test integración.
- `.env.example`, nota en README.
- Test de integración vivo opcional (skip sin DATABASE_URL) + verificación manual contra la BD local.

## Fuera de alcance
- Búsqueda web en el servidor (la hace Claude).
- Índice GIN trigram / optimización (526 filas no lo requieren).
- Mapear asset_class/underlying del catálogo a las 33 subcategorías de la taxonomía (posible T futura).
- Escrituras a la BD; auth; deploy.

## Checklist
- [x] T1: `src/db/pool.ts` (Pool lazy desde DATABASE_URL, QueryExecutor + poolExecutor); deps pg/@types/pg/dotenv;
      `import "dotenv/config"` al tope de server.ts. (`.env.example` BLOQUEADO por regla de deny → va en README, T5.)
- [x] T2 (TDD): `src/db/catalogSearch.ts` — `buscarProducto(exec, opts)` con ejecutor inyectable; SQL con
      GREATEST(similarity unaccent+lower, ticker exacto); shaping (encontrado por umbral, candidatos, jsonb). 8 tests.
- [x] T3: tool `buscar_producto` en buildServer (`ServerDeps.buscarProducto` inyectable, wiring lazy a poolExecutor)
      + tests (listTools, dep falsa success, dep falsa throw → isError). Existentes sin romper.
- [x] T4: test de integración vivo `catalogSearch.live.test.ts` (skip sin DATABASE_URL). Verificado vivo contra la BD
      real: 51/51 tests. SQL pre-validada: exacto=1.000, variante lower/acentos=1.000, sin sentido top 0.133 (<0.95).
- [x] T5: README actualizado — sección "Configuración" documenta `DATABASE_URL` (+ `PORT`, extensiones pg_trgm/unaccent,
      nota de `.env` gitignoreado); lista las 3 tools y corrige la estructura obsoleta (dashboard.ts → panel.html/panel.ts).

## TDD
Modo: enabled. Runner: vitest. Unit tests con ejecutor falso RED→GREEN antes de la lógica.

## Checks aplicables
- `npm test` verde (unit; el test vivo se skipea sin DATABASE_URL).
- `npm run build` sin errores.
- Verificación manual: un producto conocido matchea ≥0.95; un string sin sentido → encontrado=false.

## Estado
- Creado: 2026-11-27. Rama: feat/portfolio-dashboard-mcp.
- COMPLETO (2026-11-27): T1–T5. `npm test` 51/51 con BD viva (50 + 1 live), build limpio.
- Commits: 5c2bfa6 (T1–T4 pool+catalogSearch+tool+live test) + T5 (README). Push/PR = decisión del usuario.
- Credenciales: NO se escriben a disco por el agente; `.env` lo crea el usuario (ver README). Pruebas: DATABASE_URL inline.
- Posible T futura (fuera de alcance): mapear asset_class/underlying del catálogo a las 33 subcategorías de la taxonomía.
