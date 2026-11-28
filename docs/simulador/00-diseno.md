# Simulador de gestión: presupuestos y previsiones sobre los datos de la empresa

Diseño del módulo nuevo. Estado: **aprobado para construir** (28/11/2026): S1–S7 por delegación, S8–S9 confirmadas por Sentidiño y sin maqueta previa (foco en la mejor UI y UX con los recursos de la app). Nada de esto está construido todavía.

## 1. Para qué sirve

Un gerente o un administrativo **sin formación financiera** quiere responder preguntas como:

- «Si subo los precios un 5 % y pierdo algún cliente, ¿gano más o menos?»
- «¿Me puedo permitir contratar a dos personas en septiembre?»
- «Mi proveedor principal sube un 8 %. ¿Cuánto me cuesta y cuándo me quedo sin caja?»
- «¿Qué ventas necesito para no perder dinero?»

El módulo parte de **sus propios datos reales** (lo que ya copiamos de Odoo) y le deja **variarlos** para
comparar opciones de gestión. No es un recorrido de demostración de la app ni usa empresas inventadas.
Cuando hablamos de «demostración», es la de **demostrarse a uno mismo, o al banco o a un socio, qué
pasaría** con cada decisión.

Para alguien que no domina las finanzas, el módulo:

1. **Le enseña sus cifras de partida** en lenguaje llano: «el último año vendiste 1.240.000 €; de cada
   100 € que vendes, 62 € se van en compras a proveedores…».
2. **Le pide solo lo que no sabemos**, paso a paso y con ejemplos: lo que espera vender, a quién va a
   contratar, qué gastos nuevos tendrá. Puede hacerlo **dato a dato** o **en una tabla** (incluso
   pegando desde Excel).
3. **Le deja mover palancas** con deslizadores (ventas, precios, personal, proveedores, plazos de cobro
   y pago) y ve al momento el resultado, la caja mes a mes y el punto de equilibrio.
4. **Le explica qué ha cambiado y por qué**, con frases que llevan las cifras del motor.
5. **Le deja guardar y comparar** opciones («subir precios» frente a «recortar gastos»).

## 2. Reglas que no se rompen (de `CLAUDE.md`, aplicadas aquí)

| Regla | Cómo se cumple en el simulador |
| :--- | :--- |
| Exactitud | Todo importe en `NUMERIC` y `Decimal`. En JSON viajan como cadenas. El navegador solo pinta. |
| Los paneles leen de PostgreSQL | El punto de partida sale de la copia de Odoo en PostgreSQL, nunca de Odoo en vivo. |
| La IA no calcula | Las cifras de cada simulación las calcula el motor. Claude explica y guía; sus frases pasan el verificador de cifras que ya existe. |
| Un informe es configuración | Un plan y sus simulaciones son datos validados (JSON con esquema), no código. |
| Solo lectura sobre Odoo | El simulador **nunca** escribe en Odoo. Lo que el usuario teclea vive solo en la app. |
| `tenant_id` en todo | Todas las tablas nuevas lo llevan y entran solas en la exportación y el borrado de datos del cliente. |

Además:

- **Etiqueta «SIMULACIÓN — NO REAL»** visible en cada pantalla, gráfica y exportación del módulo.
- **Tres orígenes de cada cifra, siempre visibles:** *de Odoo* (real), *tuya* (tecleada) y *sugerida*
  (calculada por la app a partir de tu histórico). El usuario sabe en todo momento qué es real y qué es
  supuesto.
- **Sin probabilidades:** «optimista», «base» y «prudente» son opciones que define el usuario, no
  predicciones.
- **Compatible con la decisión D4** de BI+ (sin empresas ficticias): el simulador parte de la empresa
  real. Los datos sintéticos siguen viviendo solo en las pruebas.

## 3. Qué reutilizamos (no se crea un segundo motor)

