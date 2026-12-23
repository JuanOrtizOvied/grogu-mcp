# Acceso de usuarios (admin + inversionistas) y API de portafolio

- Objetivo: cuentas con usuario/email + contraseña para admins e inversionistas; login del admin con usuario/contraseña (admin global desde entorno); servicio de autenticación (usuario+contraseña → token) y servicio que devuelve el portafolio del inversionista autenticado por token, para otro sistema.
- Rama: feat/acceso-usuarios-y-api. Runner: vitest. Entrega: ask-on-risk.

## Specs

- S1 (del usuario, verbatim): "Ahora lo que necesitamos es usuarios con un email o un username y una contraseña para que puedan acceder a toda su información. Cada inversionista debe tener un usuario de acceso."
- S2 (verbatim): "También necesito un usuario global para poder entrar al sistema de este MCP, a este administrador. Solo los usuarios administradores pueden entrar a esta plataforma."
- S3 (verbatim): "Además de eso, necesito un servicio que me ayude a autenticar usuarios a través de su username y su contraseña."
- S4 (verbatim): "Y otro servicio que me permita obtener el portafolio de cada inversionista a través de un token de un usuario autenticado, para que otro sistema lo pueda usar."
- S5 (decisión del usuario, 2026-12-22): acceso del inversionista SOLO por API, sin portal web. `/admin` queda solo para administradores.
- S6 (seguridad): las contraseñas nunca se guardan en claro. En Cloudflare Workers no corren bcrypt/argon2 → PBKDF2 por WebCrypto (sal aleatoria + muchas iteraciones), solo el hash se guarda. Nada se borra: una cuenta se desactiva.
- S7: el token de la API es opaco, aleatorio, guardado como hash (sha256), revocable y con caducidad. El portafolio devuelto son pesos en % + clasificación (los montos nunca se guardan).

## Tasks

- [x] T1 (S6) inline: `src/auth/password.ts` PBKDF2 hash/verify + tests. RED→GREEN. Risk: item 2 (seguridad). commit: 7554d95
- [x] T2 (S1,S6) inline: tabla `cuentas` + `src/db/cuentas.ts` (crear, login, setPassword, reactivar, desactivar, listar, upsert admin global) + tests. Risk: item 1 y 2. commit: 7554d95
- [x] T3 (S3,S7) inline: tabla `api_tokens` + `src/db/apiTokens.ts` (emitir, verificar, revocar) + `src/auth/apiToken.ts` + tests. Risk: item 1 y 2. commit: e516ba6
- [x] T4 (S3,S4) inline: endpoints `POST /api/auth/login` y `GET /api/portafolio` en worker + tests. Risk: item 2 y 3 (contrato/exposición). commit: e516ba6
- [x] T5 (S2,S5) inline: login de `/admin` por usuario/contraseña (`src/admin/acceso.ts`), admin global desde entorno, UI para crear/resetear/desactivar el acceso de cada inversionista + crear admins. Risk: item 2. commit: 9ab155e

## Log

- L1: solicitud original del usuario = S1–S4 (verbatim arriba).
- L2 (2026-12-22): el usuario eligió "Solo API, sin portal" para el acceso del inversionista (S5).
- Diseño: todo se apoya en `cuentas` + `api_tokens`. La sesión del `/admin` reutiliza un api_token (cookie httpOnly con el token en claro; en la base solo su hash). Bootstrap del admin global desde `ADMIN_USERNAME`/`ADMIN_PASSWORD` (idempotente): hay que fijarlos como secrets antes del próximo deploy o no se podrá entrar al `/admin`.

- L: 2026-12-22. Feature completa en `feat/acceso-usuarios-y-api`. T1–T5 implementadas con TDD. Suite: 631 passed; tsc limpio (app + worker). Sin base local (`DATABASE_URL` ausente) → prueba de integración en vivo contra Postgres pendiente; cobertura unitaria valida la forma del SQL. Pendiente: revisión Gentle AI, y aprobación del usuario para merge/push. Variables de entorno nuevas antes del próximo deploy: `ADMIN_USERNAME`, `ADMIN_PASSWORD` (reemplazan a `ADMIN_SECRET`).

- L: 2026-12-23. Cambio pedido por el usuario (verbatim): "no debe ser una variable global. Debe ser un registro de la base de datos." El admin global deja de venir de `ADMIN_USERNAME`/`ADMIN_PASSWORD`; ahora es una fila en `cuentas`. Decisión del usuario: el primer admin se inserta **directo en la base de datos**. `adminLogin` valida solo contra la BD; se eliminó el bootstrap por entorno y `upsertAdminGlobal`. El panel `/admin` queda siempre accesible (solo entra una cuenta `admin` válida). Nuevo utilitario `npm run admin:hash -- '<contraseña>'` genera el hash PBKDF2 para el INSERT (ver DEPLOY.md). Verificado de punta a punta (hash→verifyPassword). Suite: 631 passed; tsc limpio. commit: 275f759.
