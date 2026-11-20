# Sentidiño BI

Aplicación de business intelligence que Sentidiño Soluciones vende a empresas que usan Odoo. Este archivo fija las reglas del producto y se respeta en todas las sesiones.

## Producto

- Dashboards financieros y de negocio sobre datos de Odoo, con un asistente de IA que responde preguntas en lenguaje natural.
- Un despliegue por cliente: su propio proyecto en Vercel y su propia base de datos. Aun así, todas las tablas llevan `tenant_id` para poder pasar a multi-cliente sin rehacer el modelo.
- Interfaz en español. Formato numérico y de fechas es-ES (`1.234,56 €`). Moneda por defecto EUR.

## Arquitectura (monorepo)

| Ruta | Tecnología | Qué hace |
| :--- | :--- | :--- |
| `apps/web` | Next.js (App Router), TypeScript estricto, Tailwind, shadcn/ui, Apache ECharts, TanStack Table | Dashboards, filtros, editor de informes y chat con la IA |
| `apps/engine` | Python, FastAPI, pandas, statsmodels | Conector de Odoo, sincronización, KPIs y previsiones |
| `packages/catalog` | YAML | Catálogo de métricas y plantillas de informes, compartido por web y engine |
| Base de datos | PostgreSQL (Neon), migraciones versionadas con Alembic | Copia de Odoo y modelo analítico |

El motor lee de Odoo, guarda en PostgreSQL y sirve las cifras a la interfaz. Claude recibe las preguntas del usuario y pide los datos a través de la interfaz, sin acceso directo a Odoo ni a la base de datos. `apps/web` llama al motor solo desde el servidor, nunca desde el navegador.

Despliegue en Vercel: dos proyectos sobre este repositorio (directorio raíz `apps/web` y `apps/engine`), con vista previa por pull request y producción al fusionar.

## Reglas que no se rompen

1. **Exactitud.** Importes en `NUMERIC` en PostgreSQL y `Decimal` en Python. Prohibido `float` para dinero. En JSON los importes viajan como cadenas y solo se convierten a número al dibujar.
2. **Los dashboards leen de PostgreSQL**, nunca de Odoo en vivo.
3. **La IA no calcula ni inventa cifras.** Elige métricas del catálogo mediante herramientas y los números salen del motor.
4. **Un informe es configuración** (JSON validado), no código. Añadir un informe a un cliente no requiere desplegar.
5. **Ningún secreto en el repositorio ni en el navegador.** Las credenciales de Odoo se guardan cifradas y no se devuelven nunca al cliente.
6. **Solo lectura sobre Odoo.** La app jamás escribe en el ERP.

## Variables de entorno

Se crean en Vercel, nunca en el repositorio. Cada app tiene un `.env.example` sin valores reales.

| Variable | Proyecto | Para qué sirve |
| :--- | :--- | :--- |
| `DATABASE_URL` | Interfaz y motor | Conexión a PostgreSQL |
| `AUTH_SECRET` | Interfaz | Firma de las sesiones de usuario |
| `ANTHROPIC_API_KEY` | Interfaz | Clave de Claude para el asistente |
| `CLAUDE_MODEL` | Interfaz | Modelo de Claude a usar, para cambiarlo sin tocar código |
| `ENGINE_URL` | Interfaz | Dirección del motor Python |
| `ENGINE_SHARED_SECRET` | Interfaz y motor | Autentica las llamadas de la interfaz al motor |
| `CRON_SECRET` | Interfaz | Protege la sincronización programada |
| `CREDENTIALS_ENCRYPTION_KEY` | Motor | Cifra las claves de Odoo guardadas |

La URL, la base de datos, el usuario y la API key de Odoo no son variables de entorno: cada cliente las introduce en la pantalla de conexión.

## Forma de trabajar

- Una rama y un pull request por fase. Commits pequeños y descriptivos.
- Cada fase termina con tests, lint y comprobación de tipos en verde, y con una lista de lo que se ha verificado y cómo.
- No se avanza con la aceptación a medias: si una fase no cumple su criterio, se corrige antes de pasar a la siguiente.
- Si falta una decisión de negocio, se pregunta antes de asumir.
- Antes de usar una API externa (Odoo, Vercel, Anthropic), se consulta su documentación vigente; no vale la memoria.

## Fases

| Fase | Contenido |
| :--- | :--- |
| 1 | Repositorio y primer despliegue: login, conexión interfaz-motor, base de datos, CI |
| 2 | Conexión a cualquier Odoo (JSON-RPC clásico y JSON-2), credenciales cifradas |
| 3 | Sincronización incremental, modelo en estrella y prueba de cuadre al céntimo |
| 4 | Catálogo de métricas y endpoint único `POST /query` |
| 5 | Dashboard y gráficas con filtro cruzado y profundización |
| 6 | Asistente de IA con herramientas y verificación de cifras |
| 7 | Previsiones estadísticas y de tesorería a 13 semanas |
| 8 | Informes personalizados por cliente, editor y plantillas por sector |
| 9 | Seguridad, pruebas de extremo a extremo, volumen y entrega |
