# SIM-4b: asistente de siete pasos

Segunda mitad de SIM-4. Es la pantalla pensada para el usuario poco avanzado: le hace **una pregunta por
paso**, con su porqué, un ejemplo y «no lo sé», y le enseña al momento qué pasa con sus ventas, su
resultado y su caja. Se apoya en SIM-4a (contenido guardado y avisos) y en SIM-3 (lo real de Odoo).

- Página: `/simulador/[id]/asistente` (enlace «Abrir el asistente» en el plan).
- Web: `components/simulador/{asistente,wizard-steps,wizard-fields}.tsx`, `lib/simulador-wizard.ts` y
  las acciones `saveContentAction`, `fillFromOdooAction` y `previewPlanAction`.
- Motor (pequeños añadidos): totales por elemento en el contenido (`resumen`), `GET
  /simulador/planes/{id}/referencia` y `POST /simulador/laboratorio` con `plan_id` (el laboratorio
  parte del plan guardado).

## Los siete pasos

| Paso | Pregunta | Qué se rellena |
| :--- | :--- | :--- |
| 1. Tu empresa | ¿Qué empresa y qué periodo? | Elegir de dónde parte: rellenar con Odoo o empezar desde cero |
| 2. Lo que vendes | ¿Cuánto vas a vender? | Líneas de venta: importe al mes, unidades por precio o «como el año pasado» |
| 3. Lo que te cuesta vender | ¿Cuánto cuesta comprar o producir lo que vendes? | Coste de cada línea (% o por unidad) y su proveedor principal |
| 4. Tu equipo | ¿Quién trabaja y cuánto cuesta? | Puestos: personas, sueldo bruto, pagas, coste de empresa, desde y hasta cuándo |
| 5. Tus gastos fijos | ¿Qué pagas cada mes? | Gastos: importe al mes, subida anual, desde cuándo (con sugerencias típicas) |
| 6. Inversiones y préstamos | ¿Vas a comprar algo o pedir un préstamo? | Compras importantes y préstamos (opcional) |
| 7. Cobros y pagos | ¿Cuánto tardan en pagarte? ¿Con cuánto partes? | Días de cobro y pago, caja, saldos de clientes y proveedores, impuesto |

Después, el **Resumen**: cinco frases en lenguaje llano rellenadas con cifras del motor, tres tarjetas, lo
que conviene revisar y el enlace al laboratorio.

## Cómo ayuda a quien no sabe de finanzas

- **Una pregunta por pantalla**, con su porqué y un ejemplo con números redondos.
- **Franja fija** con ventas, resultado y caja mínima, que **el motor recalcula** al dejar de teclear
  (350 ms) con el plan que se está rellenando, sin guardarlo.
- **Origen de cada cifra**: *De Odoo*, *Tuya* o *Sugerida*, con leyenda siempre a mano.
- **«No lo sé»** en cada paso: explica qué pasa si no lo sabes y, si hay datos de Odoo, lo deja como lo real.
- **Glosario en línea**: catorce términos con su «¿qué es esto?» y un ejemplo, accesibles con teclado.
- **Avisos de coherencia** junto al paso donde se arreglan (de SIM-4a), sin bloquear; el paso se marca con
  un punto si los tiene.
- **Errores junto al campo**: un importe que no es un número se explica ahí mismo y no se manda.
- **Formato español** al teclear («1.234,56»); al motor solo llega texto decimal.
- **Nunca perder trabajo**: el borrador se guarda solo 0,9 s después de teclear, con el estado visible
  («Borrador guardado»), y hay aviso del navegador si se intenta salir sin guardar. Si alguien cambió el
  plan entretanto, lo dice y ofrece recargar (no pisa).
- **Con teclado**: Intro avanza al paso siguiente; el foco pasa al título del paso.

## Reglas que se respetan

- **La web no calcula dinero** (regla 3): el plan viaja tal cual al motor, con importes y porcentajes en
  texto, y todo importe que se enseña (totales por línea, coste anual de un puesto, la franja, las
  frases) viene de su respuesta. Lo único que hace la web con ellos es darles formato. El motor valida el
  plan entero en cada guardado.
- **Mismas visibilidad y capacidad que el plan**: editar exige `simulador.editar`, ser el dueño y que el plan
  no sea un presupuesto aprobado; lo demás se ve en solo lectura. Rellenar desde Odoo queda en la
  auditoría (`simulador.plan.contenido_desde_odoo`).
- **Solo lectura sobre Odoo**: la referencia se lee de PostgreSQL y nunca se escribe en el ERP.

## Decisiones tomadas (por delegación)

1. **Autoguardado en lugar de un botón «Guardar»**: es lo que pide el diseño («borrador guardado al salir
   de cada campo») y evita perder trabajo. Para no llenar el registro de auditoría, solo se audita el
   rellenado desde Odoo; cada guardado queda en el historial del plan.
2. **Las líneas «como el año pasado» (series de Odoo) no se editan mes a mes aquí**: se puede cambiar su
   forma a «un importe al mes» o «unidades por precio», o probar vender más o menos en el laboratorio. La
   edición mes a mes llega con la entrada por tablas (SIM-5).
3. **La subida de proveedores no es del plan**: es una palanca del laboratorio. El paso 3 solo guarda el
   proveedor principal de cada línea para poder probarla.
4. **El laboratorio parte del plan guardado** si lo hay; si no, del real de Odoo. Un plan «desde cero» con
   contenido también tiene laboratorio.
5. **«No lo sé» en un plan desde cero no inventa cifras**: explica qué pasa y lo deja como está; los avisos
   dicen qué falta.

## Fuera de esta fase

Entrada mes a mes, pegar desde Excel y plantilla (SIM-5); guardar y comparar escenarios; ayuda con Claude y
exportación (SIM-7); presupuesto (SIM-8). El panel inferior desplegable en móvil, la medición a 390 px y
axe sobre el asistente quedan para SIM-9; **no se han medido todavía**.
