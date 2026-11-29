# 08b: calidad de BI+ (accesibilidad, claro y oscuro, móvil y regresión)

Aplica a todo Sentidiño BI+ la misma vara que se usó en el simulador (SIM-9, `docs/simulador/16-sim-9-lista-de-aceptacion.md`).

## Qué se comprueba

Una prueba de extremo a extremo, «BI+: calidad de todas las pantallas», en `apps/web/e2e/recorrido.spec.ts`, usa el auxiliar `e2e/calidad.ts`. En cada pantalla comprueba:

- **Accesibilidad WCAG 2.1 A y AA** con axe-core, **en claro y en oscuro**.
- **Sin desbordamiento horizontal a 390 px.**
- **Título de página (`h1`)**: cada pantalla debe tener el suyo.
- **Cero errores de consola** durante todo el recorrido.

Pantallas cubiertas (18 en total):

- Centro de auditoría, Situación de la empresa, Mejoras y recomendaciones, Hallazgos, Diagnóstico de negocio, Plan de mejora y su alta, Escenarios y su comparación.
- Fiscalidad y sus cuatro subpantallas (parámetros, declaraciones, deuda y sociedades) y Ajustes → Auditoría contable.
- Las fichas de detalle (hallazgo, acción del plan y escenario), a las que se entra por el primer enlace de cada listado cuando hay datos.

Las auditorías corren con los datos que dejan los tests anteriores del recorrido, así que hay datos reales en los listados y en las fichas.

## Fallos reales que encontró (y se corrigieron)

| Dónde | Problema | Arreglo |
| :--- | :--- | :--- |
| Ficha de hallazgo | Sin `h1`: el título era un `h2` | `FindingDetail` acepta `asPageTitle`; la página del hallazgo lo usa y el laboratorio sigue con `h2` |
| Ficha de acción del plan | Sin `h1`: el título era un `h2` | Pasa a `h1` |
| Diagnóstico de negocio, a 390 px | La página medía 1.018 px de ancho: las rejillas con tablas de datos no podían encogerse | `min-w-0 [&>*]:min-w-0` en la sección de cada empresa y en sus bloques |

Axe no encontró ninguna violación de contraste ni de nombre accesible en las demás pantallas, ni en claro ni en oscuro.

## Regresión

La prueba forma parte del recorrido de CI y falla ante cualquier violación nueva en cualquiera de las 18 pantallas. Los tests que asumían el título como `h2` (hallazgo y acción del plan) se actualizaron a `h1`.

## Límites

- **El laboratorio de BI+** (`/bi-plus/laboratorio`) se queda fuera: es una pantalla interna de demostración que responde 404 para el rol usado en el recorrido.
- **Datos reales de un cliente:** solo se audita con los datos de la prueba, así que las pantallas con volumen (muchas filas) se miran en 08c (rendimiento).
- **Contraste de otros módulos:** el verde de estado como texto (`text-status-good`, 3,35:1) sigue en módulos que esta prueba no recorre (ver la lista de aceptación del simulador).
