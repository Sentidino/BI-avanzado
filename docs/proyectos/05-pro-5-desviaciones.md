# PRO-5: desviaciones y previsión al cierre de cada proyecto (motor)

Quinta fase del tablero de proyectos. Compara lo previsto con lo real y proyecta cómo va a acabar cada proyecto. Sin pantalla todavía (PRO-6).

- Código: `apps/engine/engine/proyectos/desviaciones.py` y `GET /proyectos/{id}/desviaciones`.
- Pruebas: `tests/test_proyectos_desviaciones.py` (9), con el valor ganado calculado a mano.

## El método: valor ganado, con sus hipótesis a la vista

| Concepto | Qué es | Cómo se calcula |
| :--- | :--- | :--- |
| **Presupuesto de costes** (BAC) | Lo que debería costar el proyecto entero | El coste teórico vigente (PRO-3), propio o derivado de Odoo |
| **Valor ganado** (EV) | Lo que *debería* haber costado el trabajo hecho | BAC × avance de referencia (PRO-4) |
| **Valor planificado** (PV) | Lo que *debería* llevarse gastado a hoy según el plazo | BAC × avance esperado por calendario |
| **Coste real** (AC) | Lo gastado hasta hoy | La economía real (PRO-2) |
| **Índice de coste** | Cuánto avance se obtiene por cada euro gastado | EV / AC. Por debajo de 1, cuesta más de lo previsto |
| **Índice de plazo** | A qué ritmo va frente al calendario | EV / PV. Por debajo de 1, va más lento |
| **Coste previsto al cierre** (EAC) | Cuánto costará acabar | BAC / índice de coste: si lo que falta cuesta lo mismo por unidad de avance que lo hecho |
| **Margen previsto al cierre** | Cómo acabará el margen | Ingresos teóricos − EAC |

**Con un avance menor del 10 % no se proyecta** («aún no estimable»): con tan poco hecho el cociente es ruido. *(Decisión P4.)* Las hipótesis (avance de referencia, proyección con el ritmo actual, plan lineal por calendario) van escritas en cada respuesta.

## Qué devuelve

- **Valor ganado**: todos los conceptos de arriba, más las desviaciones de coste y de plazo en euros (EV − AC y EV − PV).
- **Por tipo de coste** (personal, compras, otros): presupuesto, ganado, real y desviación. **La suma de las desviaciones por tipo es exactamente la desviación de coste total**, así se ve qué partida la explica.
- **Margen**: teórico, real hoy, previsto al cierre y su desviación. Con los mismos ingresos teóricos, la desviación del margen es toda la desviación de coste al cierre (BAC − EAC).
- **Facturación frente a avance**: trabajo hecho (ingresos teóricos × avance) menos lo facturado. Positivo: hay dinero por reclamar. Negativo: se ha facturado por delante del trabajo.
- **Curva S**: mes a mes, coste e ingreso acumulados previstos (reparto lineal entre inicio y fin) y reales. Después de hoy la línea real se corta, no se alarga con ceros.
- **Notas**: lo que no se pudo calcular y por qué.

## Cuando falta algo, no se inventa

| Falta | Qué pasa |
| :--- | :--- |
| Presupuesto de costes | Sin valor ganado; lo dice |
| Avance medible | Sin valor ganado; lo dice |
| Coste real | No se proyecta; lo dice |
| Partidas del presupuesto (por ejemplo, otros gastos) | Se calcula y se avisa de que el coste previsto sale **infravalorado** |
| Proyecto de Odoo (solo cuenta analítica) | Se enseña la economía y la curva, sin avance ni plazo |

## Límites

- La proyección por índice de coste supone un ritmo constante. Un proyecto con costes muy desiguales (mucho al principio, poco al final) la desvía; por eso se enseña junto a las hipótesis y no sola.
- El avance no tiene histórico: la curva real es de coste e ingreso, no de avance. Ver cómo evolucionó el avance necesitaría guardar una foto periódica (idea para más adelante).
- Los pedidos se suman sin convertir de moneda.
