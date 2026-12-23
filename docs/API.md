# API de SABBI — Autenticación y Portafolio

API REST para que **otro sistema** autentique a un inversionista y lea su portafolio.
Son dos servicios:

1. `POST /api/auth/login` — valida usuario/contraseña y entrega un **token**.
2. `GET /api/portafolio` — con ese token, devuelve el portafolio del inversionista.

> Las cuentas de acceso de cada inversionista se crean desde el panel de administración
> (`/admin`). La contraseña se muestra una sola vez al crearla; si se pierde, se resetea
> desde el mismo panel.

---

## URL base

```
https://<tu-worker>.workers.dev
```

Reemplaza `<tu-worker>` por el dominio real del Worker (el valor de `PUBLIC_URL`).
Todos los endpoints cuelgan de esa base, p. ej. `https://<tu-worker>.workers.dev/api/auth/login`.

Todas las respuestas son `application/json`. CORS está habilitado (`Access-Control-Allow-Origin: *`),
así que la API se puede llamar desde un navegador o desde un servidor.

---

## 1. Iniciar sesión

Intercambia las credenciales del inversionista por un token de acceso.

```
POST /api/auth/login
Content-Type: application/json
```

### Cuerpo (JSON)

| Campo        | Requerido | Descripción                                             |
|--------------|-----------|---------------------------------------------------------|
| `usuario`    | sí        | El username **o** el email del inversionista.           |
| `password`   | sí        | Su contraseña.                                          |

Por compatibilidad, el identificador también se acepta como `username` o `email`, y la
contraseña como `contrasena` o `contraseña`. Usa `usuario` + `password`.

### Respuesta `200 OK`

```json
{
  "token": "u3Rr0f...Qk",
  "token_type": "Bearer",
  "expira_en": "2027-01-21T18:30:00.000Z"
}
```

- `token`: el token de acceso (cadena opaca). Guárdalo; se usa en el otro servicio.
- `token_type`: siempre `Bearer`.
- `expira_en`: fecha de expiración en ISO 8601 (UTC), o `null` si no expira.
  Por defecto el token dura **30 días**.

### Errores

| Código | `error`               | Cuándo                                                     |
|--------|-----------------------|------------------------------------------------------------|
| `400`  | `invalid_request`     | Falta `usuario` o `password`, o el cuerpo no es JSON válido. |
| `401`  | `invalid_credentials` | Usuario o contraseña incorrectos.                          |
| `405`  | `method_not_allowed`  | Se usó un método distinto de `POST`.                       |

### Ejemplo (curl)

```bash
curl -s -X POST https://<tu-worker>.workers.dev/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"usuario":"ana@ejemplo.com","password":"la-contraseña"}'
```

---

## 2. Obtener el portafolio

Devuelve el portafolio del inversionista dueño del token.

```
GET /api/portafolio
Authorization: Bearer <token>
```

El token va en la cabecera `Authorization` con el prefijo `Bearer `.

### Respuesta `200 OK` (con portafolio)

```json
{
  "inversionista": { "id": "a1b2c3d4-..." },
  "portafolio": {
    "version": 3,
    "completo": true,
    "posiciones": [
      {
        "nombre": "Fondo Global de Acciones",
        "peso_pct": 42.5,
        "clase": "Renta variable",
        "geografia": "Global",
        "liquidez": "Alta",
        "tema": "Tecnología"
      }
    ]
  }
}
```

- `inversionista.id`: identificador del inversionista.
- `portafolio.version`: número de versión del portafolio guardado (o `null`).
- `portafolio.completo`: si el portafolio está marcado como completo (o `null`).
- `portafolio.posiciones[]`:

  | Campo       | Tipo             | Descripción                                   |
  |-------------|------------------|-----------------------------------------------|
  | `nombre`    | string           | Nombre de la posición.                        |
  | `peso_pct`  | number           | Peso de la posición en el portafolio, en **% **. |
  | `clase`     | string           | Clase de activo.                              |
  | `geografia` | string           | Foco geográfico.                              |
  | `liquidez`  | string           | Nivel de liquidez.                            |
  | `tema`      | string \| null   | Subyacente/tema, si aplica.                   |

> **Confidencialidad:** el portafolio se expone **solo en pesos (%)**; los montos nunca
> se almacenan ni se devuelven.

### Respuesta `200 OK` (sin portafolio)

Si el inversionista aún no tiene un portafolio guardado:

```json
{ "inversionista": { "id": "a1b2c3d4-..." }, "portafolio": null }
```

### Errores

| Código | `error`          | Cuándo                                                              |
|--------|------------------|--------------------------------------------------------------------|
| `401`  | `invalid_token`  | Token ausente, inválido o expirado.                                |
| `403`  | `forbidden`      | El token es de una cuenta que no es de inversionista (p. ej. admin): no tiene portafolio. |
| `405`  | `method_not_allowed` | Se usó un método distinto de `GET`.                            |

Cada error trae también `error_description` con el detalle en español.

### Ejemplo (curl)

```bash
curl -s https://<tu-worker>.workers.dev/api/portafolio \
  -H "Authorization: Bearer $TOKEN"
```

---

## Flujo completo (ejemplo)

```bash
BASE="https://<tu-worker>.workers.dev"

# 1) Login -> token
TOKEN=$(curl -s -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"usuario":"ana@ejemplo.com","password":"la-contraseña"}' \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["token"])')

# 2) Portafolio con ese token
curl -s "$BASE/api/portafolio" -H "Authorization: Bearer $TOKEN"
```

---

## Notas

- **CORS / preflight:** una petición `OPTIONS` a cualquiera de los dos endpoints
  responde `204` con `Access-Control-Allow-Methods: POST, GET, OPTIONS` y
  `Access-Control-Allow-Headers: Content-Type, Authorization`.
- **Expiración y revocación:** el token caduca en la fecha de `expira_en`. Si desde
  `/admin` se **desactiva** el acceso del inversionista, sus tokens dejan de funcionar de
  inmediato (la verificación exige que la cuenta esté activa). **Resetear** la contraseña,
  en cambio, solo cambia el login siguiente: los tokens ya emitidos siguen válidos hasta
  que expiren.
- **Seguridad:** envía las credenciales y el token siempre sobre HTTPS. El token es
  equivalente a una sesión del inversionista: trátalo como un secreto.