| Pieza existente | Uso en el simulador |
| :--- | :--- |
| Copia de Odoo, plan de cuentas y catálogo de métricas | Punto de partida: ingresos, compras, personal, otros gastos, amortizaciones, caja, clientes y proveedores de los últimos 12 meses |
| Modelo de escenarios de BI+ (`escenarios_modelo.py`) | Patrón y piezas: redondeo a céntimos, cuadre de caja directa e indirecta, déficit explícito sin financiación inventada |
| CAPEX y préstamos (`escenarios_financiacion.py`) | Inversiones y préstamos del plan, tal cual |
| Sensibilidad y tornado (06c) | «¿Qué palanca mueve más tu resultado?» |
| Previsión estadística (fase 7) | Valor *sugerido* de ventas por mes, con su estacionalidad |
| Periodos medios de cobro y pago (catálogo) | Valores sugeridos de días de cobro y pago |
| Plantillas por sector (`packages/catalog/plantillas`) | Lista de gastos típicos y de preguntas por sector (comercio, distribución, fabricación, servicios) |
| ECharts, tablas TanStack, `exceljs` | Gráficas, rejilla editable y plantilla de Excel |
| Asistente, verificador de cifras y límite diario | Ayuda con Claude dentro del módulo |
| Módulos y capacidades | El módulo se activa por rol o usuario; se crea una capacidad para editar |

## 4. Recorrido del usuario

### 4.1 Entrada al módulo

Menú lateral: **«Simulador»** (módulo propio, con su icono). Pantalla de inicio con tres tarjetas:

- **Crear un plan a partir de mis datos** (recomendado si hay datos de Odoo).
- **Crear un plan desde cero** (empresa nueva o sin datos suficientes).
- **Mis planes** (los guardados, con su última simulación).

### 4.2 Asistente paso a paso (el corazón para el usuario poco avanzado)

Una barra de progreso con siete pasos. Cada paso tiene: **qué te pedimos**, **por qué**, **un ejemplo**,
**«no lo sé»** (usa el valor de Odoo o el sugerido y explica qué implica) y **ver mi histórico**. Se puede
salir y volver: todo se guarda como borrador.

| Paso | Qué ve y qué rellena | Origen por defecto |
| :--- | :--- | :--- |
| 1. Tu empresa y el periodo | Empresa (si hay varias), año que quiere planificar, mes de inicio, horizonte (12 meses por defecto, hasta 36) y sector | Empresa y sector de Ajustes |
| 2. Lo que vendes | Ingresos por **línea de venta** (producto, servicio o familia). Tres formas: «importe al mes», «unidades × precio» o «como el año pasado + %». Estacionalidad: «igual todos los meses», «como el año pasado» o «la que sugiere la app» | Ventas de los últimos 12 meses por familia de producto de Odoo; previsión estadística como sugerencia |
| 3. Lo que te cuesta vender | Compras a proveedores como **% de las ventas** o como **coste por unidad**. Proveedores principales con su **subida de precio prevista** y el mes en que empieza | Margen bruto real; los cinco proveedores con más compra |
| 4. Tu equipo | **Puestos**: personas, sueldo bruto anual, número de pagas y coste de empresa (Seguridad Social). **Altas y bajas** con su mes («contrato a un comercial en septiembre») | Gasto de personal real repartido; el coste de empresa sale de tu ratio real (cuenta 642 sobre la 640) |
| 5. Tus gastos fijos | Lista guiada por sector: alquiler, suministros, seguros, asesoría, marketing, transporte, software, mantenimiento, otros. Cada uno: importe al mes o al año y si sube con el IPC u otro % | Gastos reales agrupados por cuenta de los últimos 12 meses |
| 6. Inversiones y préstamos (opcional) | Compras de maquinaria, vehículos o reformas (CAPEX) y préstamos nuevos | Vacío; se explican con un ejemplo |
| 7. Cobros y pagos | Cuántos días tardan en pagarte y cuántos tardas en pagar; caja de partida | Periodos medios reales y saldo de bancos de la última sincronización |

Al terminar, **Resumen del plan**: cuenta de resultados mensual, caja mes a mes, punto de equilibrio y
cinco frases en lenguaje llano («Con este plan ganas 84.300 € en el año; el peor mes de caja es agosto,
con 12.400 €»). Las cifras salen del motor; las frases son plantillas fijas que se rellenan con ellas.

**Ayudas para quien no sabe finanzas:**

- **Glosario en línea**: cada término (margen, EBITDA, punto de equilibrio, días de cobro…) con un «¿qué
  es esto?» de dos líneas y un ejemplo con números redondos.
- **Avisos de coherencia** en lenguaje llano, nunca bloqueantes salvo error: «Has puesto un sueldo de
  9.000 € al año para un puesto a jornada completa; ¿seguro?», «Tus gastos fijos son un 40 % menores que
  el año pasado: ¿falta alguno?».
- **Lista de lo que falta**: «Te faltan el alquiler y los seguros: sin ellos el resultado sale mejor de
  lo que será».
