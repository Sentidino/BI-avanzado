# SIM-8a: aprobar un plan como presupuesto y medir las desviaciones (motor)

Primera mitad de SIM-8 (sección 4.6 del diseño); la pantalla es SIM-8b. Un plan con datos de una
empresa de Odoo se **aprueba como presupuesto**: se congela una copia y a partir de ahí cada mes
cerrado se compara con lo real.

- Código: `apps/engine/engine/simulador/presupuesto.py`, migración `0054` (`sim_budgets`), y tres rutas
  en `engine/routers/simulador.py`. `punto_partida.real_by_month` expone la lectura del libro.
- Pruebas: `tests/test_simulador_presupuesto.py` (14, con el libro de prueba del punto de partida) y
  una de aislamiento en `test_simulador_planes.py`.

## Rutas

| Ruta | Para qué |
| :--- | :--- |
| `POST /simulador/planes/{id}/aprobar` | Congela el plan como presupuesto (solo su dueño) |
| `GET /simulador/planes/{id}/presupuesto` | El presupuesto congelado, o `aprobado: false` |
| `GET /simulador/planes/{id}/desviaciones?corte=` | Cada mes cerrado frente al presupuesto, por bloque, con frases y previsión actualizada |

## Qué se congela

El plan **tal como estaba** y lo que **simulaba mes a mes** (`pyg`), todo con importes en texto decimal.
Las desviaciones se miden contra esa copia, no contra el plan ni contra una simulación nueva: un
presupuesto aprobado no cambia de cifras aunque cambie la versión del modelo, y una prueba lo fija
(cambiar lo real no mueve el presupuesto). El plan pasa a `presupuesto`: su contenido y sus datos ya no
se pueden editar (esa regla ya existía desde SIM-1).

## Quién y cuándo se aprueba

- **Solo el dueño** aprueba (403 para otros usuarios que ven el plan compartido). Quien ve el plan ve
  su presupuesto y sus desviaciones; quien no lo ve, o desde otro cliente, recibe **404**. Las tres rutas
  están en el registro de aislamiento de 08a.
- El plan tiene que **tener contenido** y **partir de una empresa de Odoo**: un plan hecho desde cero
  no tiene datos reales con los que compararse y se rechaza con ese motivo.
- **Un periodo, un presupuesto por empresa**: si otro presupuesto de la misma empresa se solapa en
  meses, no se aprueba (409). No se nombra el otro plan, que puede ser privado.
- No se aprueba dos veces (409).

## Desviaciones

Se comparan los **cuatro bloques que recoge el simulador** (ventas, coste de ventas, personal y
gastos) y los **dos que salen de ellos** (margen bruto y resultado de explotación antes de
amortizaciones). Por cada mes cerrado y en el acumulado: presupuesto, real, desviación (real menos
presupuesto), desviación en % y si es **favorable** (más ventas o margen es favorable; más coste, no).

- **Lo real es lo del libro publicado**, leído con la misma función que construye el punto de partida,
  que cuadra con el informe de Pérdidas y Ganancias. Una prueba compara los acumulados reales con el
  cuadre del punto de partida y con el libro, al céntimo.
- **Mes cerrado**: el que termina en o antes del corte (por defecto, el último día del mes anterior; no
  puede ser futuro ni caer a mitad de mes). Si ningún mes ha terminado, `sin_datos: true` con el motivo
  y sin cifras inventadas.
- **Un mes cerrado sin ningún apunte** se enseña como cero y **se avisa** («Odoo no tiene apuntes
  publicados de …»): puede que el mes no esté cerrado o falte sincronizar.
- **Lo que no se compara** se dice en la respuesta: amortizaciones, intereses, impuesto y caja, porque su
  real no se lee del libro con la misma regla que el plan.

### Frases en lenguaje llano

El motor las escribe con `Decimal` y formato español (`7.200,00 €`, `23,1 %`), una por bloque y el mes
que más se desvió, por ejemplo: «Personal: llevas 24.000,00 € y el presupuesto era 31.200,00 €:
7.200,00 € por debajo (23,1 %), a tu favor.». Así la pantalla y la ayuda con Claude no calculan ni
redactan cifras por su cuenta (regla 3).

### Previsión actualizada

**Lo real hasta el último mes cerrado y el presupuesto para el resto**, mes a mes, con los totales del
presupuesto, de la previsión y su diferencia. Con las cifras de la prueba y tres meses cerrados: 3.400 +
3.400 + 3.100 + 9 × 2.900 = 36.000 frente a 34.800 presupuestados (+1.200). Llega hasta el resultado de
explotación antes de amortizaciones, y lo dice.

## Decisiones tomadas (por delegación)

1. **Hace falta una empresa de Odoo** para aprobar: sin datos reales no hay desviaciones que medir.
2. **Un presupuesto por periodo y empresa**, para que «contra cuál se mide» tenga una sola respuesta.
3. **No hay «desaprobar»** ni editar un presupuesto: el diseño dice que se congela. Cambiar de idea es crear
   otro plan (borrar el plan borra su presupuesto). Duplicar un plan queda para más adelante.
4. **Las desviaciones se calculan al pedirlas** y no se guardan: el real cambia con cada sincronización y
   el presupuesto congelado no.
5. **Hasta el resultado de explotación**: lo que cuadra al céntimo con el libro. Caja, impuesto y
   financiación reales necesitarían saldos bancarios y declaraciones, y no se prometen.

## Fuera de esta fase

La pantalla (aprobar con confirmación, el aviso de plan congelado, la tabla de desviaciones con su gráfica,
la previsión y la exportación) es **SIM-8b**. Que la ayuda con Claude lea las desviaciones se puede añadir
después como un tipo más de la herramienta `simulador`.
