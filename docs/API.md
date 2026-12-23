# API de SABBI — Autenticación y Portafolio

La documentación pública de los servicios del API se sirve desde el propio Worker, sin
autenticación, para poder compartirla por URL:

```
https://<tu-worker>.workers.dev/api/docs
```

Reemplaza `<tu-worker>` por el dominio real del servicio (el valor de `PUBLIC_URL`).

Cubre los dos servicios:

- `POST /api/auth/login` — valida usuario/contraseña y entrega un token Bearer.
- `GET /api/portafolio` — con ese token, devuelve el portafolio del inversionista (solo pesos %, nunca montos).

> **Fuente única:** la página se edita en `src/ui/apiDocs.html` y se empaqueta con
> `npm run assets` (igual que los demás paneles). No dupliques el contenido aquí: este
> archivo es solo el puntero a la página servida.
