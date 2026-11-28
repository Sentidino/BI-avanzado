# Análisis financiero: guía de Xerppa 2026

**Fuente.** «Análisis financiero para entender qué mueve tu negocio», Xerppa for Finance, edición 2026.
102 páginas, 10 capítulos, una lista de comprobaciones y un anexo. Leído entero (cuatro PDF) el
28/11/2026.

**Quién es.** Xerppa vende «Xerppa for Finance»: un modelo de datos financiero común sobre Power BI y
Power Apps, más «Xerppa Finance Agent», un agente de IA dentro de Microsoft 365 Copilot. Se dirige a
direcciones financieras, controllers y equipos de FP&A de grupos medianos. **Es competencia directa**
de Sentidiño BI, con otra pila (Microsoft) y otro cliente tipo (grupos con varias sociedades).

**Cómo leer este documento.** Las ideas están resumidas con nuestras palabras. No copiamos sus textos,
sus cifras ni su marca. Las fórmulas son estándar de análisis financiero.

---

## 1. La tesis del libro, en una frase

El problema de una dirección financiera rara vez es la falta de datos: es **relacionarlos a tiempo**.
Cada capítulo sigue la misma pauta: una pregunta de negocio, el indicador que la mide, la
profundización hasta la partida, la cuenta y el apunte, y al final **qué falta verificar** y **qué
decisión se abre**. El dashboard es el punto de partida, no el final.

Esa pauta es exactamente la nuestra (filtro cruzado, profundización, hallazgos con evidencia). La
diferencia está en las piezas que ellos tienen y nosotros no (sección 4).

## 2. Resumen por capítulo

### 01 · Ratios: de medir a diagnosticar
- **Pirámide de indicadores.** ROE arriba, después margen, rotación y apalancamiento, después las
  partidas y al final los apuntes. Se mira de arriba abajo y se baja solo por la rama que explica la
  desviación («control por excepción»).
- **Ratios que usan**, cada uno con la pregunta que responde:
  - Rentabilidad: margen neto (beneficio neto / ingresos), **ROE** (beneficio neto / patrimonio neto)
    y **ROCE** (EBIT / capital empleado, con capital empleado = patrimonio neto + deuda a largo).
  - Eficiencia: rotación de inventario, **periodo medio de maduración** (económico = días de
    existencias + días de cobro; financiero = económico − días de pago) y rotación de activos.
  - Liquidez: liquidez corriente y **prueba ácida** (sin existencias).
  - Solvencia: endeudamiento (pasivo / activo) y **cobertura de intereses** (EBIT / gasto financiero).
- **Cinco técnicas de lectura:** tendencia, sector, ratios cruzados, contexto y herramienta.
- **Árbol DuPont** en dos tramos:
  `ROCE = EBIT/Ventas × Rotación del activo` y
  `ROE = (ROCE + (ROCE − coste de la deuda) × Deuda/Patrimonio) × efecto fiscal`.
  La vista enseña cada caja con el valor actual y el del año anterior.
- **Descomposición de la variación del ROE** en efectos (margen, rotación, apalancamiento, redondeo)
  dibujada como cascada: «el ROE cae 4 puntos y el margen explica más que todo».
- Lección útil: dos vistas que **no cuadran** entre sí (ingresos de DuPont frente a la cuenta de
  resultados) obligan a saber qué incluye cada magnitud. Nuestro cuadre al céntimo es una ventaja
  frente a eso.

### 02 · Cuenta de resultados: qué mueve la rentabilidad
- **Lectura horizontal** (qué ha cambiado) y **vertical** (cuánto pesa sobre ventas), a la vez:
  importa lo que cambia mucho **y** pesa mucho.
- Una sola tabla con todas las referencias en columnas: **periodo actual y peso, presupuesto y
  desviación, forecast y desviación, año anterior y variación** (CP · % · BDG · GAP · FCST · GAP FCST ·
  LY · YoY).
