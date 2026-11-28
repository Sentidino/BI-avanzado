# SIM-6b-a: escenarios guardados y comparación (motor)

Primera mitad de SIM-6b. En el laboratorio (SIM-6) las palancas se perdían al salir. Con esta fase un
escenario se **guarda con un nombre** sobre un plan y se pueden **comparar hasta tres** en columnas. La
interfaz (guardar, lista, comparar y los tres botones rápidos) es **SIM-6b-b**, la siguiente.

- Código: `apps/engine/engine/simulador/escenarios.py`; migración `0053` (`sim_scenarios`).
- Pruebas: `tests/test_simulador_escenarios.py` (13) y una de aislamiento en `test_simulador_planes.py`.

## Rutas

| Ruta | Para qué |
| :--- | :--- |
| `GET /simulador/planes/{id}/escenarios` | Lista, cada uno con si sigue **vigente**, y el máximo del plan |
| `POST /simulador/planes/{id}/escenarios` | Guarda uno (nombre y palancas) |
| `POST /simulador/planes/{id}/escenarios/rapidos` | Crea **prudente**, **base** y **optimista** con un margen de volumen |
| `GET /simulador/escenarios/{id}` | Uno, con sus palancas y su resultado de cuando se guardó |
| `POST /simulador/escenarios/{id}/borrar` | Lo borra |
| `GET /simulador/comparar?ref=&ref=&ref=` | De 2 a 3 del mismo plan, frente al primero |

## Reglas

- **Quién ve y quién cambia**: igual que el plan. Lo ve su dueño y, si el plan está compartido, los
  demás usuarios del simulador **solo para leerlo**; guardar, crear los rápidos y borrar son del dueño
  (403 para los demás). Para quien no lo ve, o desde otro cliente, **no existe (404)**. Las cinco rutas
  con identificador están en el registro de aislamiento de 08a y su prueba ataca con otro cliente
  real, también la comparación, y comprueba que lo del primero queda intacto.
- **Guardar un escenario no cambia el plan**: no sube su revisión. Cada alta y cada baja quedan en el
  historial del plan.
- **Validación completa**: las palancas se validan enteras con el modelo del simulador y se **simulan
  al guardar**, así que no se guarda uno que no se pueda calcular. Un decimal flotante, un porcentaje
  fuera de rango, un campo que no existe o un suceso que se refiere a una línea inexistente se
  rechazan con su mensaje y no se guarda nada.
- **Nombre**: obligatorio, hasta 80 letras, sin repetirse dentro de un plan (sin distinguir mayúsculas).
- **Máximo por plan**: el de Ajustes → Simulador (20 por defecto). Los tres rápidos exigen tres huecos
  y, si no caben, no se crea ninguno a medias.
- Exige que el plan **tenga contenido** (el del asistente): sin él no hay con qué reproducir el escenario.

## Vigente o no

Al guardar se anota la **huella** de las entradas (plan, palancas y versión del modelo). Si el plan
cambia después, el escenario sigue ahí pero se marca **no vigente**: sus cifras guardadas
(`resultado_guardado`) son las de entonces, no las de hoy.

## Comparar

De **2 a 3 escenarios del mismo plan**. **Siempre se recalculan con el plan actual**, así que ninguna
columna enseña cifras viejas como si fueran de hoy (cada una dice si está vigente). Las **diferencias
frente al primero** las calcula el motor con `Decimal` (ventas, resultado en euros y en %, caja mínima
y caja final). Ejemplo, con las cifras de la prueba: subida de precios del 10 % = 35.100,00 de
resultado; volumen −10 % = 20.700,00; diferencia −14.400,00 (−41,03 %) y −24.000,00 de ventas.

## Botones rápidos

`prudente` (volumen menos el margen), `base` (sin tocar nada) y `optimista` (más el margen); el margen
lo elige el usuario entre el 1 % y el 50 %. Con un margen del 10 % sobre el plan de la prueba dan
20.700,00, 26.100,00 y 31.500,00 de resultado. Si ya hay escenarios con esos nombres se dice, sin
pisar nada.

## Decisiones tomadas (por delegación)

1. **El resumen guardado es solo histórico**; las comparaciones se recalculan. Así nunca se compara
   con una cifra vieja.
2. **Las palancas se guardan como JSON con importes y porcentajes en texto decimal**, validado entero
   por el modelo: la misma forma que el contenido del plan (sigue pendiente de confirmar frente a
   `NUMERIC`, ver SIM-4a).
3. **Escenarios en planes aprobados como presupuesto**: se permiten, porque son simulaciones y no
   cambian el plan.
4. **No hay renombrar**: se borra y se guarda con otro nombre (el nombre queda libre).

## Fuera de esta fase

La interfaz (guardar, lista, abrir un escenario en el laboratorio, comparar en columnas y los tres
botones) es SIM-6b-b.
