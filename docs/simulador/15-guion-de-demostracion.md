# Guion de demostración del Simulador (sobre datos reales del cliente)

Duración: 15 minutos. Objetivo: que el gerente vea **su** empresa, no una de ejemplo, y salga con un plan y
una decisión concreta. Se hace en el despliegue del cliente, con su Odoo ya sincronizado.

## Antes (10 minutos, sin el cliente delante)

1. **Datos al día.** Datos → sincronización terminada y sin hallazgos de integridad abiertos que afecten al
   periodo. Si el último mes no cuadra, se dice antes de empezar.
2. **Activar el simulador** al gerente (Ajustes → Usuarios) y comprobar que entra.
3. **Plan de prueba propio**, creado con el asistente, para tener un respaldo si algo falla.
4. Elegir **dos preguntas reales** del gerente (las preguntas de la visita comercial o su último comité).
5. Llevar abierta la pantalla de Pérdidas y Ganancias para enseñar que las cifras de partida cuadran.

## Durante

| Min | Qué se hace | Qué se dice |
| :-- | :-- | :-- |
| 0–2 | Mis planes → Nuevo plan sobre su empresa | «Esto parte de lo que Odoo ya sabe de vosotros. No hay nada inventado ni se escribe nada en Odoo.» |
| 2–5 | Asistente: pasos de ventas y personal; cambiar un dato y ver «volver al dato real» | «Lo real, lo que tecleas y lo sugerido se ven distintos. Si no sabes un dato, "No lo sé".» |
| 5–10 | Laboratorio: mover **precio** y **proveedores**; leer «¿Qué ha cambiado?»; enseñar caja mínima y tornado | «Cada cambio se recalcula al momento con las cifras del motor. Aquí ves qué palanca pesa más.» |
| 10–12 | Guardar «prudente» y «optimista», comparar los dos | «Son opciones vuestras, no probabilidades.» |
| 12–14 | «Preguntar»: «¿qué ha cambiado y por qué?» | «Claude explica; no calcula. Cada cifra sale del motor y se verifica.» |
| 14–15 | Exportar a Excel y PDF; mostrar «Aprobar como presupuesto» (sin pulsar) | «Cuando lo decidáis, se congela y cada mes se compara con lo real.» |

## Si algo sale mal

- **Sin caja en un escenario**: es lo que enseña el simulador (déficit a financiar), no un error.
- **Aviso de datos poco fiables**: leerlo en voz alta; es honestidad, y se corrige en Odoo.
- **Claude no responde** o el cliente no tiene clave: el módulo sigue entero; se explica con «¿Qué ha cambiado?».
- **El cliente pide IVA, existencias o impuesto por tramos**: está fuera de la primera versión y se dice en
  pantalla; se anota como petición.

## Después

Enviar el Excel del escenario elegido, anotar las dos decisiones que salieron y fijar fecha para
**aprobar el plan** y mirar las primeras desviaciones cuando termine el primer mes.
