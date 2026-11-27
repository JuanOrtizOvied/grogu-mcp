# Feature: portfolio-excel-classification

## Objetivo
Permitir construir un portafolio clasificado según la taxonomía EXACTA del template
`plantilla-portafolio-final.xlsx` (6 categorías → rubros → subcategorías) y ofrecer en el
dashboard (panel SABBI, MCP App) un botón "Descargar Excel" que genere un `.xlsx` idéntico
al template con la columna **Actual %** ya llenada desde las posiciones.

## Problema
El panel actual (POS) clasifica por `c` (clase) en texto libre y no está anclado a la
taxonomía oficial del Excel de Sabbi. Además no hay forma de exportar el portafolio al
formato Excel que Sabbi usa. El usuario quiere: (1) clasificación consistente con el Excel,
(2) descarga de un Excel idéntico con los datos llenos.

## Por qué
La taxonomía del template es el estándar de Sabbi. Clasificar igual y exportar al mismo
formato hace el resultado directamente utilizable por el equipo, sin re-trabajo manual.

## Decisiones del usuario
- Alcance de datos del Excel: **Solo columna Actual %** (D). Retorno último año (E),
  Portafolio Deseado (G) y Retorno esperado 3-5a (H) quedan EN BLANCO para que la persona
  los complete a mano. (Confirmado 2026-11-27.)

## Contrato técnico verificado (ext-apps 1.7.x)
- `App.callServerTool(params)` → la UI invoca una tool del servidor y recibe `CallToolResult`.
- `App.downloadFile({ contents:[{ type:"resource", resource:{ uri, mimeType, blob }}] })` →
  método del host para descargar; gateado por `getHostCapabilities()?.downloadFile`.
- Fallback preview/host sin downloadFile: descarga por `<a download>` + Blob (base64→bytes).

## Estructura del template (Sheet1, B1:S103)
Columnas de datos por subcategoría: D=Actual%, E=Retorno últ. año, G=Deseado%, H=Retorno esp.
Taxonomía (categoría nº → rubro → subcategoría → fila D):
1. Inversiones Directas: Real Estate Perú {Residencial D17, Oficinas D18, Comercial/Industrial D19};
   Real Estate Extranjero {Propiedades Ext. D21}
2. Mercados Privados: Deuda Privada {Private Debt D28}; Private Equity {D30}; Venture Capital {D32};
   Real Estate {D34}; Hedge Funds {D36}; Infraestructura {D38}
3. Club Deals: Real Estate {Perú D45, Extranjero D46}; Deuda Privada {Perú D48, Extranjero D49};
   Otros {Perú D51, Extranjero D52}
4. Mercados Públicos: Renta Variable {US Large D59, US Mid/Small D60, Desarrollados ex-US D61,
   Emergentes ex-Perú D62, Perú D63}; Renta Fija {US Treasuries D65, IG D66, High Yield D67,
   Emergentes D68, LatAm D69, Perú D70}
5. Otros: Cripto {BTC D77, ETH D78, Otras D79}; Commodities {Oro D81, Otros D82}
6. Cash y Equivalentes: Cash {Depósitos/Money Market D89}
Subtotales (D20,D22,D24,D29,...) y geográfico (D102 Perú, D103 Extranjero) son FÓRMULAS → se
recalculan solos al abrir en Excel; NO escribirlos.
Celdas que NO se tocan: D8/D9 (Empresas vs Portafolio), todas las de colores/encabezados.

## Alcance autorizado
- `src/domain/taxonomy.ts`: taxonomía canónica (categoría/rubro/subcategoría + fila D + geo Perú/Ext).
- Extender el contrato de posición para mapear cada posición a una subcategoría de la taxonomía.
- `src/excel/`: generación del `.xlsx` llenando SOLO la columna D (Actual %) desde posiciones.
- Template embebido en el paquete (copiado a dist en build, como panel.html).
- Tool MCP `descargar_excel` (devuelve xlsx base64) + botón en el panel que usa callServerTool+downloadFile.
- Tests (vitest) de taxonomía, agregación por subcategoría y fidelidad del Excel generado.