- Cada número tecleado acepta formato español (`1.234,56`) y se enseña igual.

### 4.3 Entrada por tablas (para quien ya tiene sus cifras en Excel)

En los pasos 2 a 5, un interruptor **«Ver como tabla»** cambia el formulario por una **rejilla mes a
mes** (filas: conceptos; columnas: meses):

- Editar celda a celda, copiar una fila al resto de meses, repartir un total anual entre meses
  (igual o con la estacionalidad).
- **Pegar desde Excel** un bloque de celdas.
- **Descargar plantilla de Excel** con las filas del plan y **subirla** después. La subida pasa por una
  **vista previa con errores por celda** («Fila 4, marzo: "1.2.3" no es un importe») antes de guardar.

### 4.4 Laboratorio de escenarios (la parte interactiva)

Pantalla partida en dos: **palancas** a la izquierda y **resultados** a la derecha.

**Palancas** (deslizador + casilla numérica, accesibles con teclado):

| Palanca | Qué cambia |
| :--- | :--- |
| Volumen de ventas (% sobre el plan) | Unidades vendidas; arrastra las compras y los cobros |
| Precio de venta (%) | Ingresos sin cambiar unidades; mejora el margen |
| Subida de proveedores (%, desde un mes) | Coste de compras; general o por proveedor |
| Coste de personal (%) y **contrataciones o bajas** con su mes | Gasto de personal |
| Gastos fijos (%) | Estructura |
| Días de cobro y días de pago | Caja, sin tocar el resultado |
| Sucesos puntuales | «Pierdo a mi mayor cliente desde abril», «compro una furgoneta de 30.000 € en junio», «préstamo de 50.000 €» |

**Resultados**, recalculados por el motor al soltar el deslizador (con un pequeño retardo para no
saturar):

- **Cuatro tarjetas**: ventas, resultado del año, caja mínima (y su mes) y punto de equilibrio, cada una
  con la diferencia frente al plan base.
- **Gráfica de caja mes a mes** (plan base frente a escenario) con la línea del cero.
- **Gráfica de resultado mensual** y **cascada «del plan al escenario»** que dice qué palanca aporta
  cuánto.
- **«¿Qué ha cambiado?»**: tres frases con cifras del motor («Subir precios un 5 % aporta 38.000 €, pero
  perder a tu mayor cliente resta 61.000 €: el resultado baja 23.000 €»).
- **«¿Qué palanca pesa más?»**: el tornado de sensibilidad ya existente, en lenguaje llano.

**Guardar y comparar:** cada combinación de palancas se guarda con un nombre («Subida de precios»,
«Plan de ahorro»). Se comparan **hasta tres** en columnas, con las diferencias frente a la primera. Tres
botones rápidos crean **prudente**, **base** y **optimista** a partir de los márgenes que el usuario elige
(por ejemplo, ventas −10 %, 0 %, +10 %).

### 4.5 Ayuda con Claude (opcional, dentro del módulo)

Un panel «Pregúntame» que:

- **Explica** los resultados («¿por qué agosto sale tan mal de caja?») leyendo el plan y la simulación con
  una herramienta nueva de solo lectura. Nunca calcula: si hace falta otra cuenta, propone la palanca que
  la haría y el motor la ejecuta.
- **Guía** la entrada de datos («¿dónde pongo la paga extra?», «¿qué es el coste de empresa?»).
- Pasa por el **verificador de cifras** y cuenta contra el **límite diario** del asistente. Sin clave de
  Claude configurada, el módulo funciona entero sin este panel.

### 4.6 Del plan al presupuesto (segunda etapa)

Un plan se puede **aprobar como presupuesto del año**. A partir de ahí, cada mes se compara con lo real de
Odoo: desviaciones por bloque, explicadas en lenguaje llano, y una **previsión actualizada** (real hasta el
último cierre más el plan para el resto). Enlaza con la propuesta P3 de la base de conocimiento
(`docs/conocimiento/xerppa-analisis-financiero-2026.md`).

## 5. Modelo del motor (`apps/engine/engine/simulador/`)

Función pura `simular(plan, palancas) -> resultado`, con `Decimal`, determinista (mismas entradas,
mismo resultado y misma huella).

- **Ingresos** por línea y mes: importe, o unidades × precio, o histórico × (1 + %) con estacionalidad.
  Palancas de volumen y precio aplicadas por separado (para poder explicar cada efecto).
