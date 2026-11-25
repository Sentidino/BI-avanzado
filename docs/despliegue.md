# Despliegue en Vercel

Cada cliente tiene su propio despliegue: dos proyectos de Vercel sobre este mismo repositorio (interfaz y motor) y una base de datos Neon. Esta guía sirve tanto para el entorno de desarrollo de Sentidiño como para dar de alta a un cliente.

Contrastada con la documentación de Vercel el 20 de noviembre de 2026 y probada con los proyectos `bi-avanzado-web` y `bi-avanzado-engine` del equipo Sentidiño.

## Resumen

| Pieza | Proyecto de Vercel | Directorio raíz | Framework |
| :--- | :--- | :--- | :--- |
| Interfaz | `<cliente>-web` | `apps/web` | Next.js |
| Motor | `<cliente>-engine` | `apps/engine` | FastAPI |
| Datos | Neon (Marketplace de Vercel) | — | PostgreSQL |

Los dos proyectos se conectan al mismo repositorio de GitHub. Cada pull request genera una vista previa de ambos, y fusionar en `main` publica producción.

## 1. Crear los dos proyectos

En Vercel, **Add New → Project**, importar el repositorio dos veces:

1. **Motor**: nombre `<cliente>-engine`, *Root Directory* `apps/engine`, *Framework Preset* FastAPI. Vercel detecta la app por `[tool.vercel] entrypoint = "engine.main:app"` en `pyproject.toml`; no hace falta `vercel.json`.
2. **Interfaz**: nombre `<cliente>-web`, *Root Directory* `apps/web`, *Framework Preset* Next.js. Vercel detecta el espacio de trabajo de pnpm e instala desde la raíz del repositorio.

Ajustes de cada proyecto, en **Settings**:

- **Functions → Function Region**: `fra1` (Fráncfort) en los dos, para que el cómputo y la base de datos estén en la UE y cerca entre sí.
- **Build and Deployment → Node.js Version** (solo interfaz): `22.x`, la misma que usa la integración continua.
- **Deployment Protection → Vercel Authentication**:
  - Interfaz: activada. Las vistas previas solo las ve quien pertenece al equipo de Vercel.
  - Motor: **desactivada**. La interfaz llama al motor de servidor a servidor y no puede pasar el login de Vercel. El motor se protege con `ENGINE_SHARED_SECRET`: sin esa cabecera solo responde `/health`.

> El primer despliegue de un proyecto recién creado se publica como producción aunque venga de una rama. A partir del segundo, solo `main` va a producción.

## 2. Crear la base de datos

1. En el proyecto del motor, **Storage → Create Database → Neon**.
2. Región: **Frankfurt (`eu-central-1`)**. Los datos contables de los clientes deben quedarse en la UE.
3. Conectar la base de datos a los **dos** proyectos (motor e interfaz), en los entornos *Production* y *Preview*. Vercel crea `DATABASE_URL` en ambos; no hay que copiarla a mano.
4. Recomendado: activar en la integración la **rama de base de datos por vista previa**, para que las migraciones de un pull request no toquen los datos de producción antes de fusionarlo.

Las migraciones no se lanzan a mano: el build del motor ejecuta `python -m engine.migrate` (definido en `[tool.vercel.scripts]`), que aplica las pendientes con Alembic. Si `DATABASE_URL` no existe, el build avisa y sigue.

## 3. Variables de entorno

Se definen en **Settings → Environment Variables** de cada proyecto, para *Production* y *Preview*. Los secretos se guardan como *Sensitive*. Ninguna va en el repositorio.

### Motor

| Variable | Valor |
| :--- | :--- |
| `DATABASE_URL` | La crea la integración de Neon |
| `ENGINE_SHARED_SECRET` | Aleatorio, 48 bytes o más. El mismo que en la interfaz |
| `CREDENTIALS_ENCRYPTION_KEY` | 32 bytes aleatorios en base64. Cifra las API keys de Odoo |

Opcionales, para ajustar el conector de Odoo: `ODOO_REQUESTS_PER_SECOND` (5), `ODOO_TIMEOUT_SECONDS` (30) y `ODOO_MAX_RETRIES` (3).

### Interfaz