## Fuera de alcance
- Columnas E/G/H (retornos, deseado) — decisión del usuario.
- Rediseño visual del panel a las 6 categorías (se mantiene el diseño actual salvo el botón).
- D8/D9 Empresas vs Portafolio, persistencia, auth, deploy.

## Resultado del spike (T0) — 2026-11-27
- Librería elegida: **xlsx-populate** (Node 22). Carga template, escribe solo celdas pedidas, preserva el resto.
- Verificado con openpyxl: valores D escritos OK; fórmulas (D20/D24/D41/D64/D94/D102/D103/G20) idénticas;
  fuentes/fills/bordes/number-format preservados; 28 merges preservados.
- recalc.py (LibreOffice): status success, 50 fórmulas, 0 errores.
- **Formato de celda D = `0.000%` → valores como FRACCIÓN** (0.10 = 10%). Generador escribe monto/total.

## Checklist
- [x] T0 (spike): de-riesgo de fidelidad — PASS. Librería = xlsx-populate.
- [x] T1 (TDD): `taxonomy.ts` — 33 subcategorías (id/categoria/rubro/sub/dRow) + leafById/isValidLeafId. 7 tests. RED→GREEN.
- [x] T2: `portfolio.ts` — campo opcional `sub` validado contra la taxonomía; `PosicionNormalizada` con `sub: string|null`. 3 tests nuevos.
- [x] T3 (TDD): `actualAllocation.ts` — `actualAllocationByDRow(posiciones)` → fracción (monto/total) por fila D; exige `sub` válido. 6 tests.
- [x] T4: `src/excel/generate.ts` (`generarExcel`/`generarExcelBase64`) llena solo la col D con xlsx-populate;
      template bundleado en `src/excel/plantilla.xlsx`; build lo copia a `dist/excel/`. 4 tests.
      Verificado E2E vía dist: xlsx generado recalcula en LibreOffice (50 fórmulas, 0 errores); TOTAL 100%,
      geo Perú/Extranjero correctos.
- [x] T5: tool `descargar_excel` (plain `server.registerTool`, sin `_meta.ui`) devuelve xlsx en
      `structuredContent.base64` + resource blob; `sub` agregado a `posicionSchema`; `XLSX_MIME` exportado.
      Tests de integración: listTools, happy-path (base64 empieza en 'PK'), isError si falta `sub`. 36 tests.
- [x] T6: botón "Descargar Excel" en panel.html (grupo Exportar en `.top`) + handler en el app script;
      bridge (`panel.ts`) expone `window.__sabbiDownloadExcel` (callServerTool→downloadFile, fallback blob) y
      `window.__sabbiApp`. En preview (sin bridge) muestra hint "disponible dentro de Claude". 3 tests. 39 total.
- [x] T7: preview regenerado; verificación visual en Chrome (http local): botón renderiza con acento SABBI,
      alineado con los chips, consola limpia. (La descarga real solo se ejercita dentro de claude.ai.)

## TDD
Modo: enabled (config). Runner: vitest. RED antes de implementar lógica de dominio.

## Checks aplicables
- `npm test` (vitest) en verde.
- `npm run build` (tsc) sin errores.
- `recalc.py` sobre el xlsx generado: status success, 0 errores.

## Estado
- Creado: 2026-11-27. Rama: feat/portfolio-dashboard-mcp (continúa sobre el panel SABBI, aún no mergeado).
- COMPLETO (2026-11-27): T0–T7. `npm test` 39/39, `npm run build` limpio.
- Commits: 084f881 (T1–T3 taxonomía+sub+agregación), 05cea29 (T4 generador Excel), bb2b879 (T5 tool descargar_excel),
  + T6/T7 (botón panel + verificación). Push/PR = decisión del usuario.
- Pendiente (fuera de alcance de esta feature): ejercitar la descarga real dentro de claude.ai (requiere HTTPS público);
  clasificación real (Claude asigna `sub` guiado por la taxonomía) — contrato listo, falta el flujo conversacional end-to-end.
