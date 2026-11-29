# 08d: lista de aceptación final, migraciones, reversión y manual de BI+

Cierra la fase 08 (calidad, seguridad y entrega) con la lista de aceptación de la especificación (`especificacion/08_calidad_y_release.md`), contrastada con lo que hay construido y probado, **sin dar por cumplido lo que no lo está**. Fecha: 29 de noviembre de 2026.

## En una frase

BI+ está listo para **enseñarse y probarse con un cliente real**, no para venderse como «auditoría completa»: de los **116 controles** del catálogo hay **28 implementados** (24 %) y 88 sin implementar. Todo lo implementado está probado, aislado entre clientes, accesible y medido con volumen; lo que falta está listado abajo con su motivo.

## Lista de aceptación

| # | Criterio de la especificación | Estado | Evidencia |
| :-: | :--- | :--- | :--- |
| 1 | Inventario real y matriz trazable aprobados; sin duplicar módulos ni librerías | **Parcial** | [`01-inventario.md`](01-inventario.md) y `packages/catalog/bi-plus/equivalencias.yaml` (108 KPI). Falta la **aprobación escrita** del responsable. |
| 2 | Diseño y componentes iguales a la app en claro/oscuro, responsive y teclado | **Parcial** | [`16-calidad.md`](16-calidad.md): 18 pantallas con axe (WCAG 2.1 AA) en claro y oscuro, sin desbordamiento a 390 px y con título de página, en el recorrido de CI. **Teclado:** lo cubre axe (foco, nombres, roles) pero no hay una prueba de recorrido solo con teclado de las pantallas de BI+. |
| 3 | Catálogo de controles con estado verificable por ID, cobertura y evidencias | **Cumple el mecanismo; cobertura del 24 %** | `controles.yaml` (116): 28 `implementado`, 88 `no_implementado`; lo vigila `test_bi_plus_catalog.py`. Cada resultado guarda población, evaluados, excepciones y evidencia; un control sin datos dice por qué (`no_disponible`), no pasa en blanco. |
| 4 | Datos contables y proyecciones cuadran; dinero exacto; sin `float` monetario | **Cumple** | `NUMERIC`/`Decimal`, importes como texto en JSON. Cuadre al céntimo de la sincronización; los escenarios (resultados, balance y caja) se cuadran por construcción ([`12-escenarios.md`](12-escenarios.md)). Con 5 millones de apuntes el descuadre es 0,00 ([`17-rendimiento.md`](17-rendimiento.md)). |
| 5 | Fiscalidad fechada y validada; sin garantía legal ni fechas inventadas | **Parcial** | Reglas normativas verificables con fuente, vigencia y verificación humana ([`05-fiscalidad.md`](05-fiscalidad.md), `05b-arquitectura.md`). Controles hechos: IVA repercutido (F01), libro contra el 303 (F04), rectificativas (F10), retenciones (F06) e impuesto sobre sociedades (F08). **Pendientes:** IVA contra el 390 y soportado deducible (necesita clasificar gastos) y carga de declaraciones por documento con Claude. La pantalla dice que no es asesoramiento. |
| 6 | Auditoría de negocio con causas verificables y plan sin solapamientos | **Cumple** | Diagnóstico (puente de ventas, circulante, punto de equilibrio), puente de margen con árbol de causas **como hipótesis con la evidencia que falta**, rentabilidad solo con coste vinculado, y plan de mejora con grupo de solape ([`04-diagnostico.md`](04-diagnostico.md), [`11-puente-margen.md`](11-puente-margen.md)). |
| 7 | Demos aisladas y escenarios reproducibles, supuestos explícitos, tres estados enlazados | **Cumple, con una decisión** | Decisión D4 de Sentidiño: **sin empresas ficticias**, así que no hay modo DEMO; los escenarios parten de datos reales con base congelada, versiones y huella (misma entrada, mismo resultado) y estados de resultados, balance y caja enlazados ([`12-escenarios.md`](12-escenarios.md)). |
| 8 | Informes como configuración JSON y exportadores existentes; cifras verificadas por el motor | **Cumple** | Plantillas de informe de BI+ en el editor existente y narrativa verificada: cada cifra del texto pasa un verificador antes de mostrarse ([`13-plantillas-de-informe.md`](13-plantillas-de-informe.md), [`14-narrativa-verificada.md`](14-narrativa-verificada.md)); batería de evaluación de IA documentada. |
| 9 | Aislamiento por cliente y compañía, permisos, registros, IA segura, secretos protegidos | **Cumple** | [`15-seguridad.md`](15-seguridad.md): secreto del motor, filtro por cliente en toda sentencia SQL (escáner automático), 404 ante identificadores de otro cliente con un segundo cliente real, guarda estática de acciones de servidor, datos personales. |
| 10 | CI verde, vista previa revisada, migraciones y reversión documentadas, sin regresión | **Parcial** | **CI verde** en motor, interfaz y recorrido de extremo a extremo (16 pruebas) en cada PR de BI+. **Reversión documentada** en este documento. **Vista previa de Vercel: no revisada**: el despliegue de Vercel falla en todos los PR por un error de aprovisionamiento ajeno al código («Resource provisioning failed») y nadie ha podido validar la vista previa. |

