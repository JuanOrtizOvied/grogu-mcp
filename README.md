# grogu-mcp

Servidor MCP para armar y visualizar portafolios de inversión dentro de Claude. Expone:

- **`mostrar_dashboard`**: recibe las posiciones y las muestra como un panel visual (MCP App) — vistas global, temas, activos, custodios y comisiones.
- **`descargar_excel`**: genera un `.xlsx` idéntico a la plantilla oficial de Sabbi con la columna *Actual %* llena desde las posiciones.
- **`buscar_producto`**: busca un producto en la tabla `catalog_product` por similitud de texto (`pg_trgm`). Si la similitud es ≥ 0.95 devuelve el producto ya clasificado; si no, indica a Claude que lo busque en la web.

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

Creá tu propio `.env` local (está en `.gitignore`, **nunca** lo commitees):

```bash
# .env
DATABASE_URL=postgresql://usuario:password@localhost:5432/boba-fett-backend
```

Sin `DATABASE_URL`, el resto del servidor funciona; solo `buscar_producto` devolverá un error al invocarse. La tabla `catalog_product` requiere las extensiones Postgres `pg_trgm` y `unaccent`.

## Conectar

- **claude.ai**: requiere una URL HTTPS pública. Exponga el servidor local con un túnel (por ejemplo `cloudflared tunnel --url http://localhost:3000`) y agregue `https://<su-tunel>/mcp` como conector personalizado.
- **Claude Desktop**: agregue el servidor como conector remoto apuntando a la misma URL, o a `http://localhost:3000/mcp` si su versión lo admite.
- **Claude Code**: solo muestra el texto del resultado; el dashboard (iframe) se renderiza únicamente en claude.ai y Claude Desktop.

## Estructura

- `src/domain/`: lógica pura — `portfolio.ts` (`buildPortfolioView`), `taxonomy.ts` (33 subcategorías del template), `actualAllocation.ts` (agregación a % por fila del Excel). Con sus `*.test.ts`.
- `src/excel/`: `generate.ts` llena la plantilla (`plantilla.xlsx`) preservando fórmulas y estilos.
- `src/db/`: `pool.ts` (pool `pg` desde `DATABASE_URL`) y `catalogSearch.ts` (búsqueda por similitud).
- `src/mcp/buildServer.ts`: factory del servidor MCP (tools + recurso del panel).
- `src/ui/`: `panel.html` (diseño del Design System SABBI) y `panel.ts` (lo sirve como MCP App o preview local).
- `src/server.ts`: entrypoint HTTP (Streamable HTTP, `POST /mcp`).

## Editar el diseño

Modifique `src/ui/panel.html` (es el diseño real del panel). Los colores son variables CSS en `:root` con variante oscura. Regenere el preview local con `npm run preview`.
