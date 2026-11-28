# Sentidiño BI

Business intelligence sobre Odoo, de Sentidiño Soluciones: dashboards financieros y de negocio con un asistente de IA que responde preguntas en lenguaje natural.

| Ruta | Qué es |
| :--- | :--- |
| `apps/web` | Interfaz en Next.js: login, dashboards, informes y chat |
| `apps/engine` | Motor en Python y FastAPI: conexión a Odoo, sincronización, KPIs y previsiones |
| `packages/catalog` | Catálogo de métricas y plantillas de informes en YAML |
| `docs/despliegue.md` | Cómo desplegar en Vercel y cómo trabajar en local |
| `docs/asistente.md` | Asistente de IA: herramientas, verificación de cifras, coste y evaluación |
| `docs/previsiones.md` | Previsiones: modelos, error histórico, tesorería a 13 semanas y reglas de honestidad |
| `docs/informes.md` | Informes como configuración: formato, validación, historial, exportar e importar |
| `docs/crm.md` | Módulo de CRM y Ventas: decisiones, datos de Odoo por versión, objetivos e instantáneas |
| `docs/manual-usuario.md` | Manual de usuario: páginas, filtros, asistente y ajustes |
| `docs/alta-cliente.md` | Alta de un cliente nuevo, con la lista de entrega firmada |
| `docs/operacion.md` | Operación: panel de Sentidiño, copias de seguridad, rotación de claves, cuadre fallido y baja de un cliente |
| `docs/privacidad.md` | Protección de datos: papeles, datos guardados, plazos, región y derechos |
| `docs/volumen.md` | Prueba de volumen con 5 millones de apuntes: tiempos de pantallas y sincronización |
| `docs/pruebas.md` | Pruebas de extremo a extremo: qué recorren y cómo se ejecutan |
| `docs/seguridad.md` | Informe de seguridad: qué se revisó, hallazgos, límites de peticiones y auditoría |
| `docs/apertura-temporal-y-ahorro-ci.md` | Apertura temporal del repositorio para la CI y ahorro de minutos |
| `docs/dashboard.md` | Páginas del dashboard, filtros, exportación y marca |
| `docs/flujo-de-caja-libre.md` | Informe de flujo de caja libre: cálculo, proyección y recomendaciones |

Las reglas del producto y la forma de trabajar están en [`CLAUDE.md`](CLAUDE.md).

## Comprobaciones

Interfaz:

```bash
pnpm --filter web lint && pnpm --filter web typecheck && pnpm --filter web test
```

Motor (necesita un PostgreSQL de pruebas en `TEST_DATABASE_URL`):

```bash
cd apps/engine && uv run ruff check . && uv run mypy engine && uv run pytest
```