Resumen: **5 cumplen, 5 parciales, ninguno incumple por defecto de código.** Los cinco parciales son: aprobación del inventario, prueba de teclado, cobertura de controles, fiscalidad completa y vista previa de Vercel.

## Qué falta (con su motivo)

| Falta | Motivo |
| :--- | :--- |
| 88 controles sin implementar (76 %) | Fases siguientes; cada uno necesita datos que hoy no se sincronizan o decisiones de negocio. El Centro de auditoría los muestra con su estado y lo que necesitan. |
| IVA contra el 390 y soportado deducible (05b-8b) | Necesita clasificación de gastos. |
| Carga de declaraciones por documento con Claude (05b-11) | Consentimiento y conflicto entre fuentes por diseñar. |
| Prueba de teclado de BI+ | No hecha; solo axe. |
| Vista previa de Vercel de BI+ | Fallo de aprovisionamiento de Vercel, ajeno al código. |
| Rendimiento en Vercel con Neon | Medido solo en local (5 millones de apuntes); repetir antes del primer cliente grande ([`17-rendimiento.md`](17-rendimiento.md)). |
| Objetivos de rendimiento y umbrales | Propuestos, por confirmar con vosotros. |

## Migraciones de BI+ (0031 a 0049)

Las 19 tienen `downgrade` y ninguna es irreversible; `test_migrations.py` recorre la cadena entera hacia arriba y hacia abajo hasta la base vacía.

| Migraciones | Qué añaden | Si se revierte |
| :--- | :--- | :--- |
| 0031 a 0034 | Auditoría contable: ejecuciones, resultados, hallazgos, evidencias, eventos; extractos bancarios y ajustes; asignación de hallazgos; plan de mejora | **Se pierden** los resultados, hallazgos y acciones del plan guardados |
| 0035 a 0045 | Marco fiscal, rol de asesoría, perfil fiscal, parámetros, impuestos y etiquetas de Odoo, declaraciones, casillas, correspondencia, impuesto sobre sociedades, deuda | **Se pierden** las reglas, perfiles, declaraciones y ajustes tecleados; las copias de Odoo se reconstruyen al sincronizar |
| 0036 | Origen de una acción del plan | Se pierde ese enlace |
| 0046, 0047 | Escenarios sobre datos reales: base congelada, versiones y motivos | **Se pierden** los escenarios y sus versiones |
| 0048, 0049 | Registro de ejecuciones de informe y narrativa verificada | Se pierde el registro y los textos guardados |

Las migraciones posteriores (0050 en adelante: Mi dashboard, simulador, suscripciones) son de otros módulos y no dependen de BI+.

## Plan de reversión

Por orden de menos a más drástico. **Ninguno borra datos sin que lo decida una persona.**

1. **Apagar BI+ sin tocar nada.** Es un módulo que se activa por rol y por usuario (Ajustes → Usuarios). Quitarlo oculta el menú y las pantallas; los datos se conservan. Es lo primero ante cualquier anomalía.
2. **Volver al despliegue anterior** en Vercel (web y motor). Las migraciones son compatibles hacia atrás: el código anterior ignora las tablas nuevas.
3. **Restaurar la base** a un momento anterior con una rama de Neon (`docs/operacion.md`, «Copias de seguridad»). Recupera también lo tecleado en la app.
4. **Revertir el esquema** (`alembic downgrade`) **solo** si se acepta perder lo de la columna «Si se revierte» y después de descargar los datos propios en Ajustes → Privacidad → Descargar. No se debe automatizar.