- **Cascada de la variación del resultado**, partida a partida, del año anterior al actual.
- La misma desviación cambia de tamaño según la referencia (frente al año anterior o frente al
  forecast).
- Profundización **partida → cuenta → subcuenta → apuntes** (libro mayor).
- **«Localizar una variación no prueba su causa»**: la contabilidad dice dónde, no por qué.
- **Cuatro frases para un comité**: qué ha cambiado, qué lo explica, qué falta verificar y qué
  decisión se abre.

### 03 · Balance: la estructura detrás del resultado
- El balance leído en **movimiento** (actual, peso, año anterior, variación), no como foto.
- Liquidez: **mismo síntoma, causas distintas**. O es de funcionamiento (cobros, stock, pagos) o de
  planteamiento (estructura de deuda y capital). La posición de caja dice la urgencia, no la causa.
- **NOF frente a fondo de maniobra.** Las NOF dicen cuánto necesita la actividad; el fondo de
  maniobra, cuánto se cubre con financiación permanente. Si las NOF crecen más, la diferencia acaba
  en deuda a corto o en tensión de tesorería. **Vender más puede empeorar la liquidez.**
- Siete palancas de gestión del balance, cada una etiquetada como de funcionamiento o de
  planteamiento.
- Investigación con el agente: circulante → periodo medio de cobro → **concentración por cliente**
  → **antigüedad del saldo por factura**, distinguiendo **antigüedad** de **vencimiento**, y saldos
  sin cliente asignado o asientos de apertura antiguos.

### 04 · Flujos de caja: si hay beneficio, ¿por qué no hay caja?
- Tres flujos: **operativo, inversión y financiación**. El signo de la variación no explica nada
  hasta separarlos.
- Inversión de **mantenimiento** frente a **crecimiento**.
- El ciclo cobrar–almacenar–pagar se mide en días; la necesidad que genera, en euros (NOF). Mejorar
  cobros y pagos **no sustituye al margen**.
- Indicadores del estado de flujos: caja / beneficio neto, caja / deuda, apalancamiento financiero.
- El agente identifica el **motor** del flujo operativo y su **contrapeso**, y pregunta si lo que
  genera la caja **se repetirá**.

### 05 · Presupuesto y forecast
- El presupuesto es una **referencia razonada**: objetivos → estrategia → hipótesis → cifras. Cada
  área aporta una hipótesis trazable (comercial: volumen y precio; personas: plantilla; finanzas:
  plazos…).
- **Tres referencias que no son lo mismo:** presupuesto (fijo, aprobado), realidad (contable) y
  forecast (se actualiza; *rolling forecast*). Toda desviación dice **frente a qué**.
- Técnicas: **escenarios** (optimista, base, conservador), **sensibilidad** (precio, volumen, coste de
  compra, plantilla, plazo de cobro), benchmarking y herramienta para construir, contrastar y
  actualizar.
- Como mínimo **dos presupuestos enlazados**: explotación y tesorería (no coinciden ni en importe ni
  en calendario).
- **Fiabilidad del forecast**: porcentaje de acierto del previsto frente al real, mes a mes, más una
  desviación ponderada.
- **Plan de negocio a varios años** con cuenta de resultados, balance y flujos.
- El agente lista desviaciones frente al presupuesto y termina en **hipótesis a revisar con
  prioridad y acción sugerida**. Cuidado con lo **no presupuestado** y lo **aún no contabilizado**
  (por ejemplo, el impuesto).

### 06 · Control operativo
- **Actividad de referencia**: dividir cada partida por el inductor del negocio (noches en un hotel,
  kilos en agricultura, horas en consultoría, viajes o kilómetros en transporte). El importe
  absoluto puede señalar la unidad equivocada.
- **Cuenta de resultados analítica** por centro, línea o unidad (coste directo, coste completo,
  ABC). Vale lo que valgan sus criterios de reparto.