| Variable | Valor |
| :--- | :--- |
| `DATABASE_URL` | La crea la integración de Neon |
| `AUTH_SECRET` | Aleatorio, 32 bytes o más |
| `ENGINE_SHARED_SECRET` | El mismo que en el motor |
| `ENGINE_URL` | Dirección del motor (ver abajo) |
| `CRON_SECRET` | Aleatorio. Protege la sincronización programada |
| `ANTHROPIC_API_KEY` | Clave de la API de Claude (fase 6) |
| `CLAUDE_MODEL` | Modelo del asistente, por ejemplo `claude-sonnet-5-5` (fase 6) |
| `SETUP_TOKEN` | Temporal, solo para crear el primer administrador (paso 5) |
| `BI_PLUS_LAB` | Opcional, solo en *Preview*: `1` activa el laboratorio de diseño de Sentidiño BI+ con datos de ejemplo. En producción no tiene efecto |

Para generar un secreto:

```bash
openssl rand -base64 48
```

Para `CREDENTIALS_ENCRYPTION_KEY`, exactamente 32 bytes:

```bash
openssl rand -base64 32
```

> `CREDENTIALS_ENCRYPTION_KEY` no se puede cambiar sin más: las claves de Odoo ya guardadas dejarían de poder descifrarse. La rotación se documenta en la guía de operación (fase 9).

### `ENGINE_URL`

- **Production**: el dominio de producción del motor, por ejemplo `https://<cliente>-engine.vercel.app`.
- **Preview**: en un despliegue de cliente basta el mismo valor. En el entorno de desarrollo, donde un pull request cambia a la vez interfaz y motor, se usa el marcador `{branch}` para que cada vista previa hable con el motor de su misma rama:

  ```
  https://<proyecto-motor>-git-{branch}-<equipo>.vercel.app
  ```

  La interfaz sustituye `{branch}` por la rama del despliegue, normalizada como lo hace Vercel. Los nombres de rama deben ser cortos: Vercel recorta las direcciones que pasan de 63 caracteres y dejarían de coincidir.

## 4. Desplegar

Con los proyectos conectados al repositorio no hay que hacer nada más: cada push despliega. Para forzarlo, **Deployments → Redeploy**. Tras cambiar una variable de entorno hay que volver a desplegar para que surta efecto.

## 5. Crear el primer administrador

1. Añadir a la interfaz la variable `SETUP_TOKEN` con un código aleatorio y volver a desplegar.
2. Abrir `/setup`, escribir ese código, el nombre de la empresa cliente y los datos del administrador (contraseña de 12 caracteres o más). Se crea con el rol `sentidino_admin`.
3. **Borrar `SETUP_TOKEN`** y volver a desplegar.

`/setup` solo funciona mientras no exista ningún usuario y la variable esté definida; después redirige al login.

## 6. Comprobar

- `https://<motor>/health` responde `{"status":"ok"}`.
- `https://<motor>/status` responde 401 sin la cabecera `X-Engine-Secret`.
- En la interfaz, tras entrar, la página **Estado** muestra la versión del motor, la base de datos conectada con la migración aplicada y la hora de la respuesta.

Si **Estado** muestra un error, el propio mensaje indica qué variable revisar.

## 7. Conectar el Odoo del cliente

Lo hace el propio cliente, con un usuario de rol `cliente_admin`, en **Conexión**. Los detalles están en [`docs/conexion-odoo.md`](conexion-odoo.md).

## Límites de Vercel que afectan al producto

- **Plan**: el plan Hobby no admite uso comercial; para vender la app hace falta Pro.
- **Tareas programadas**: solo se ejecutan en el despliegue de producción. En el plan Hobby, como mucho una vez al día. El horario está en `apps/web/vercel.json`; ver [`docs/sincronizacion.md`](sincronizacion.md).
- **Funciones de Python**: el paquete del motor no puede superar 500 MB y cada invocación tiene una duración máxima. Por eso la sincronización trabaja por tramos (fase 3). Si pandas y statsmodels no cupieran (fase 7), el motor se despliega como contenedor en otro servicio y solo cambia `ENGINE_URL`.

## Desarrollo local

Requisitos: Node.js 22, pnpm 10, Python 3.12, uv y un PostgreSQL 16.

```bash
pnpm install
```

```bash
cp apps/web/.env.example apps/web/.env.local
```

```bash
cp apps/engine/.env.example apps/engine/.env
```

Tras rellenar los dos archivos, se aplican las migraciones y se arranca el motor:

```bash
cd apps/engine && uv sync && uv run python -m engine.migrate && uv run uvicorn engine.main:app --port 8000
```

En otra terminal, la interfaz (con `ENGINE_URL=http://localhost:8000`):

```bash
pnpm dev
```