- **Coste de ventas** por línea: % sobre ventas o coste unitario × unidades. Subidas de proveedor desde su
  mes, sobre la parte de compras que les corresponde.
- **Personal** por puesto: sueldo bruto anual × personas, prorrateado por pagas (las extra en sus meses)
  más el coste de empresa en %. Altas y bajas desde su mes.
- **Gastos fijos** por concepto, con su actualización anual.
- **Amortización, CAPEX y préstamos**: reutiliza `escenarios_financiacion.py`.
- **Caja**: cobros y pagos desplazados por los días de cobro y pago, caja inicial real, CAPEX, préstamos.
  La caja negativa es déficit explícito. **Identidad comprobada en cada ejecución**: caja final = caja
  inicial + cobros − pagos ± inversión y financiación; si no cuadra es un defecto (`ModelError`).
- **Punto de equilibrio**: ventas que cubren los gastos fijos con el margen de contribución del plan
  (si el margen no es positivo, «no evaluable» con su motivo).
- **Descomposición del cambio** del plan al escenario por palanca, en un orden fijo y documentado, cuya
  suma cuadra con el cambio total.
- **Fuera de la primera versión**: IVA, impuesto sobre sociedades por tramos (se usa un tipo que pone el
  usuario), retenciones y existencias. La pantalla lo dice.

**Golden tests** con cifras a mano: un plan pequeño de tres líneas, un puesto con 14 pagas, una subida de
proveedor a mitad de año, un cliente perdido, un CAPEX con préstamo y un caso de déficit.

## 6. Datos (migraciones nuevas, todas con `tenant_id`)

| Tabla | Contenido |
| :--- | :--- |
| `plans` | Empresa, nombre, año, mes de inicio, horizonte, origen (`odoo`, `cero`), estado (`borrador`, `listo`, `presupuesto`), propietario, compartido sí o no, revisión |
| `plan_items` | Conceptos del plan: tipo (`ingreso`, `coste_venta`, `personal`, `gasto_fijo`, `capex`, `prestamo`, `cobros_pagos`), nombre, método, parámetros validados (JSON con importes como cadenas) y origen de cada valor (`odoo`, `usuario`, `sugerido`) |
| `plan_item_months` | Importe o unidades por concepto y mes (`NUMERIC`), cuando se entra por tabla |
| `plan_scenarios` | Nombre, palancas y sucesos (JSON validado), huella de entradas y resultado guardado |
| `plan_events` | Registro de cambios (quién, qué, cuándo) para poder explicar la historia del plan |

Al aprobar un plan como presupuesto se congela una copia (no se edita después), igual que las bases de
escenarios.

## 7. Endpoints del motor (todos tras `X-Engine-Secret` y `X-Tenant-Id`)

| Ruta | Para qué |
| :--- | :--- |
| `GET /simulador/punto-de-partida?empresa=` | Cifras reales de los últimos 12 meses por bloque, con su origen |
| `GET/POST /simulador/planes`, `GET/PUT /simulador/planes/{id}` | Planes |
| `POST /simulador/planes/{id}/simular` | Simula con palancas sin guardar (lo usa el laboratorio) |
| `GET/POST /simulador/planes/{id}/escenarios`, `GET /simulador/escenarios/{id}` | Escenarios guardados |
| `GET /simulador/comparar?ref=` | Hasta tres escenarios del mismo plan |
| `POST /simulador/planes/{id}/importar` | Valida una tabla subida y devuelve la vista previa con errores |
| `POST /simulador/planes/{id}/aprobar` | Congela el plan como presupuesto |

Cada ruta con identificador entra en el registro de aislamiento de 08a: otro cliente recibe 404.

## 8. Ajustes del módulo

En **Ajustes → Simulador** (administradores del cliente):

| Ajuste | Por defecto | Notas |
| :--- | :--- | :--- |
| Activación del módulo | **Desactivado para todos**; se activa usuario a usuario en Ajustes → Usuarios (decisión S8) | Bloqueado siempre para quien tenga ámbito de cartera comercial |
| Quién puede crear y editar planes | Capacidad `simulador.editar` para administrador del cliente y asesoría con el módulo activado | Un lector con el módulo activado ve los planes que le compartan |
| Planes compartidos por defecto | No (privados de quien los crea) | Se comparten uno a uno |
| Horizonte por defecto | 12 meses | De 1 a 36 |
| Mes de inicio por defecto | Enero del año siguiente | |
| Sector y plantilla de gastos | Las del cliente (plantillas por sector) | Editable por plan |
| Coste de empresa de personal | Se calcula del histórico real; si no hay, lo teclea el usuario | Sin un porcentaje legal escrito en el código: si se añade uno, se consulta antes la normativa vigente |
| Tipo de impuesto para el resultado | Vacío (el usuario lo pone) | Supuesto del usuario, no cálculo fiscal |
| Ayuda con Claude en el módulo | Activada si hay clave de Claude | Cuenta contra el límite diario |
| Máximo de escenarios por plan | 20 | |