- Apalancamiento operativo y **punto de equilibrio**.
- Secuencia para investigar: detectar → partida → actividad de referencia → precio/volumen → reparto
  por empresa o línea → contrastar hipótesis.
- **Ajustes extracontables trazados** (periodificaciones, reclasificaciones) que reordenan sin
  alterar el total.
- Una **media de grupo esconde movimientos opuestos**: bajar a empresa, mes y subcuenta. Una
  «mejora» puede ser una reclasificación o un cese, no eficiencia.

### 07 · Inversiones
- Tres criterios combinados: **rentabilidad, liquidez y riesgo**.
- Cuatro métodos: **VAN, TIR, periodo de recuperación e índice de rentabilidad**, con lo que responde
  y lo que no responde cada uno.
- Del **presupuesto de CAPEX** al seguimiento: comparar el rendimiento real con la hipótesis que
  justificó la inversión y decidir si continuar, reasignar o desinvertir.
- Cuadro de **origen y aplicación de fondos** mes a mes.

### 08 · Análisis integral
- **Modelo de tres estados** (resultado, balance y flujos) más contexto, escenarios y análisis
  cualitativo.
- Una misma pregunta atraviesa todas las capas: «¿podemos crecer un 20 %?» exige margen, NOF, caja y
  financiación.
- **Consolidación**: estructura del grupo (participaciones directas e indirectas, diagrama) y
  eliminación de operaciones entre sociedades.

### 09 · Datos, automatización e IA
- La IA no arregla una base desordenada: primero un modelo de datos común, después el BI, después la
  conversación.
- Comportamientos del agente que destacan: **pregunta antes de responder** (qué presupuesto, qué
  empresa, qué periodo), **declara el alcance** antes de las cifras, **dice qué no existe** en lugar de
  inventarlo y **propone el siguiente paso**.
- Reconocen que **algunas frases del agente no cuadraban** con sus propias tablas («menos de la
  mitad» que era un 54 %) y que las quitaron a mano antes de publicar.

### 10 · Casos y comprobaciones finales
- Agricultura (coste por hectárea y por kilo), cadena hotelera (de no tener presupuesto a escenarios
  que se revisan) y distribuidora B2B (crecer sin quedarse sin caja: alertas de vencimiento, límites
  de crédito, proyección de tesorería).
- Doce preguntas de autodiagnóstico agrupadas en rentabilidad, balance y caja, presupuesto y
  operación, e inversión y grupo.

### Cómo están hechas sus demos (importante para nosotros)
- **Un único grupo ficticio** de tres sociedades que reaparece en todo el libro, con historias
  coherentes entre capítulos (el problema de personal, los deudores que crecen, la mejora de
  aprovisionamientos que resulta ser una reclasificación).
- **Tres etiquetas visibles** en cada pantalla: «DATOS DEMO», «CONVERSACIÓN REAL» (agente sobre datos
  demo, cifras comprobadas) y «EJEMPLO ILUSTRATIVO».
- Cada demo termina en una **checklist «para llevar»** y en la **siguiente pregunta**, que encadena
  con el capítulo siguiente.

---

## 3. Qué tenemos ya (comprobado en el código el 28/11/2026)

