# grogu-mcp

Servidor MCP que expone la herramienta `mostrar_dashboard`. Recibe las posiciones de un portafolio y las muestra como un dashboard visual (MCP App) dentro de Claude: total, asignación por categoría y tabla de posiciones.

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

El puerto se configura con la variable `PORT`.

## Conectar

- **claude.ai**: requiere una URL HTTPS pública. Exponga el servidor local con un túnel (por ejemplo `cloudflared tunnel --url http://localhost:3000`) y agregue `https://<su-tunel>/mcp` como conector personalizado.
- **Claude Desktop**: agregue el servidor como conector remoto apuntando a la misma URL, o a `http://localhost:3000/mcp` si su versión lo admite.
- **Claude Code**: solo muestra el texto del resultado; el dashboard (iframe) se renderiza únicamente en claude.ai y Claude Desktop.

## Estructura

- `src/domain/portfolio.ts`: lógica pura (`buildPortfolioView`), con pruebas en `portfolio.test.ts`.
- `src/server.ts`: servidor MCP, herramienta, recurso y transporte HTTP.
- `src/ui/dashboard.ts`: HTML del dashboard.

## Editar el diseño

Modifique `src/ui/dashboard.ts`. Los colores son variables CSS en `:root` (con variante oscura) y la función `render(view)` construye el DOM a partir de los datos de la herramienta.