Antes de desplegar una migración de BI+ en un cliente: copia de seguridad (paso 3 preparado), comprobar la versión de Alembic real del cliente y sincronizar de nuevo después (algunas migraciones obligan a releer apuntes una vez).

## Manual de usuario de BI+

Para quien lleva las cuentas o dirige la empresa. Todo se calcula desde la copia de Odoo; **nunca se escribe en Odoo**. Quién ve qué depende del rol y de los permisos (`15-seguridad.md`).

| Pantalla (menú «Sentidiño BI+») | Para qué sirve | Cómo se usa |
| :--- | :--- | :--- |
| **Centro de auditoría** | Qué se ha comprobado y qué no | «Ejecutar la revisión» lanza los controles sobre la última sincronización (con mucho volumen tarda cerca de un minuto). Repetirla el mismo día sin datos nuevos da el mismo resultado. Cada control dice su estado, cuántos casos evaluó y, si no se pudo, por qué. |
| **Hallazgos** | Lo que la revisión ha encontrado | Abre un hallazgo para ver hechos comprobados, explicaciones alternativas, evidencia, impacto y propuesta. Asigna responsable y vencimiento, pásalo a «En revisión» y cierra con la prueba de cierre. Un hallazgo nunca es una acusación: dice qué se vio y qué falta por comprobar. |
| **Diagnóstico de negocio** | Por qué cambian las ventas y el margen | Puente de ventas entre dos periodos (volumen, mezcla, precio), circulante que se liberaría, punto de equilibrio, rentabilidad por producto y cliente **solo donde hay coste vinculado** y puente de margen con causas como **hipótesis**. |
| **Plan de mejora** | Qué hacer y cuánto vale | Crea acciones con su cuantificación (beneficio, coste, mes de inicio), responsable y vencimiento. Las que comparten grupo no se suman dos veces. |
| **Escenarios** | Qué pasaría si | Parte de los datos reales congelados; cambia supuestos, guarda versiones y compara. Los tres estados (resultados, balance y caja) cuadran siempre. |
| **Fiscalidad** | Obligaciones y control de lo declarado | Matriz por empresa y periodo, reglas con su fuente y vigencia, controles de IVA, retenciones e impuesto sobre sociedades, deuda tributaria. **No es asesoramiento fiscal.** |
| **Situación de la empresa** y **Mejoras y recomendaciones** | Resumen para la gerencia | Indicadores, fiabilidad de los datos, hallazgos y recomendaciones del catálogo que aplican hoy, con su evidencia. |
| Ajustes → **Auditoría contable** | Materialidad y marco contable | Ajustan los umbrales de la revisión por cliente. |

Reglas que conviene recordar al enseñarlo: **un control «no disponible» no es un control superado**; **un coste que no consta es «no evaluable»**, no un margen del 100 %; y **las cifras de los textos las ha comprobado el motor**, no la IA.

## Verificado en esta fase

| Qué | Cómo | Resultado |
| :--- | :--- | :--- |
| Motor, pruebas de BI+ | `uv run pytest -k bi_plus` | 237 en verde |
| Cadena de migraciones | `test_migrations.py` (subida y bajada hasta la base vacía) | en verde |
| Interfaz | `pnpm exec vitest run`, `tsc`, eslint, `pnpm build` | 505 pruebas y limpio |
| Recorrido de extremo a extremo | `playwright test` | 16 de 16, con la auditoría de calidad de 18 pantallas de BI+ |
| Catálogo | `test_bi_plus_catalog.py` | en verde |
| Volumen | 5.000.000 de apuntes | pantallas entre 8 ms y 2,2 s; controles en unos 50 s |

## Decisiones que quedan para vosotros

1. **Aprobar el inventario** (criterio 1) y confirmar los **objetivos de rendimiento** de `17-rendimiento.md`.
2. **¿Se enseña ya a un cliente?** Recomendado: sí, con la salvedad escrita de que hay 28 de 116 controles y que la fiscalidad es parcial.
3. **Vista previa de Vercel:** arreglar el aprovisionamiento para poder revisar cada PR antes de fusionar.
4. **Qué controles priorizar** de los 88 pendientes, según lo que pidan los primeros clientes.
