# Fase 07: informes y asistente

## 07a: el asistente lee Sentidiño BI+

Extiende el asistente que ya existe (mismo chat, mismo bucle de herramientas, misma verificación de cifras); no es otro asistente. No añade librerías ni migraciones.

### Qué hace

- **Herramienta `auditoria`** (solo lectura), con seis consultas:
  - `resumen`: última revisión de controles, su cobertura (ejecutados, conformes, incidencias, en revisión y sin resultado), el estado y el motivo de cada control, y cuántos hallazgos quedan por resolver, vencidos o sin responsable;
  - `hallazgos`: lista filtrable por estado, severidad y control (por defecto, los que quedan por resolver);
  - `hallazgo`: la ficha de uno, con hechos comprobados, explicaciones alternativas, evidencia que falta, impacto por estado financiero, propuesta y prueba de cierre;
  - `plan`: el plan de mejora y su cartera, con lo previsto y lo verificado por separado;
  - `diagnostico`: puente de ventas, rentabilidad con cobertura de costes, estimación de circulante y punto de equilibrio;
  - `fiscal`: territorio, obligaciones y su estado.
- **Las cifras siguen saliendo del motor.** Los resúmenes (`apps/web/src/lib/assistant/audit-compact.ts`) solo recortan lo que ya calculó el motor y conservan las cadenas decimales exactas. Todo lo que devuelve la herramienta entra en el conjunto contra el que se verifica cada número de la respuesta: un número que no salga de ahí se rechaza, igual que en el resto de herramientas.
- **Permisos**: la herramienta exige acceso al módulo Sentidiño BI+ (el servidor lo comprueba en cada llamada) y no está disponible para quien solo ve su cartera comercial, porque la auditoría es de toda la empresa. En ambos casos el asistente recibe un «no disponible» y lo dice sin rodeos.
- **Instrucciones del sistema** (sección «Auditoría y consultoría»): distinguir hechos, hipótesis y evidencia que falta; un control «no probado» o «no aplica» no es conforme y sin revisión no hay nada conforme; un importe observado no es una pérdida; la estimación de circulante es capital liberado una sola vez y sus días son un ejemplo; en el plan, previsto y verificado van aparte y no se suma un grupo de solape; un producto o cliente sin coste vinculado no tiene margen; nunca inventar responsable, fecha, atribución ni fuente; en fiscalidad, control preventivo y no asesoramiento, sin afirmar declaraciones presentadas ni dar fechas, tipos o plazos que la herramienta no devuelva, y sin reglas estatales para clientes forales. Tampoco ejecuta revisiones ni cambia estados: eso lo hace una persona.

### Límites conocidos

- El asistente consulta pero no actúa: no ejecuta revisiones, no crea acciones ni cambia estados.
- Los días de la estimación de circulante en el diagnóstico son un supuesto fijo de ejemplo (10); el asistente no puede variarlos.
- Las plantillas de informe de auditoría (auditoría integral, cierre mensual, plan 90 días…) y los informes con narrativa verificada quedan para la siguiente parte.

### Verificado

Web: compactadores (cobertura y motivos conservados, hechos separados de hipótesis, evidencia y cronología recortadas, plan con lo previsto y lo verificado aparte, diagnóstico con el aviso de circulante y sin margen sin coste, fiscalidad sin cumplimiento ni fecha límite), la verificación de cifras sobre lo que devuelve la herramienta, y la herramienta en sí (declaración de solo lectura, permisos por módulo y por cartera comercial, filtros por defecto, rechazo de parámetros inválidos). Recorrido e2e: el asistente responde a «¿Cómo va la auditoría?» leyendo la herramienta, sin dar nada por conforme.

### Siguiente

07b: plantillas de informe de BI+ en el editor existente, con bloques de hallazgos y narrativa verificada.

Desde TAB-3 la herramienta `auditoria` tiene además los tipos `situacion` y `recomendaciones`, y el asistente responde como consultor y auditor en el tablero de gerencia: ver [09](09-tablero.md).

Desde 05b-13 la herramienta `auditoria` tiene también el tipo `fiscal_resumen` (situación fiscal por empresa y ejercicio): ver [05b](05b-arquitectura.md).