| Idea del libro | En Sentidiño BI | Dónde |
| :--- | :--- | :--- |
| Cascada del resultado partida a partida | Sí | Informe de Pérdidas y Ganancias (`lib/pnl.ts`) |
| Profundización partida → cuenta → apunte | Sí | P&G y `POST /query` |
| Fondo de maniobra, periodos medios de cobro y pago, rotación de inventario, conversión en caja | Sí | Catálogo de métricas (`packages/catalog/metricas.yaml`) |
| Flujo operativo, inversión, financiación y flujo libre | Sí, con proyección y simulador | Informe de flujo de caja libre (`docs/flujo-de-caja-libre.md`) |
| Previsión estadística con intervalos y precisión medida (WAPE) | Sí | Previsiones (`docs/previsiones.md`) |
| Tesorería a 13 semanas | Sí | Previsiones |
| Escenarios, sensibilidad de 1 o 2 variables y tornado, CAPEX y préstamos | Sí, sobre una base congelada que cuadra | BI+ escenarios (06a–06d) |
| Precio/volumen/mezcla, punto de equilibrio, rentabilidad por producto y cliente | Sí | BI+ diagnóstico (04a–04d) |
| Pendiente por antigüedad y concentración de clientes | Sí | Informe del cliente (CLI-2) y métrica `concentracion_clientes` |
| Fiabilidad de una previsión frente a lo ocurrido | Sí, pero solo del CRM | `crm/informes/fiabilidad` |
| Hallazgos con evidencia, responsable y vencimiento | Sí, más estricto que el suyo | BI+ auditoría (03a–03d) |
| IA que no inventa cifras y verifica antes de enseñar | Sí, **en código** (no a mano como ellos) | Asistente y narrativa verificada (07c) |
| Copia de la analítica de Odoo | Sí, se sincroniza (`account.analytic.*`) | `engine/sync/spec.py` |

**Ventajas frente a Xerppa que conviene contar en la demo:**
1. **El cuadre al céntimo** entre Odoo y la app. Ellos enseñan dos vistas suyas que no cuadran.
2. **La verificación de cifras de la IA está automatizada.** Ellos admiten que revisaron a mano cada
   frase del agente y quitaron las que no cuadraban.
3. **Odoo de forma nativa y sin licencias de Microsoft** (sin Power BI ni Copilot).
4. **Auditoría contable y fiscal** (hallazgos, IVA, retenciones, sociedades), que el libro no toca.

## 4. Qué nos falta

| Hueco | Por qué importa | Esfuerzo |
| :--- | :--- | :--- |
| **ROE, ROCE, liquidez, prueba ácida, endeudamiento, cobertura de intereses** | Es el primer nivel de la pirámide y lo primero que pregunta un director financiero | Bajo: el balance ya está clasificado (`lineas.yaml`) |
| **Árbol DuPont con su cascada de efectos** | La pieza más vistosa del libro para una demo | Medio |
| **Presupuesto** (no hay tabla ni carga) | Sin presupuesto no hay desviaciones ni triple referencia | Medio-alto |
| **Tabla con todas las referencias en columnas** (actual, peso, presupuesto, forecast, año anterior) | Es su vista estrella de la cuenta de resultados | Medio, depende del presupuesto |
| **Fiabilidad del forecast financiero** (no solo el del CRM) | «¿Cuánto acertamos?» da confianza en las previsiones | Bajo: ya guardamos las previsiones y tenemos el real |
| **NOF frente a fondo de maniobra**, juntos y con su evolución | Explica «vendo más y tengo menos caja» | Bajo |
| **Antigüedad frente a vencimiento** de la deuda de clientes | Distinción que ellos subrayan; pide la fecha de vencimiento (`date_maturity`, que ya copiamos) | Bajo |
| **Indicadores por actividad de referencia** (coste por kilo, por noche, por hora) | Diferencia entre ineficiencia y otra actividad; muy vendible por sector | Medio: requiere un dato operativo por cliente |
| **Cuenta analítica** por centro o línea | Ya copiamos la analítica de Odoo, pero no la enseñamos | Medio |
| **Consolidación de grupo** (participaciones y eliminaciones entre sociedades) | Su cliente tipo es un grupo | Alto; solo si el mercado lo pide |
| **Cuadro de origen y aplicación de fondos** | Complementa los tres flujos | Bajo-medio |
| **Seguimiento de CAPEX frente a lo presupuestado** | Cierra el ciclo de la inversión | Medio, depende del presupuesto |
| **Modo demo** con un grupo ficticio y una historia | Para vender | Medio (sección 5) |

## 5. Propuestas para demos interactivas de previsiones y tableros de KPIs

