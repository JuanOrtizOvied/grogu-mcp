# Feature: accept-header-406

## Objective
Hacer que el conector de ChatGPT pueda conectarse, arreglando el 406 que el transport MCP
devuelve cuando el `Accept` del cliente no trae EXACTAMENTE `application/json` + `text/event-stream`.

## Root cause (verificado con curl a producción)
El transport `WebStandardStreamableHTTPServerTransport` del SDK rechaza todo POST cuyo `Accept`
no liste AMBOS tipos. Tabla medida contra prod (`…/mcp/<token>`):

| Accept | HTTP |
|---|---|
| `application/json, text/event-stream` | 200 |
| `application/json` | 406 |
| `*/*` | 406 |
| `text/event-stream` | 406 |
| (sin Accept) | 406 |

Claude.ai manda ambos → anda. ChatGPT manda un Accept más simple → 406 → "Some app settings were
rejected". Confirmado: los POST de ChatGPT SÍ llegan al Worker (Cloudflare logs: POST /mcp/REDACTED),
y el server responde todo 200 cuando el Accept es el correcto (initialize/tools/resources/prompts
probados por curl). La doc oficial de OpenAI confirma que stateless+JSON es el patrón esperado,
así que NO era el stateless ni la falta de Mcp-Session-Id.

## Change
- `handleFetch`: antes de pasar el request al transport, reescribir el header `Accept` a
  `application/json, text/event-stream`. Robusto para cualquier cliente (ChatGPT, Gemini);
  no-op para Claude (ya manda ambos).

## Tasks
- [x] T1 — Normalizar Accept + tests RED→GREEN (Accept simple → 200; sin Accept → 200). (1 commit)

## Verification
- `npm test`: 238 verdes (2 nuevos). tsc main+worker OK.
- Prueba real = en vivo: requiere push + deploy, luego conectar en ChatGPT con
  `…/mcp/<token>` + "No authentication".

## Delivery
`ask-on-risk`. Rama `fix/accept-header-406`. Push/merge = decisión del usuario.

## Progress log
- 2026-12-06: diagnóstico por curl (406 por Accept estricto del SDK) + normalización. 238 tests verdes. Sin pushear.