## 9. Diseño visual, UX y accesibilidad

Sin maqueta previa (decisión de Sentidiño): el listón lo marcan estos criterios, que se comprueban en
cada fase y no al final.

**Base.** El sistema de diseño de la app (`docs/diseno.md`): tokens OKLCH, fondos claro, cielo y oscuro,
acento por cliente, shadcn/radix, Lucide, el componente `EChart` con su tema y TanStack Table. No se
añade otra librería de componentes.

**Principios de experiencia para un usuario sin formación financiera:**

1. **Una pregunta por pantalla.** Cada paso del asistente responde una sola cosa («¿cuánto vas a vender?»)
   con un titular en lenguaje llano, una línea de ayuda y el formulario. Nada de pantallas con veinte
   campos.
2. **Partir de lo que ya sabe la app.** Cada campo llega relleno con su dato real y la etiqueta *de Odoo*;
   el usuario corrige, no rellena desde cero. Al cambiar un valor la etiqueta pasa a *tuya* y aparece
   «volver al dato real».
3. **Ver el efecto antes de seguir.** Una franja fija con tres cifras (ventas, resultado del año y caja
   mínima) se actualiza al cambiar cualquier dato, en todos los pasos. El usuario entiende qué mueve qué
   sin esperar al final.
4. **Explicar con su propio ejemplo.** Las ayudas usan sus cifras («con tus ventas de 1.240.000 €, un 5 %
   más de precio son 62.000 €»), no definiciones de manual.
5. **Errores que ayudan.** El mensaje dice qué pasa y cómo arreglarlo, junto al campo, nunca en un aviso
   genérico arriba. Nada bloquea salvo un dato imposible (un importe que no es un número).
6. **Nunca perder trabajo.** Borrador guardado al salir de cada campo, «deshacer» en el laboratorio y
   aviso antes de abandonar un escenario sin guardar.
7. **Lo real y lo supuesto, distinguibles de un vistazo.** Real en tinta normal; tecleado con un punto
   de acento; sugerido en cursiva con su icono. La leyenda está siempre a mano.

**Laboratorio de escenarios:**

- Deslizador **con casilla numérica al lado** y su unidad visible (%, días, €). Marca del valor del plan
  base en el propio deslizador y doble clic o botón para volver a él.
- Recalcula al soltar (o 300 ms después de teclear). Mientras tanto, las cifras se quedan visibles y
  atenuadas: nunca un salto a vacío. La animación de las cifras es corta y se desactiva con «reducir
  movimiento».
- Las diferencias frente al plan, siempre con **signo, color e icono** (no solo color) y en euros y en %.
- Las palancas se agrupan en **Ventas**, **Costes**, **Equipo**, **Cobros y pagos** y **Sucesos**, con un
  contador de cuántas están movidas en cada grupo y «restablecer grupo».
- Gráficas elegidas por la pregunta (como en la fase 2 de diseño): caja mes a mes en líneas con la del cero
  marcada; resultado mensual en barras; cascada «del plan al escenario» por palanca. Cada gráfica con su
  tabla alternativa y su descarga.

**Accesibilidad y dispositivos:**

- WCAG 2.1 AA comprobado con axe en el recorrido e2e (la prueba de calidad de 08b se amplía al módulo).
- Todo con teclado: el asistente avanza con Intro, los deslizadores con flechas (1 paso) y Re Pág / Av Pág
  (10 pasos), y el foco siempre visible.
- Lector de pantalla: cada deslizador anuncia su nombre, valor y unidad; las tarjetas de resultado son una
  región viva que anuncia el cambio («Resultado: 84.300 €, 12.000 € más que el plan»).
- 390 px sin desbordamiento: en móvil el asistente es una columna y las palancas un panel inferior
  desplegable sobre los resultados.
- Formato es-ES en importes, porcentajes y fechas, también al teclear.

