# Admin console: edit access/investor + modals + table resets

Objective: in `/admin`, edit issued accesses and investors (same `access_tokens` identity), move create/bulk into modals with the table first, and add per-row portfolio/manifesto resets on the investors table.
Branch: feat/admin-edit-y-modales (from main). Delivery: feature-branch, ask before push.
Test runner: `npx vitest run --exclude '**/*.live.test.ts'`; types: `tsc -p tsconfig.json` and `tsconfig.worker.json`.

## Specs
- S1 "En la sección de accesos debe existir primero la tabla" — the issued-accesses table is rendered before the create/bulk controls.
- S2 "en cada registro de la tabla debe haber una opción para poder editar cada acceso ya registrado" — each access row has an "Editar" action to edit its identity (nombre, apellidos, email, empresa, notas).
- S3 "debe existir un botón para emitir una nueva URL de acceso que abre un modal con todo el formulario y lo mismo para carga masiva" — two buttons open modals holding the full "Emitir nueva URL" and "Carga masiva" forms.
- S4 "En la sección de inversionistas, cada registro debe tener una opción para poder editar todos sus campos" — editable fields = the access identity (user chose "Identidad del acceso": nombre, apellidos, email, empresa, notas), 2026-12-25.
- S5 "cada registro debe tener una opción para poder resetear su portafolio y otra opción para resetear su manifiesto de inversión" — each investor row has reset-portfolio and reset-manifesto (filosofia) actions, reusing the existing reset route, staying on the list.

## Tasks
- T1 (S2,S4) DB+wiring: `updateAccessToken` + AdminDeps/worker wiring. — status: done — commit 6006af4
- T2 (S1,S2,S3) Accesos UI: table first; create/bulk modals; per-row edit modal + POST /admin/tokens/edit; modal handlers in navegacion.ts + CSS. — status: done
- T3 (S4,S5) Inversionistas UI: per-row edit modal + POST /admin/investors/:id/editar; per-row reset portfolio/manifesto returning to the list; notas added to InvestorSummary. — status: done

## Log
- L1 (2026-12-25) User request: "En la sección de accesos debe existir primero la tabla y en cada registro de la tabla debe haber una opción para poder editar cada acceso ya registrado. Segundo, debe existir un botón para emitir una nueva URL de acceso que abre un modal con todo el formulario y lo mismo para carga masiva. En la sección de inversionistas, cada registro debe tener una opción para poder editar todos sus campos. En la tabla de inversionistas, cada registro debe tener una opción para poder resetear su portafolio y otra opción para resetear su manifiesto de inversión."
- L2 Investor edit scope confirmed: "Identidad del acceso" (nombre, apellidos, email, empresa, notas); access row keyed by subject = users.oauth_sub. Access edit and investor edit share `updateAccessToken`.
- L3 Verified in Chrome (throwaway DB): create/bulk/edit modals open and close, edit updates and refreshes, investor reset returns to the list; 0 reloads. 779 tests, both tsc clean.
- L4 Review (risk/reliability/readability) approved + acknowledged. Follow-up fixes: shared parseIdentityForm; edit routes surface an error (missing subject, unknown access, missing investor/access) instead of a silent success; backdrop closes only outside the dialog box; Editar hidden when updateAccessToken absent; single id escaping. 786 tests.
