# Feature: chatgpt-apps-compat

## Objective
Hacer que los paneles MCP App existentes (dashboard, manifiesto, canon) se rendericen también
en ChatGPT, agregando los alias de compatibilidad del Apps SDK — SIN reescribir la UI.

## Key finding (verificado en la doc oficial de OpenAI, 2026)
El Apps SDK de ChatGPT migró al estándar abierto **MCP Apps**, que es el que Grogu YA usa:
- MIME del recurso: `text/html;profile=mcp-app` = `RESOURCE_MIME_TYPE` de `@modelcontextprotocol/ext-apps/server` (ya en uso).
- Enlace tool→UI: `_meta.ui.resourceUri` (clave estándar, ya en uso).
- Runtime: `import { App } from "@modelcontextprotocol/ext-apps"`, `app.ontoolresult`, `app.callServerTool` (ya en uso).
El `window.openai` + `text/html+skybridge` son LEGACY. No hace falta un segundo runtime.

Las guías de migración recomiendan mantener AMBOS campos durante la transición, porque el cliente
desplegado de ChatGPT todavía puede descubrir el widget por el alias `openai/outputTemplate`.

## Change (alias de compatibilidad, cero riesgo para Claude)
- Tools `mostrar_dashboard` / `mostrar_manifiesto` / `mostrar_canon`: agregar en `_meta` la clave
  `"openai/outputTemplate"` = la misma `ui://` de `ui.resourceUri`.
- Recursos de los 3 paneles: agregar el alias legacy `"openai/widgetCSP"` (snake_case:
  `connect_domains` / `resource_domains`) junto al `ui.csp` existente, con los mismos dominios.
- Claude ignora esas claves; ChatGPT usa la que lea.

## Out of scope
- Runtime `window.openai` (legacy, innecesario).
- Cambiar el HTML/diseño de los paneles.

## Tasks
- [x] T1 — Alias `openai/outputTemplate` en las 3 tools `mostrar_*` + `openai/widgetCSP` legacy en los 3 recursos + test. (1 commit)

## Verification
- `npm test` + tsc (main + worker): 233 tests verdes.
- **Prueba real = en vivo**: no se puede verificar el render de ChatGPT sin desplegar y conectar.
  El test asegura que los alias están presentes y correctos; el render se confirma probando en ChatGPT.

## Delivery
`ask-on-risk`. Rama `feat/chatgpt-apps-compat`. Push/merge = decisión del usuario.

## Progress log
- 2026-12-06: hallazgo (ChatGPT ya usa MCP Apps) + alias agregados. 233 tests + tsc verdes. Sin pushear.
