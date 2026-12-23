# grogu-mcp

Servidor MCP para armar y visualizar portafolios de inversión dentro de Claude. Expone:

- **`guardar_portafolio`**: guarda las posiciones (con montos o solo con pesos en %) y abre el panel. Los montos nunca se almacenan: se guarda el peso de cada posición, y cada guardado conserva la versión anterior.
- **`mostrar_dashboard`**: abre el panel visual (MCP App) del portafolio guardado, o una vista previa de las posiciones que reciba, sin guardar nada.
- **`contexto_manifiesto`** / **`registrar_conversacion`**: memoria de la conversación abierta para escribir y refinar el manifiesto de inversión. El portafolio es opcional.
- **`descargar_excel`**: genera un `.xlsx` idéntico a la plantilla oficial de Sabbi con la columna *Actual %* llena desde las posiciones. Clasifica cada producto (subyacente, subcategoría o nombre) y avisa cuáles no pudo clasificar.
- **`buscar_producto`**: recupera los productos más parecidos de `catalog_product` usando `word_similarity` (`pg_trgm`) como retriever léxico. Si hay una coincidencia ≥ 0.95 (o ticker/ISIN exacto) la devuelve directo; si no, Claude actúa como juez semántico sobre los candidatos y solo va a la web si ninguno encaja.
- **`consultar_canon`**: búsqueda semántica sobre el canon de inversión (`canon_chunks` en `wan-kenobi-backend`). Embeddea la consulta con OpenAI `text-embedding-3-small` y rankea por distancia coseno (`pgvector`), devolviendo cada ficha con su `estado` epistémico (CONSENSO / TESIS_SABBI / ABIERTA / CONSENSO_CONDICIONADO), `contraargumento` y, cuando hay conflicto de interés, un `aviso`. Las fichas sobre productos propios se publican como CASA_PRODUCTO, sin cifras de retorno (`src/domain/canonCasa.ts`). El texto de cada ficha empieza con su estado en palabras simples, y las ABIERTA se presentan como pregunta (`src/domain/canonEstado.ts`). Las preguntas de asesoría ("¿debo invertir en…?") reciben una nota fija en lugar de fichas, y las fichas con score menor a 0,40 se descartan: si no queda ninguna, responde que el canon no trata el tema (`src/domain/canonConsulta.ts`).
- **`mi_portafolio`**: devuelve el portafolio guardado del usuario autenticado. Requiere autenticación (ver *Autenticación con Auth0*); sin identidad devuelve un aviso.

## Instalar

```bash
npm install
```

## Correr

```bash
npm run dev      # desarrollo, http://localhost:3000/mcp
npm test         # pruebas del dominio
npm run build && npm start
```

## Configuración

El servidor lee estas variables de entorno (en desarrollo se cargan desde un archivo `.env` vía `dotenv`):

| Variable | Requerida | Descripción |
|---|---|---|
| `PORT` | No | Puerto del servidor HTTP (default `3000`). |
| `DATABASE_URL` | Para `buscar_producto` | Cadena de conexión Postgres del backend de catálogo (`catalog_product`). En producción se inyecta la URL del entorno correspondiente. |
| `WAN_KENOBI_DATABASE_URL` | Para `consultar_canon` | Cadena de conexión Postgres del canon (`canon_documents`, `canon_chunks`). Requiere la extensión `pgvector`. |
| `OPENAI_API_KEY` | Para `consultar_canon` | API key de OpenAI para embeddear la consulta con `text-embedding-3-small` (debe coincidir con el modelo que generó los embeddings almacenados). |
| `GROGU_DATABASE_URL` | Para la persistencia de usuarios | Postgres propio de grogu (`users`, `portfolios`, `interactions`). Aparte de catálogo y canon. Aplicá el esquema con `npm run migrate:grogu`. |
| `AUTH_ENABLED` | No | `true` activa la autenticación OAuth (Auth0) sobre `/mcp`. Sin setear (default), el server corre anónimo para desarrollo. |
| `AUTH0_ISSUER` | Si `AUTH_ENABLED=true` | Issuer de Auth0, p. ej. `https://<tenant>.us.auth0.com/`. |
| `AUTH0_AUDIENCE` | Si `AUTH_ENABLED=true` | Identifier de la API de Auth0 (el `audience` del token = este MCP como recurso). |
| `PUBLIC_URL` | No | URL pública base del server (para la metadata OAuth). Default `http://localhost:<PORT>`. |

Creá tu propio `.env` local (está en `.gitignore`, **nunca** lo commitees). Hay un `.env.example` como plantilla:

```bash
# .env
DATABASE_URL=postgresql://usuario:password@localhost:5432/boba-fett-backend
WAN_KENOBI_DATABASE_URL=postgresql://usuario:password@localhost:5432/wan-kenobi-backend
OPENAI_API_KEY=sk-...
GROGU_DATABASE_URL=postgresql://usuario:password@localhost:5432/grogu
# Autenticación (opcional en dev):
AUTH_ENABLED=true
AUTH0_ISSUER=https://<tenant>.us.auth0.com/
AUTH0_AUDIENCE=https://grogu-mcp/api
PUBLIC_URL=https://<tu-tunel-publico>
```