**Calidad medible por fase:** cero errores de consola, cero desbordamientos a 390 px, cero violaciones de
axe AA, y cada pantalla cargada en menos de 1,5 s y cada recálculo del laboratorio en menos de 500 ms con
un plan de tamaño real. Los números exactos se ajustan en 08c (rendimiento) si hiciera falta.

## 10. Decisiones tomadas (por delegación de Sentidiño) y pendientes

| Id | Decisión | Estado |
| :--- | :--- | :--- |
| S1 | El simulador parte de los datos reales de la empresa; no hay empresas ficticias (coherente con D4) | Tomada |
| S2 | Es un módulo nuevo, «Simulador», activable por rol y usuario | Tomada |
| S3 | Nada se escribe en Odoo; lo tecleado vive solo en la app | Tomada |
| S4 | Primera versión sin IVA, sin impuesto por tramos y sin existencias; se dice en pantalla | Tomada |
| S5 | Planes privados por defecto; se comparten uno a uno | Tomada |
| S6 | Escenarios deterministas, sin probabilidades | Tomada |
| S7 | Coste de empresa del personal tomado del histórico real; sin porcentaje legal codificado | Tomada |
| S8 | El simulador se activa **usuario a usuario** desde la ficha del usuario (Ajustes → Usuarios); no viene activado por defecto en ningún rol. Un usuario limitado a su cartera comercial **no entra** aunque se le active: el simulador es de toda la empresa, como BI+ | Confirmada por Sentidiño el 28/11/2026 |
| S9 | Exportación del plan y de los escenarios a **Excel y PDF en la primera versión** (fase SIM-7), con la etiqueta «SIMULACIÓN — NO REAL» | Confirmada por Sentidiño el 28/11/2026 |

## 11. Fases (una rama y un PR cada una)

| Fase | Contenido | Aceptación |
| :--- | :--- | :--- |
| **SIM-1** Módulo, datos y ajustes | Módulo `simulador` activable solo por usuario y bloqueado con ámbito comercial, capacidad `simulador.editar`, migraciones, endpoints de planes, pantalla de Ajustes → Simulador, menú y página de inicio | Aislamiento por cliente probado (registro de 08a), guarda de acciones de servidor en verde, exportación y borrado cubren las tablas nuevas |
| **SIM-2** Motor de simulación | `simular()` con ingresos, costes, personal, gastos fijos, CAPEX y préstamos, caja y punto de equilibrio; descomposición por palanca | Golden tests a mano; identidad de caja en cada ejecución; misma entrada, misma huella |
| **SIM-3** Punto de partida desde Odoo | Últimos 12 meses por bloque, familias de producto, proveedores principales, días de cobro y pago, caja inicial y coste de empresa real; origen de cada cifra | Las cifras de partida cuadran con el informe de Pérdidas y Ganancias del mismo periodo |
| **SIM-4** Asistente paso a paso | Los siete pasos con ayudas, glosario, avisos de coherencia, «no lo sé» y resumen en lenguaje llano | Recorrido e2e completo con un usuario lector de prueba; accesible con teclado |
| **SIM-5** Entrada por tablas | Rejilla mes a mes, pegar desde Excel, plantilla para descargar y subir con vista previa de errores | Una plantilla con errores conocidos da exactamente esos errores; una correcta se guarda igual que tecleada |
| **SIM-6** Laboratorio de escenarios | Palancas, resultados al momento, gráficas, cascada por palanca, sucesos puntuales, tornado, guardar y comparar hasta tres | El resultado de la pantalla coincide con el del motor; la cascada cuadra con el cambio total; 390 px sin desbordamiento |
| **SIM-7** Ayuda con Claude y exportación | Herramienta de solo lectura del plan, explicación verificada, guía de entrada de datos; Excel y PDF con la etiqueta de simulación | Ninguna cifra sin verificar llega a la pantalla; sin clave de Claude el módulo funciona |
| **SIM-8** Del plan al presupuesto | Aprobar y congelar; desviaciones mensuales frente al real de Odoo; previsión actualizada | Las desviaciones cuadran con el real del informe de Pérdidas y Ganancias |
| **SIM-9** Calidad y entrega | Accesibilidad, claro y oscuro, móvil, manual de usuario con capturas y guion de demostración sobre datos reales | Lista de aceptación cerrada |

Orden: SIM-1 → SIM-2 → SIM-3 → SIM-6 (para tener pronto la parte interactiva sobre datos de Odoo) → SIM-4 →
SIM-5 → SIM-7 → SIM-8 → SIM-9.
