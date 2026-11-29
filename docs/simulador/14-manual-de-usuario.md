# Manual de usuario del Simulador de gestión

Para gerentes y administrativos sin formación financiera. El simulador parte de **tus datos reales de Odoo**,
te deja cambiarlos para comparar decisiones y te explica el efecto con tus propias cifras. **Nunca escribe en
Odoo** y toda pantalla y exportación lleva la etiqueta «SIMULACIÓN — NO REAL». No es una previsión ni un
consejo fiscal.

> Las capturas se generan solas con el recorrido de extremo a extremo
> (`E2E_CAPTURAS=1 pnpm exec playwright test`), así que no se quedan desfasadas respecto a la pantalla.
> Son de una empresa de prueba; en un cliente real salen sus cifras.

## 1. Entrar

Un administrador activa el simulador **usuario a usuario** (Ajustes → Usuarios). En el menú aparece
«Simulador de gestión → Mis planes». Un usuario limitado a su cartera comercial no entra aunque se le active.

![Mis planes](capturas/01-mis-planes.png)

## 2. Crear un plan

«Nuevo plan» pide nombre, empresa y el periodo (año y mes de inicio, hasta 18 meses). El plan es **privado**:
solo lo ves tú hasta que lo compartes.

![Un plan](capturas/02-plan.png)

## 3. Rellenar el plan, paso a paso

El asistente tiene siete pasos, **una pregunta por pantalla**. Cada campo llega relleno con el dato real
(*de Odoo*); si lo cambias pasa a *tuyo* y aparece «volver al dato real». Si no lo sabes, «No lo sé» deja la
sugerencia calculada con tu histórico (*sugerida*). La franja fija de arriba (ventas, resultado y caja
mínima) se actualiza con cada cambio.

![Asistente, paso de ventas](capturas/04-asistente-ventas.png)

Para meter muchos meses de golpe hay una **rejilla mes a mes**: se puede pegar desde Excel, descargar la
plantilla y subirla; si trae errores, se ven por celda antes de guardar nada. Al final, el **resumen** lo
cuenta en lenguaje llano y avisa de incoherencias.

![Resumen](capturas/05-resumen.png)

## 4. El laboratorio: mover palancas

Cada palanca tiene deslizador y casilla numérica, con la marca del valor del plan. El motor recalcula al
momento y sale «¿Qué ha cambiado?», las diferencias frente al plan (con signo, color y flecha), la caja mes
a mes, el resultado de cada mes, la cascada «del plan al escenario» y el tornado «¿qué palanca pesa más?».
«Deshacer» y «Todo al plan» devuelven lo movido.

![Laboratorio](capturas/03-laboratorio.png)

- **Caja mínima en rojo** = hay meses sin caja: es un déficit que habría que financiar; el simulador no
  inventa deuda.
- **Probar un suceso** añade algo puntual (contratar, una inversión, un préstamo).
- Cada gráfica tiene su **tabla** equivalente.

## 5. Guardar y comparar escenarios

«Guardar escenario» deja una versión con nombre (hay botones prudente / base / optimista, que son opciones
tuyas, **no probabilidades**). Se comparan hasta tres a la vez y se ve la diferencia de cada uno con el plan.

![Comparación](capturas/07-comparacion.png)

## 6. Preguntar a Claude

El botón «Preguntar» explica el plan y el escenario: «¿qué ha cambiado y por qué?», «¿qué palanca conviene
probar?». **Claude no calcula**: cada cifra de su respuesta sale del motor y se comprueba antes de
enseñártela; si no puede comprobarla, lo dice. Sin clave de Claude, el resto del módulo funciona igual.

![Preguntar](capturas/08-pregunta.png)

## 7. Llevarte el resultado

**Excel** (resumen, mes a mes, comparación y notas) y **PDF** (imprimir) del escenario o de la comparación,
con la etiqueta de simulación.

## 8. Del plan al presupuesto

Cuando el plan está listo, «Aprobar como presupuesto» lo **congela**: ya no se edita. Pide una confirmación
porque no se deshace.

![Aprobar](capturas/10-aprobar.png)

![Plan congelado](capturas/12-plan-congelado.png)

La pantalla **Presupuesto y desviaciones** compara cada mes terminado con lo real de Odoo: tarjetas por
bloque, frases en lenguaje llano, gráfica, mes a mes y previsión actualizada. «Comparar hasta el cierre de»
elige el mes. Mientras no ha terminado ningún mes dice «Todavía no ha terminado ningún mes…» (como en la
captura; con meses cerrados salen las desviaciones). Si quieres un presupuesto distinto, se borra el plan y
se crea otro.

![Presupuesto](capturas/11-presupuesto.png)

## 9. Ajustes (administración)

Quién tiene simulador, cuántos planes y qué opciones de ayuda con Claude.

![Ajustes del simulador](capturas/09-ajustes.png)

## Qué queda fuera (se dice en pantalla)

IVA, impuesto por tramos, existencias y retenciones. Las amortizaciones, intereses, impuesto y caja no se
comparan en el presupuesto.

## Teclado, lector de pantalla y móvil

Todo se maneja con teclado (Intro avanza en el asistente; flechas y Re Pág / Av Pág en los deslizadores);
las cifras de resultado se anuncian al cambiar; claro y oscuro; en 390 px no hay desplazamiento horizontal.
Esto lo comprueba el recorrido e2e en cada cambio (ver `16-sim-9-lista-de-aceptacion.md`).
