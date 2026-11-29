# grogu-mcp

Servidor MCP para armar y visualizar portafolios de inversión dentro de Claude. Expone:

- **`mostrar_dashboard`**: recibe las posiciones y las muestra como un panel visual (MCP App) — vistas global, temas, activos, custodios y comisiones.
- **`descargar_excel`**: genera un `.xlsx` idéntico a la plantilla oficial de Sabbi con la columna *Actual %* llena desde las posiciones.
- **`buscar_producto`**: recupera los productos más parecidos de `catalog_product` usando `word_similarity` (`pg_trgm`) como retriever léxico. Si hay una coincidencia ≥ 0.95 (o ticker/ISIN exacto) la devuelve directo; si no, Claude actúa como juez semántico sobre los candidatos y solo va a la web si ninguno encaja.
- **`consultar_canon`**: búsqueda semántica sobre el canon de inversión (`canon_chunks` en `wan-kenobi-backend`). Embeddea la consulta con OpenAI `text-embedding-3-small` y rankea por distancia coseno (`pgvector`), devolviendo cada ficha con su `estado` epistémico (CONSENSO / TESIS_SABBI / ABIERTA), `conflicto_flag` y `contraargumento`.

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

Creá tu propio `.env` local (está en `.gitignore`, **nunca** lo commitees). Hay un `.env.example` como plantilla:

```bash
# .env
DATABASE_URL=postgresql://usuario:password@localhost:5432/boba-fett-backend
WAN_KENOBI_DATABASE_URL=postgresql://usuario:password@localhost:5432/wan-kenobi-backend
OPENAI_API_KEY=sk-...
```

Cada tool degrada de forma independiente: sin `DATABASE_URL` solo falla `buscar_producto`; sin `WAN_KENOBI_DATABASE_URL`/`OPENAI_API_KEY` solo falla `consultar_canon`. La tabla `catalog_product` requiere las extensiones `pg_trgm` y `unaccent`; el canon requiere `pgvector`.

## Conectar

- **claude.ai**: requiere una URL HTTPS pública. Exponga el servidor local con un túnel (por ejemplo `cloudflared tunnel --url http://localhost:3000`) y agregue `https://<su-tunel>/mcp` como conector personalizado.
- **Claude Desktop**: agregue el servidor como conector remoto apuntando a la misma URL, o a `http://localhost:3000/mcp` si su versión lo admite.
- **Claude Code**: solo muestra el texto del resultado; el dashboard (iframe) se renderiza únicamente en claude.ai y Claude Desktop.

## Estructura

- `src/domain/`: lógica pura — `portfolio.ts` (`buildPortfolioView`), `taxonomy.ts` (33 subcategorías del template), `actualAllocation.ts` (agregación a % por fila del Excel). Con sus `*.test.ts`.
- `src/excel/`: `generate.ts` llena la plantilla (`plantilla.xlsx`) preservando fórmulas y estilos.
- `src/db/`: `pool.ts` (pool `pg` desde `DATABASE_URL`) y `catalogSearch.ts` (retriever `word_similarity`); `canonPool.ts` (pool del canon desde `WAN_KENOBI_DATABASE_URL`) y `canonSearch.ts` (búsqueda coseno sobre `canon_chunks`).
- `src/embeddings/`: `openai.ts` — embeddea texto con `text-embedding-3-small` vía `fetch` (sin dependencias extra).
- `src/mcp/buildServer.ts`: factory del servidor MCP (tools + recurso del panel).
- `src/ui/`: `panel.html` (diseño del Design System SABBI) y `panel.ts` (lo sirve como MCP App o preview local).
- `src/server.ts`: entrypoint HTTP (Streamable HTTP, `POST /mcp`).

## Editar el diseño

Modifique `src/ui/panel.html` (es el diseño real del panel). Los colores son variables CSS en `:root` con variante oscura. Regenere el preview local con `npm run preview`.
