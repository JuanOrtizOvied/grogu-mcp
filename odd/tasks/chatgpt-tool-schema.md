# Feature: chatgpt-tool-schema

## Objective
Hacer que el conector de ChatGPT acepte el server, arreglando el schema de tool que su
Apps SDK rechaza.

## Root cause (error real del backend de ChatGPT)
`POST https://chatgpt.com/backend-api/aip/connectors/mcp` devolvió:
```json
{"detail":{"type":"apps_sdk_error","error_code":"mcp_validation",
 "message":"Invalid MCP tool schema for tool 'mostrar_dashboard'"}}
```
No era auth, Accept, URL ni transporte (todo eso quedó verificado por curl: 200 en toda la
secuencia MCP). El Apps SDK valida el `inputSchema` con un subset de JSON Schema más estricto
que Claude.

Auditoría de las 17 tools (contra tools/list en prod): el único constructo genuinamente fuera
del subset es **`items` en forma de tupla** (array de schemas), que viene de `z.tuple`:
- `mostrar_dashboard` y `descargar_excel` comparten `posicionSchema`, cuyo campo `ret` era
  `z.tuple([z.number(), z.number()])` → genera `"items": [ {...}, {...} ]`.
- `minLength` (de `.min(1)` en strings) NO se tocó: la propia doc MCP de OpenAI lo usa en
  ejemplos, así que está soportado.

## Change
- `posicionSchema.ret`: `z.tuple([z.number(), z.number()])` → `z.array(z.number()).length(2)`.
  Genera `{type:array, items:{type:number}, minItems:2, maxItems:2}` — equivalente y válido.
- `domain/portfolio.ts` `Posicion.ret`: `[number, number] | null` → `number[] | null`
  (el largo 2 ya se valida en runtime en portfolio.ts:88).

## Tasks
- [x] T1 — ret: array de 2 en vez de tupla + aflojar tipo del dominio + test de regresión. (1 commit)

## Verification
- `npm test`: 239 verdes (1 nuevo: assert que ret.items es schema único, no tupla). tsc main+worker OK.
- Prueba real = en vivo: push + deploy, luego conectar ChatGPT con `…/mcp/<token>` + No auth.
- Si ChatGPT rechaza OTRA tool después, iterar (audit ya hecho; minLength es el único candidato restante).

## Delivery
`ask-on-risk`. Rama `fix/chatgpt-tool-schema`.

## Progress log
- 2026-12-06: error real capturado (mcp_validation en mostrar_dashboard); causa = tuple items; fix + test. 239 verdes. Sin pushear.