Ordenadas por impacto en una demo frente a esfuerzo. Todas cumplen las reglas de `CLAUDE.md`: el
motor calcula con `Decimal`, el navegador solo pinta y la IA elige métricas, nunca calcula.

### P1 · Modo demo con un grupo ficticio y una historia (prioridad alta)
- Un despliegue «demo» propio, con su base de datos, alimentado desde el **Odoo simulado** que ya
  usamos en las pruebas (`apps/engine/tests/support/fake_odoo.py`, fábrica de casos fiscales). Nunca
  datos de un cliente real.
- **Una empresa ficticia con cuatro o cinco historias** que se descubren navegando, como hace el
  libro: personal que se dispara, clientes que crecen y consumen la caja, una «mejora» de margen que
  resulta ser una reclasificación, una inversión que no rinde lo previsto y un presupuesto que se
  desvía.
- **Etiqueta «DATOS DEMO»** fija en la cabecera de todas las pantallas, y en cada exportación.
- Un **recorrido guiado** opcional (paso 1 de 6) que lleva de un KPI a la causa y termina en «qué
  falta verificar» y «qué decisión se abre».
- Decisión de negocio pendiente: qué sector usar en la demo (propuesta: distribución B2B, porque
  enseña circulante, NOF y concentración de clientes, que es donde más duele en una pyme con Odoo).

### P2 · Tablero de ratios con árbol DuPont interactivo (prioridad alta)
- Nuevas métricas del catálogo: `roe`, `roce`, `capital_empleado`, `liquidez_corriente`,
  `prueba_acida`, `endeudamiento`, `cobertura_intereses`, `periodo_maduracion_economico`,
  `periodo_maduracion_financiero`, `rotacion_activo`. Cada una con su definición escrita (el libro
  avisa de que hay varias definiciones de capital empleado: fijamos una y la decimos en pantalla).
- **Árbol DuPont** como gráfica de nodos (ECharts *tree*), cada caja con valor actual, año anterior y
  variación. Al pulsar una caja se baja a sus partidas (el filtro cruzado que ya tenemos).
- **Cascada de efectos** que explica la variación del ROE (margen, rotación, apalancamiento, efecto
  fiscal). La descomposición la calcula el motor con un método fijo y documentado, y la suma cuadra
  con la variación total.
- Comparación **por empresa** y en el tiempo; sin «semáforos» con umbrales fijos (el libro insiste en
  comparar con tendencia, sector y contexto).

### P3 · Presupuesto, forecast y real: la triple referencia (prioridad alta, la más grande)
- Tabla `budgets` (versión, nombre, ejercicio, tipo: presupuesto, forecast o plan) y `budget_lines`
  (cuenta o línea, mes, importe `NUMERIC`), con `tenant_id`.
- **Carga**: plantilla Excel descargable y subida validada. Hay que comprobar en la documentación
  vigente de Odoo si leer los presupuestos de Odoo (`account.budget`, que en algunas versiones es de
  Enterprise) aporta algo; si existe, se lee en solo lectura.
- **Forecast desde la app**: «forecast = real hasta el último cierre + previsión estadística o
  escenario para el resto», guardado como versión. Así el *rolling forecast* sale solo de lo que ya
  tenemos (Previsiones y Escenarios).
- **Vista de cuenta de resultados con columnas** actual · peso · presupuesto · desviación · forecast
  · desviación · año anterior · variación, con un selector de «frente a qué».
- **Cascada de desviaciones** frente a la referencia elegida.
- **Fiabilidad del forecast** mes a mes (reutiliza el cálculo de fiabilidad del CRM).
- El asistente aprende a decir **qué presupuesto, empresa y periodo** usa antes de responder, y a
  decir **«no hay presupuesto de 2027»** en lugar de inventarlo (ya lo hace con los datos que no
  existen; hay que extenderlo).

