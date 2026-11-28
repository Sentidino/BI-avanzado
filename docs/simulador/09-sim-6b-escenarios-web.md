# SIM-6b-b: guardar y comparar escenarios en el laboratorio (web)

Segunda mitad de SIM-6b. El motor (SIM-6b-a, `08-sim-6b-escenarios.md`) ya guardaba escenarios y los
comparaba; esta fase pone la interfaz en el laboratorio (`/simulador/[id]/laboratorio`).

- Código: `components/simulador/escenarios-panel.tsx`, `components/simulador/delta.tsx` (extraído del
  laboratorio para reutilizarlo), `lib/simulador-scenarios.ts` (formas, conversión y filas),
  `lib/simulador.ts` (llamadas al motor) y `app/(app)/simulador/[id]/laboratorio/escenarios-actions.ts`.
- Pruebas: `lib/simulador-scenarios.test.ts` (14) y el recorrido de extremo a extremo del simulador.

## Qué hace el usuario

| Quiere | Cómo |
| :--- | :--- |
| Guardar lo que ha probado | Mueve palancas, escribe un nombre (hasta 80 letras) y pulsa «Guardar este escenario». Sin palancas movidas el botón está desactivado y dice por qué. |
| Tres escenarios de golpe | «Crear prudente, base y optimista»: elige el margen de volumen (1 a 50 %, 10 por defecto) y «Crear los tres». |
| Volver a uno | «Abrir»: carga sus palancas en el laboratorio y las cifras de arriba pasan a ser las suyas, recalculadas con el plan de hoy. «Deshacer» lo devuelve. |
| Compararlos | Marca de 2 a 3 y «Comparar escenarios»: columnas lado a lado; la primera marcada es la referencia. |
| Quitar uno | «Borrar» pide confirmación en la propia fila. |

## Reglas que se respetan

- **La web no calcula dinero** (regla 3). Resultado, caja y todas las diferencias de la comparación
  vienen del motor; la pantalla solo les da formato. Las palancas se envían como texto decimal.
- **Vigente o no.** Si el plan cambió después de guardar, el escenario sale con la marca «No vigente»
  (texto e icono, no solo color) y se explica que sus cifras guardadas son de entonces. Abrirlo o
  compararlo lo recalcula siempre con el plan actual, así que ninguna columna enseña cifras viejas
  como de hoy; en la comparación, las columnas guardadas con un plan anterior lo dicen.
- **Quién cambia qué.** Solo el dueño del plan guarda, crea los rápidos y borra; quien ve un plan
  compartido puede abrir y comparar y se le dice. El motor lo exige igualmente (403/404).
- **Sin plan del asistente no hay escenarios.** Un plan sin contenido enseña un aviso con el enlace al
  asistente, porque sin él no hay con qué reproducir un escenario.
- **Errores del motor, tal cual.** Nombre repetido, máximo del plan, margen fuera de rango o palanca
  inválida se enseñan con el mensaje del motor, junto al formulario y como alerta.
- **Lo que no se puede abrir.** Un escenario con una subida de un proveedor concreto o más de una
  subida (el laboratorio solo maneja una general) no se abre para moverlo, pero se puede comparar.
  El laboratorio nunca crea uno así; se contempla por si llega de otra vía.
- **Accesibilidad.** Región con título, estado anunciado (`role="status"`), alertas propias, casillas
  y botones con el nombre del escenario para lectores de pantalla, tabla con `caption` y cabeceras de
  fila y columna, y diferencias con signo, icono y texto («más que la referencia»).

## Decisiones tomadas (por delegación)

1. **Los escenarios guardados viven junto a los resultados**, debajo de «¿Qué ha cambiado?», y no en
   otra pantalla: guardar, abrir y comparar sin perder el contexto del laboratorio.
2. **Abrir un escenario reemplaza las palancas actuales** (con «Deshacer» disponible) en vez de pedir
   confirmación: nada se pierde, y el aviso de salir con palancas sin guardar sigue activo.
3. **La comparación nunca usa el resumen guardado**, solo el recálculo; el resumen guardado se
   enseña solo como «Resultado al guardarlo» en la lista.
4. **No hay renombrar** (como en el motor): se borra y se guarda con otro nombre.

## Verificado

Ver el pull request: tipos, lint, 463 pruebas de la interfaz, compilación y el recorrido de extremo a
extremo, que guarda, rechaza un nombre repetido y un margen fuera de rango, crea los tres rápidos,
compara dos y tres, abre, cancela y confirma un borrado y comprueba que persisten al recargar.
