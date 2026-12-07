# Feature: token-in-path

## Objective
Permitir el token de cuenta también como segmento de PATH (`/mcp/<token>`), además de `?k=` y el
header `X-Grogu-Token`, para que el conector de ChatGPT funcione.

## Evidence (por qué)
- El servidor en modo token responde HTTP 200 al `initialize` con `?k=<token>` (curl directo a prod, verificado).
- ChatGPT rechaza la URL del conector cuando lleva query string: con `?k=` muestra "Some app settings
  were rejected. Check the server URL…". Sin query string, llega al server y da 401 por falta de token.
- Conclusión: el server está sano; ChatGPT descarta el query param. Un segmento de PATH sí sobrevive.

## Change (aditivo)
- `handleFetch`: aceptar `/mcp` y `/mcp/<token>`. Resolver token en orden path → ?k= → header.
- Claude.ai sigue funcionando con `?k=` o con el path. Cero ruptura.

## Tasks
- [x] T1 — Token en el path + tests (RED→GREEN) + DEPLOY.md. (1 commit)

## Verification
- `npm test`: 236 verdes (2 tests nuevos: path válido → 200, path corto → 401). tsc main+worker OK.
- Prueba real = en vivo en ChatGPT con `…/mcp/<token>` (requiere push + deploy).

## Delivery
`ask-on-risk`. Rama `feat/token-in-path`. Push/merge = decisión del usuario.

## Progress log
- 2026-12-06: server probado por curl (200 con ?k=); ChatGPT rechaza query string; token en path agregado. 236 tests verdes. Sin pushear.