Cada tool degrada de forma independiente: sin `DATABASE_URL` solo falla `buscar_producto`; sin `WAN_KENOBI_DATABASE_URL`/`OPENAI_API_KEY` solo falla `consultar_canon`. La tabla `catalog_product` requiere las extensiones `pg_trgm` y `unaccent`; el canon requiere `pgvector`; el esquema de grogu requiere `pgcrypto`.

## Autenticación con Auth0 (usuarios y persistencia)

Con `AUTH_ENABLED=true`, grogu actúa como **OAuth Resource Server**: valida el JWT de Auth0 (firma vía JWKS + `iss` + `aud`) en cada request a `/mcp` y expone la identidad a los tools. **grogu no guarda contraseñas** — el login vive en Auth0.

Qué se persiste (en `GROGU_DATABASE_URL`, tres partes separadas):
- `users`: perfil ligado al `sub` de Auth0 (sin contraseña).
- `portfolios` / `portfolio_items`: `guardar_portafolio` guarda las posiciones del usuario (pesos, sin montos).
- `archivos`: cada reseteo hecho desde `/admin` (portafolio o filosofía). No borra nada: lo que la persona tenía queda inactivo y se puede consultar en su ficha, en "Información inactiva".
- `interactions`: cada llamada a un tool (nombre + args **saneados**: sin secretos ni montos). Las consultas al canon guardan además un extracto de las fichas devueltas (`resultado`). En `/admin`, el historial de cada persona se filtra por tema: Portafolio, Canon o Manifiesto.

Setup de Auth0:
1. Crear un tenant y una **API** (su *Identifier* es el `AUTH0_AUDIENCE`).
2. Habilitar la conexión social de Google (y/o base de datos usuario+contraseña).
3. Correr detrás de una URL HTTPS pública (túnel) y setear `PUBLIC_URL`; Claude descubre el Authorization Server vía `GET /.well-known/oauth-protected-resource`.
4. Aplicar el esquema: `npm run migrate:grogu`.

Límites honestos:
- Los `interactions` solo capturan **lo que pasa por los tools** (nombre + args), **no** el chat completo ni el razonamiento de Claude.
- Los access tokens de Auth0 normalmente traen `sub` pero **no** `email`; el email es opcional (requiere una *action* custom en Auth0 o `/userinfo`).
- `savePortfolio` reemplaza los items y aún **no** es transaccional (follow-up).

## Conectar

- **claude.ai**: requiere una URL HTTPS pública. Exponga el servidor local con un túnel (por ejemplo `cloudflared tunnel --url http://localhost:3000`) y agregue `https://<su-tunel>/mcp` como conector personalizado.
- **Claude Desktop**: agregue el servidor como conector remoto apuntando a la misma URL, o a `http://localhost:3000/mcp` si su versión lo admite.
- **Claude Code**: solo muestra el texto del resultado; el dashboard (iframe) se renderiza únicamente en claude.ai y Claude Desktop.

## Estructura

- `src/domain/`: lógica pura — `portfolio.ts` (`buildPortfolioView`), `taxonomy.ts` (33 subcategorías del template), `actualAllocation.ts` (agregación a % por fila del Excel). Con sus `*.test.ts`.
- `src/excel/`: `generate.ts` llena la plantilla (`plantilla.xlsx`) preservando fórmulas y estilos.
- `src/db/`: `pool.ts` (pool `pg` desde `DATABASE_URL`) y `catalogSearch.ts` (retriever `word_similarity`); `canonPool.ts` + `canonSearch.ts` (coseno sobre `canon_chunks`); `groguPool.ts` + `grogu-schema.sql` + `migrate-grogu.ts` (persistencia de grogu), y los repos `users.ts`, `portfolios.ts`, `interactions.ts`.
- `src/embeddings/`: `openai.ts` — embeddea texto con `text-embedding-3-small` vía `fetch` (sin dependencias extra).
- `src/auth/`: `auth0Verifier.ts` — `OAuthTokenVerifier` que valida JWT de Auth0 vía JWKS (`jose`).
- `src/mcp/buildServer.ts`: factory del servidor MCP (tools + recurso del panel). `userContext.ts`: identidad desde `authInfo` y persistencia best-effort (`recordToolCall`).
- `src/ui/`: `panel.html` (diseño del Design System SABBI) y `panel.ts` (lo sirve como MCP App o preview local).
- `src/server.ts`: entrypoint HTTP (Streamable HTTP, `POST /mcp`).

## Editar el diseño

Modifique `src/ui/panel.html` (es el diseño real del panel). Los colores son variables CSS en `:root` con variante oscura. Regenere el preview local con `npm run preview`.
