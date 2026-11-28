# SIM-7a: exportar el escenario y la comparación a Excel y PDF

Primera mitad de SIM-7 (la segunda, la ayuda con Claude, es SIM-7b). Decisión S9 del diseño: Excel y
PDF desde la primera versión, con la etiqueta **«SIMULACIÓN — NO REAL»**.

- Código: `lib/simulador-export.ts` (qué hojas y filas salen), `lib/simulador-xlsx.ts` (el libro con
  varias hojas), `components/simulador/export-buttons.tsx` (botones) y los cambios de impresión del
  laboratorio y de la comparación.
- Pruebas: `lib/simulador-export.test.ts` (10, incluida la relectura del Excel) y el recorrido de
  extremo a extremo del simulador.

## Qué se exporta

| Desde | Excel (hojas) | PDF |
| :--- | :--- | :--- |
| Laboratorio (plan frente a escenario) | **Resumen** (ventas, resultado, variación, caja mínima, caja final, meses sin caja), **Mes a mes**, **Qué explica la diferencia** (efecto de cada palanca), **Palancas** (lo movido y cada suceso) y **Notas** (avisos y límites) | La página, con cabecera y sin controles |
| Comparación de 2 a 3 escenarios | **Comparación** (una columna por escenario y la referencia marcada), **Escenarios** (qué se movió, meses sin caja, si el plan cambió después de guardar) y **Notas** | La página entera |

El nombre del archivo es `simulador-<plan>-<escenario|comparacion>-<fecha>.xlsx`, sin tildes.

## Reglas que se respetan

- **La web no calcula dinero** (regla 3). Cada importe, diferencia y porcentaje es el que devolvió el
  motor y se ve en pantalla; el Excel solo los ordena en filas. Una prueba lo fija: si el motor dice
  −1,50 de diferencia de caja, sale −1,50 aunque la resta de las dos cifras diera otra cosa.
- **La etiqueta va en todas partes.** En la primera fila de cada hoja, en las propiedades del
  archivo, en la cabecera del PDF y, repetida en cada página impresa, abajo.
- **Lo que se ve es lo que sale.** Mientras el motor recalcula tras mover una palanca, los botones
  de exportar están desactivados (con el motivo en su título): no se puede sacar un archivo con cifras
  de unas palancas y la lista de palancas de otras.
- **Cifras de verdad en Excel.** Los importes son celdas numéricas (se pueden sumar), con dos
  decimales; los nombres de escenario se guardan como texto aunque empiecen por `=`.
- **PDF por impresión.** Igual que el resto de la aplicación (`PrintButton`): el diálogo del
  navegador, en claro. Al imprimir salen la etiqueta, el plan, el periodo, el escenario abierto (si lo
  hay), la fecha de impresión y las palancas movidas; los sliders, formularios y botones no.
- **Notas con los límites**: el simulador no recoge IVA, impuesto por tramos, existencias ni
  retenciones, y se dice en el archivo.

## Decisiones tomadas (por delegación)

1. **Las hojas se construyen en el navegador** con lo que hay en pantalla (como el resto de exportaciones de
   la aplicación), y no con una ruta nueva en el servidor: no hay segunda fuente de cifras que pueda
   discrepar de la pantalla.
2. **PDF por impresión** y no con una librería de PDF: mismo comportamiento y tema que las demás
   pantallas, sin dependencias nuevas.
3. **El Excel de un escenario abierto lleva su nombre** en la cabecera de la columna; si después se mueve
   una palanca, vuelve a llamarse «Escenario», porque ya no es el guardado.

## Fuera de esta fase

La ayuda con Claude en el módulo (SIM-7b). Exportar el plan sin escenario (el plan es la columna
«Plan» de estos archivos) y el paso del plan a presupuesto (SIM-8).
