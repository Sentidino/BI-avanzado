# SIM-8b: aprobar un plan y ver sus desviaciones (web)

Segunda mitad de SIM-8. El motor (SIM-8a, `12-sim-8a-presupuesto.md`) ya congelaba el presupuesto y medía
las desviaciones; esta fase pone la pantalla.

- Código: `app/(app)/simulador/[id]/presupuesto/page.tsx`, `components/simulador/budget-view.tsx`,
  `lib/simulador-budget.ts` (formas, corte y hojas de Excel), `approvePlanAction` en
  `app/(app)/simulador/actions.ts` y `ApprovePlanForm` en `components/simulador/plan-forms.tsx`.
- Pruebas: `lib/simulador-budget.test.ts` (11) y el recorrido de extremo a extremo del simulador.

## Qué hace el usuario

| Quiere | Cómo |
| :--- | :--- |
| Aprobar un plan | En la página del plan, «Aprobar como presupuesto»: casilla de confirmación («se congela…») y botón. Lleva a la pantalla del presupuesto. |
| Saber que está congelado | La página del plan pasa a «Presupuesto aprobado»: quién y cuándo, sin formulario de edición. |
| Ver cómo va frente a lo real | `/simulador/[id]/presupuesto`: tarjetas por bloque, «En pocas palabras», gráfica, cada bloque mes a mes y la previsión actualizada. |
| Cambiar el cierre | «Comparar hasta el cierre de» (solo meses ya terminados). |
| Llevárselo | Excel (resumen, mes a mes, previsión actualizada y notas) y PDF por impresión, con «SIMULACIÓN — NO REAL». |

## Reglas que se respetan

- **La web no calcula dinero** (regla 3). La desviación, su porcentaje, si es favorable, las frases y la
  previsión actualizada son las del motor; la pantalla solo les da formato. Los importes se convierten
  a número únicamente para dibujar la gráfica.
- **El color nunca es lo único**: cada desviación lleva signo, flecha y palabras («A tu favor», «En tu
  contra», «Justo lo presupuestado»); en los costes, bajar es favorable y el aviso lo respeta.
- **Aprobar pide confirmación** explícita porque no se deshace; solo la ve quien puede aprobar (el dueño,
  con empresa de Odoo y contenido). Si falta algo, la página del plan dice qué.
- **Sin meses cerrados** se dice («Todavía no ha terminado ningún mes…») y no se inventa nada; el botón de
  Excel solo sale cuando hay desviaciones que llevarse.
- **Lo que no se compara** (amortizaciones, intereses, impuesto y caja) se escribe en la propia pantalla y
  en el Excel.
- **Un presupuesto aprobado sí se puede borrar**, con un aviso aparte («también su presupuesto congelado
  y sus desviaciones»): sin «desaprobar», borrar y crear otro plan es la única salida.
- Otras personas ven el presupuesto si el plan es compartido; el motor devuelve 404 a quien no lo ve.

## Decisiones tomadas (por delegación)

1. **Una pantalla propia** (`/presupuesto`) y no una pestaña del laboratorio: el presupuesto es del plan
   entero y se consulta cada mes, no se juega con él.
2. **El corte es un selector de meses terminados** (formulario GET, sin JavaScript): la URL se puede
   guardar y compartir.
3. **Una sola gráfica** (resultado de explotación mes a mes, con tabla alternativa) y tablas para el
   resto: los bloques son seis y las tablas se leen mejor que seis gráficas.
4. **El historial del plan** pasa a decir «Aprobado como presupuesto», «Escenario guardado» y «Escenario
   borrado» en lugar del nombre interno de la acción.

## Verificado

Tipos, lint, 505 pruebas de la interfaz y compilación. En el recorrido de extremo a extremo: confirmación
obligatoria, aprobar, pantalla del presupuesto (sin meses cerrados porque el plan de la prueba empieza en
el futuro), plan congelado sin edición ni nueva aprobación, y borrado con su aviso. Las cifras con datos
reales las cubren las pruebas del motor (SIM-8a) y las hojas de Excel, las de `simulador-budget.test.ts`.

## Fuera de esta fase

Que la ayuda con Claude lea las desviaciones; duplicar un plan aprobado para ajustarlo; la medición de
rendimiento y el manual (SIM-9).