### P4 · Demo de previsión «¿podemos crecer un 20 %?» (prioridad media-alta)
- Sobre el modelo de escenarios que ya cuadra resultado, balance y caja: un **deslizador de
  crecimiento de ventas** y otro de **días de cobro** que muestran a la vez el margen, las **NOF**,
  el **fondo de maniobra**, la caja y la **financiación que haría falta**.
- Es la pregunta que el libro usa para explicar el modelo de tres estados, y nosotros ya tenemos el
  motor que la contesta. Solo falta la pantalla de demo y las métricas NOF/FM en la salida del
  escenario.

### P5 · Tablero de circulante: NOF, fondo de maniobra y cobro (prioridad media)
- NOF y fondo de maniobra en la misma gráfica, con su evolución mensual y la diferencia sombreada
  (la «tensión»).
- Profundización: periodo medio de cobro → **concentración por cliente** → **antigüedad** y
  **vencimiento** por factura (`date_maturity` ya se copia). Avisos de saldos sin cliente y de
  asientos de apertura antiguos.
- Encaja con las tareas PAG-1 a PAG-4 (pagos y conciliaciones) y con CLI-3 (riesgo de cobro).

### P6 · Indicadores por actividad de referencia (prioridad media, muy vendible por sector)
- El cliente elige su inductor (kilos, noches, horas, pedidos, kilómetros) y la fuente: un campo de
  Odoo (cantidades de ventas o de stock) o una carga mensual.
- El motor divide las partidas por el inductor y lo enseña por empresa, centro y mes. Las plantillas
  por sector (fase 8c) traen el inductor sugerido.

### P7 · Cuenta analítica y origen y aplicación de fondos (prioridad media-baja)
- Cuenta de resultados por cuenta analítica de Odoo (los datos ya están copiados).
- Cuadro de origen y aplicación de fondos mensual, sacado del balance que ya clasificamos.

### P8 · Inversiones: VAN, TIR, recuperación e índice, con seguimiento (ya planificado)
- Encaja con la tarea **06e** (VAN, TIR y DSCR): añadir el **periodo de recuperación** y el **índice
  de rentabilidad**, con lo que responde y lo que no responde cada método.
- Seguimiento: la hipótesis que justificó la inversión (por ejemplo, 30.000 € al año) frente a lo
  real, con aviso cuando se separa.

### Ideas de presentación que conviene copiar (sin copiar el diseño)
- Cada pantalla de análisis termina en **«qué falta verificar»** y **«qué decisión se abre»**: lo
  hacemos en hallazgos; llevarlo a los tableros de KPIs.
- Titulares que dan la conclusión con la cifra («El ROE cae 4 puntos; el margen explica casi todo»),
  generados por la narrativa verificada, nunca escritos a mano con cifras.
- Una **checklist «para llevar»** por tablero, que en nuestro caso puede convertirse en acciones del
  plan de mejora con un clic.

## 6. Decisiones de negocio pendientes antes de construir

1. **Sector y empresa de la demo** (propuesta: distribución B2B).
2. **Fuente del presupuesto**: carga en Excel, Odoo o las dos.
3. **Definición de capital empleado** para el ROCE (propuesta: patrimonio neto + deuda financiera a
   largo, la del libro, dicha en pantalla).
4. **Consolidación de grupo**: ¿la piden nuestros clientes? Si no, queda fuera.
5. **Referencias de sector** (benchmarking): de dónde saldrían (por ejemplo, datos agregados del
   Banco de España por CNAE) y si se pueden usar.

## 7. Orden propuesto

1. P2 (ratios y DuPont) y P1 (modo demo): con ellas ya hay una demo de tablero de KPIs que impresiona.
2. P4 (crecer un 20 %): demo de previsión sobre lo que ya existe.
3. P3 (presupuesto y triple referencia): la pieza grande, que desbloquea desviaciones, CAPEX
   presupuestado y fiabilidad.
4. P5, P6, P7 y P8 según lo que pidan los clientes.
