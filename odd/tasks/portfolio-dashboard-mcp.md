# Feature: portfolio-dashboard-mcp

## Objetivo
Construir un servidor MCP nuevo (grogu-mcp) con una herramienta que arme y renderice
un dashboard HTML de portafolio dentro de Claude ("al lado derecho" / MCP App iframe),
siguiendo el patrón de la tool remota `actualizar_dashboard` de "Construir portafolio".

## Problema
El repo está vacío. Se necesita un MCP que, cuando alguien arma su portafolio, devuelva
una vista visual (no solo texto) que Claude renderice como MCP App.

## Por qué
Una vista visual del portafolio (asignación por categoría, totales, posiciones) comunica
mejor que texto plano y es el patrón que ya usa el conector de Sabbi.

## Alcance autorizado
- Scaffold de servidor MCP en TypeScript (ESM, Node 22).
- 1 tool `mostrar_dashboard` que recibe posiciones y devuelve `structuredContent`.
- Recurso UI `ui://grogu/dashboard` (MCP App) con diseño base del dashboard.
- Función de dominio pura `buildPortfolioView` (unidad testeable, TDD).
- README con instrucciones de run/conexión.
- Diseño base neutro (KPIs + asignación + tabla), extensible: el diseño final se agrega después.

## Fuera de alcance
- Persistencia, auth, deploy a producción.
- El diseño visual "final" (se itera luego sobre la base).

## Contrato técnico verificado (doc oficial MCP Apps)
- Tool: `_meta: { ui: { resourceUri: 'ui://grogu/dashboard' } }`.
- Recurso: mimeType `text/html;profile=mcp-app`, HTML en `contents[0].text`,
  `_meta.ui.csp.resourceDomains` para permitir el script del App desde CDN.
- Helpers: `registerAppTool` / `registerAppResource` de `@modelcontextprotocol/ext-apps/server`.
- Handler devuelve `{ content: [texto], structuredContent: vista }`.
- HTML usa `App` de `@modelcontextprotocol/ext-apps` (CDN unpkg), `app.ontoolresult`, `app.connect()`.
- Transport: Streamable HTTP stateless (`createMcpExpressApp`, POST /mcp).

## Contrato de datos
Input tool:
- `posiciones: Array<{ etiqueta: string; categoria: string; monto: number > 0 }>` (min 1)
- `moneda?: string` (default "USD")
- `titulo?: string`
`buildPortfolioView(input)` → structuredContent:
- `total: number`
- `moneda: string`
- `titulo: string`
- `cantidad: number`
- `porCategoria: Array<{ categoria: string; monto: number; porcentaje: number }>` (desc por monto)
- `posiciones: Array<{ etiqueta; categoria; monto; porcentaje }>` (desc por monto)

## Checklist
- [x] T1 (TDD): tests de `buildPortfolioView` — 9 tests, RED observado antes de impl
- [x] T2: `buildPortfolioView` (dominio puro) → GREEN (9/9)
- [x] T3: HTML del dashboard (`ui://grogu/dashboard`), responsive light/dark, XSS-safe
- [x] T4: servidor MCP (tool `mostrar_dashboard` + recurso + Streamable HTTP)
- [x] T5: package.json, tsconfig, .gitignore, scripts
- [x] T6: README en español
- [x] T7: refactor `buildServer()` a `src/mcp/buildServer.ts` (factory sin side effects)
- [x] T8: test de integración MCP (in-memory client↔server): listTools+_meta, callTool structuredContent, readResource HTML
- [x] T9: preview local inicial (dashboard base, luego reemplazado por el panel SABBI)
- [x] T10: integrar panel SABBI real (src/ui/panel.html) como MCP App — flujo "tool inyecta datos"
- [x] T11: dominio POS (15 campos) + normalización de defaults + validación; tests reescritos
- [x] T12: tool `mostrar_dashboard` con esquema POS; recurso = panel MCP App (CSP cdnjs+unpkg)
- [x] T13: panel.ts (buildMcpAppHtml difiere la app hasta ontoolresult; buildPreviewHtml/Injected)
- [x] T14: fix charset (DOCTYPE+meta utf-8) y robustez datos parciales (clase/liqSum en 0)
- [x] T15: verificación visual en navegador (demo 36 pos + inyectado 3 pos), consola limpia

## TDD
Modo: enabled (config). Runner: vitest. RED antes de implementar `buildPortfolioView`.

## Checks aplicables
- `npm test` (vitest) en verde.
- `npm run build` (tsc) sin errores de tipos.

## Estado
- Creado: 2026-11-26. Implementación base COMPLETA (2026-11-26).
- Verificado por el parent: `npm test` 12/12 verde (9 dominio + 3 integración MCP), `npm run build` sin errores.
- Wiring MCP verificado end-to-end con cliente MCP real sobre transporte in-memory (no solo compila).
- Writer agregó devDep `@types/express@^5` (tipar transport) y usó `zod@^3`.
- NO verificado en cliente real: el iframe solo renderiza en claude.ai (HTTPS público) y Claude Desktop.
- Pendiente: aplicar el diseño visual final sobre `src/ui/dashboard.ts` (STYLES/SCRIPT compartidos).
- Preview local: `npm run preview` → preview/index.html (3 muestras, selector). Reusa el diseño real; sin cliente MCP.
- Commits en rama `feat/portfolio-dashboard-mcp`: `8e8b29f` (scaffold), `0dcf3bd` (test integración), `cbcbd83` (preview base), + integración panel SABBI. Push/PR = decisión del usuario.

## UI final: panel SABBI (panel_portafolio_v5.html)
- El panel es la MCP App definitiva. Diseño vive en `src/ui/panel.html` (editable).
- Contrato de datos = array `POS` (posiciones). La tool inyecta `structuredContent.posiciones`.
- `window.__SABBI_POSICIONES__` sobreescribe el demo. En la MCP App la app se difiere (text/plain) y arranca en `ontoolresult`; fallback a demo a los 4s. En preview corre inline.
- Cirugía mínima en panel.html: (1) DOCTYPE+charset utf-8, (2) fuente de datos inyectable, (3) markers SABBI-APP, (4) clase/liqSum default 0 (datos parciales).
- Chart.js (cdnjs) + ext-apps App (unpkg) → CSP resourceDomains ambos.
- Build copia panel.html a dist/ui/ (`cp` tras tsc).
- Verificado visualmente (Chrome, http local): demo 36 pos (Patrimonio 4,000) e inyectado 3 pos (1,000) renderizan OK, consola limpia.
- Pendiente opcional: afinar detalles de diseño / probar en claude.ai real (HTTPS público).
