# Sentidiño BI · Análisis financiero II
## Especificación de producto y método financiero | v1.1

**Persona destinataria** · Una gerente que sabe lo que vende, conoce a sus clientes y necesita decidir si puede pagar, invertir o contratar. Al abrir la sección debe entender cómo está la empresa, qué explica el cambio desde la revisión anterior y qué decisión tiene fecha. Debe poder comprobar cada cifra y seguir el mismo asunto desde su panel la semana siguiente.

**Entregables del paquete** · Este documento define las decisiones y las pantallas. El 02 contiene los prompts de implementación y de ejecución. El 03 especifica el motor de previsión, la memoria, el contrato de integración y las pruebas. El esquema y el ejemplo JSON del paquete hacen ejecutable la definición de consulta fija. El archivo de prueba reproduce las 13 semanas del anexo del PDF.

### 1. Dónde encaja en la aplicación

Añadir «Análisis financiero II» a la navegación existente. Reutilizar selector de sociedad, catálogo financiero, autorización, componentes de gráficas, paneles personales o compartidos y enlaces a detalle del BI. Resolver la identidad de cada empresa por cliente, conexión y sociedad. Odoo es origen de lectura. Consultas, simulaciones, notas y versiones viven en Sentidiño BI. Examinar los equivalentes reales en el repositorio antes de crear tablas o rutas.

| Vista | Pregunta que resuelve | Qué puede hacer la persona |
|---|---|---|
| Mi empresa | ¿Qué ha cambiado y qué requiere mi atención? | Leer una conclusión en dos frases, abrir las tres cifras que la explican y ver la decisión más urgente. |
| Previsiones | ¿Llegaré a los pagos y qué gasto puedo asumir? | Explorar caja semanal, ventas y margen mensual, cambiar un supuesto en una copia y comparar. |
| Preguntar | ¿Por qué vendo más y me queda menos dinero? | Preguntar con sus palabras, repreguntar, ver el cálculo, abrir documentos y fijar la gráfica. |
| Memoria financiera | ¿Qué esperábamos, qué ocurrió y qué aprendimos? | Ver una previsión original junto al real, documentar una causa, revisar una acción y corregir un antecedente. |
| Análisis de inversión | ¿Qué valor tiene el negocio o cabe esta inversión? | Distinguir compra de una participación de compra de maquinaria, comprobar supuestos, rango y caja después de invertir. |

**Primer vistazo.** Mostrar sociedad, corte y última sincronización. Tarjetas de inicio propuestas: «Lo que ganaste» (resultado del último cierre), «Dinero libre que generó el negocio» (C03, doce meses) y «Menor colchón previsto» (D08, trece semanas y fecha). Primero el importe y su sentido, después el comparativo homogéneo. En la vista del inversor, recuperar las tres tarjetas de la guía: C03, D08 y valor de los fondos propios frente al precio pedido. Ante una cuenta sin conciliar, decir qué tarjeta queda provisional y permitir explorar las demás.

**Interacción.** Debajo de cada respuesta, ofrecer «Ver gráfico», «Ver cálculo y documentos» y, si existe una definición reproducible, «Añadir a mi panel». Al fijar, previsualizar título editable, sociedad, escenarios y periodo (móvil o fijo), y elegir un panel con permiso de edición. Al volver, el widget muestra la pregunta, corte de datos, momento de actualización y opción «Abrir análisis». Una repregunta crea una propuesta nueva. Solo «Guardar nueva revisión» cambia una consulta fijada.

### 2. Qué debe calcular el motor

Usar los identificadores del catálogo ya implantado. Los códigos de la columna central son referencias al PDF para mapear a ese catálogo. Un mismo nombre comercial puede necesitar dos medidas distintas, por ejemplo importe EBITDA y margen EBITDA. Registrar unidad, definición y correspondencia una sola vez.

| Pregunta | Cálculo y referencia | Evidencia y condición |
|---|---|---|
| ¿Gano dinero con lo que vendo? | Ventas netas sin IVA y con abonos. Margen bruto R03 = (ventas − coste de lo vendido) / ventas. Resultado operativo = ingresos y gastos reconocidos de explotación. | Conciliar con PyG y coste entregado. Si falta coste fiable, devolver dato pendiente. En grupos, eliminar operaciones internas antes del cociente. |
| ¿Qué absorbe el beneficio? | R05 reconcilia EBIT + amortización operativa con EBITDA. C01 es flujo operativo conciliado. C03 = C01 − capex operativo bruto pagado. | Puente beneficio → operaciones sin efectivo → circulante → caja operativa → inversión pagada. Documentar clasificación de intereses e impuestos. Separar financiación, venta de activos y transferencias internas. |
| ¿Dónde se ha quedado el dinero? | C04, necesidades de circulante. Comparar cambios de clientes, existencias y proveedores entre cierres. C05, días de cobro = saldo comercial medio homogéneo / ventas a crédito × días del periodo. | Auxiliares conciliados, devoluciones y abonos con signo. Mostrar cliente o producto solo con permisos. Distinguir plazo de cobro de facturas vencidas. |
| ¿Puedo afrontar los pagos? | D07 es caja utilizable + línea comprometida disponible. D08 es el mínimo semanal de esa suma menos reserva operativa. Calcular también primera semana bajo reserva y primera semana con caja negativa antes de financiación. | Banco conciliado, restricciones, vencimientos, reservas y vigencia de líneas. Si se desconoce una línea, calcular caja antes de financiación y dejar pendiente el dato que la necesita. |
| ¿Puedo atender la deuda? | D06 = efectivo disponible para servicio / (principal exigible + intereses pagaderos); conciliar con la definición del contrato. D04 = deuda neta / EBITDA normalizado de doce meses. | Obligaciones por fecha, instrumento y sociedad. Si EBITDA ≤ 0, enseñar deuda y calendario y marcar el múltiplo como no significativo. |
| ¿Me puedo permitir una máquina o contratar? | Simular salida inicial y flujos incrementales fechados, ahorros, ingresos, puesta en marcha, circulante, mantenimiento y financiación. Medir menor caja, recuperación y VAN a tasa justificada cuando proceda. | Mantener solapamientos fuera del flujo y distinguir rentabilidad del proyecto de capacidad de pagarlo. Pedir precio/calendario si pueden invertir la conclusión. |
| ¿Cuánto vale la empresa? | Proyectar flujo para todos los financiadores (FCFF), descontarlo al coste medio del capital y pasar de operaciones a fondos propios. Comparar precio, retorno por participación y salida adversa. | Justificar tasa, crecimiento y comparables. Incorporar deuda, preferencias y caja excedente transferible una sola vez. Si faltan precio o derechos, delimitar la respuesta posible. |

**Convenciones.** Presentar fechas y euros en es-ES. Guardar importes decimales con moneda, fechas de negocio en el huso de la sociedad y marcas de ejecución en UTC. El dato desconocido es nulo. Sumar flujos del periodo; tomar saldos al cierre; recalcular porcentajes tras agregar numeradores y denominadores. El cambio entre márgenes se expresa en puntos porcentuales. Con base nula o negativa, explicar el cambio en euros. Un mes abierto se compara hasta el mismo día comparable y se identifica como provisional. Al reconstruir históricos, usar las aplicaciones de cobro vigentes en la fecha del análisis.

### 3. Cómo se convierte una cifra en una decisión

1. **Situación.** Contestar primero a la pregunta. Frase de ejemplo: «Si el cliente paga cuatro semanas tarde, en la semana 8 te faltarán 60.000 € para mantener tu reserva operativa, incluso contando la línea disponible».
2. **Motivo.** Nombrar el cobro desplazado, el importe y las fechas. Si solo se observa correlación, formular dos hipótesis comprobables y decir qué documento las distingue.
3. **Opciones.** Dar una acción viable con responsable sugerido, plazo, efecto y condición. «Antes de la semana 7, tesorería puede negociar un anticipo que aporte al menos 60.000 € netos en esa semana. Comprueba el coste y la fecha de abono». El motor vuelve a simular antes de mostrar el resultado de una mitigación.
4. **Prueba.** Mostrar un gráfico rotulado, el supuesto decisivo, la fuente y el enlace autorizado al cálculo. Para una definición o una pregunta cualitativa basta la explicación. Si falta una serie, mostrar qué dato permitiría dibujarla.

**Ejemplo de contratación.** «¿Puedo contratar a alguien por 36.000 €?» Comprobar si son salario bruto o coste empresarial anual, fecha de incorporación y calendario real de pagas. Mostrar el diagnóstico de caja disponible y pedir únicamente el dato decisivo que falte. Con coste total confirmado, comparar caja con/sin contratación, semanas por debajo de reserva y ventas adicionales necesarias usando el margen de contribución verificable. No prometer nuevas ventas por incorporar a alguien.

### 4. Gráficas que responden a preguntas reales

| Intención | Representación | Lectura, interacción y detalle |
|---|---|---|
| Evolución de ventas, beneficio o margen | Línea mensual, comparativo equivalente | Separación visual real/previsión, fecha de corte y unidad. Comparar márgenes en puntos. Abrir PyG. |
| Primer problema de liquidez | Líneas semanales de holgura base/adversa con referencia cero | Cero indica agotamiento del colchón. Marcar primera semana negativa y mínimo. Abrir el calendario de cobros y pagos. |
| Diferencia entre resultado y caja | Cascada con componentes conciliados | Saldo inicial, movimientos con signo, saldo final, residuo explícito y documentos que explican cada barra. |
| Concentración de impagos | Barras horizontales con vencido por cliente o tramo | Ordenar por euros pendientes al corte; incluir «Resto». Tabla accesible y enlaces según permisos. |
| Rango de valor | Tabla de sensibilidad y gráfico si existen suficientes escenarios | Mostrar tasas y crecimiento, fecha, unidad, supuestos y qué peso tiene el valor terminal. |

Usar formatos de la interfaz existente, estilos de trazo además del color, etiquetas legibles en móvil, texto alternativo y tabla con los mismos valores. Los huecos por falta de datos deben permanecer visibles. El tooltip identifica si un punto es real, estimado, plan o escenario. Si hay desactualización conservar el último resultado identificado y accesible, con fecha.

### 5. Alcance y fuentes del proyecto

El foco inicial son empresas operativas no financieras. Para banca, seguros o inversión inmobiliaria especializada, indicar qué modelo sectorial se necesita. No aplicar ratios industriales de forma automática. Activar el análisis de inversión por preguntas y datos; evitar que el gerente tenga que entender una valoración para revisar su caja.

| Fuente para el agente | Cómo usarla |
|---|---|
| Sentidino_BI_Analisis_de_Inversion.pdf | Cap. 1–8 para evidencia y KPI, 9–12 para previsión y valoración, 14–16 para pedir evidencias al gestor, 17–20 para pantallas, contrato y pruebas. Anexo p. 23 para la prueba numérica. |
| Sentidino_BI_Master_Financiero.md | Contratos financieros y signos, diccionario, cierre, cuadros de mando y navegación por evidencia. Conservar los ID y fórmulas existentes cuando coincidan. |
| Sentidino_BI_Auditor_Contable_Master | Reutilizar hallazgos, materialidad, estado de investigación, conciliación bancaria y permisos. Un indicio pendiente se presenta como hipótesis. |
| Prompts_CRM_y_Ventas_Sentidino.md | Usar capturas históricas y señales de cartera para anticipar ventas. Separar oportunidad ponderada, pedido, factura e ingreso bancario y descontar solapamientos. |

**Entrega funcional.** La primera versión vertical debe ir desde «¿cuál es mi semana de menor colchón?» hasta la gráfica fijada que cambia al actualizar datos y conserva su definición. Completar después las preguntas sobre el estado de la empresa, la memoria de previsiones y los escenarios e inversión. El 03 especifica cómo verificar cada etapa con entradas controladas.

### 6. Diseño interactivo de Análisis financiero II

**La conversación comparte el contexto visual.** En escritorio, colocar la gráfica en el área principal y la conversación a su derecha. En móvil, mantener visible el dato seleccionado y abrir «Preguntar sobre este punto» en una hoja inferior que pueda cerrarse sin perder selección ni foco. El título de navegación, el encabezado, las migas y el selector de destino dicen «Análisis financiero II». El nombre de la sección anterior del BI se conserva.

| Gesto | Qué debe ocurrir | Qué puede preguntar a continuación |
|---|---|---|
| Pulsar un punto de la serie | Marcar la semana y mostrar caja, línea disponible, reserva y holgura en una tarjeta de detalle. Pasar al chat un identificador de selección y de ejecución. | «¿Por qué aquí cae por debajo de cero?» |
| Pulsar una barra de margen o un tramo de impagados | Abrir los componentes con contribución en euros, tabla y documentos filtrados; indicar el importe todavía sin explicar. | «¿Lo concentra algún cliente?» |
| Mover el cobro a otra semana en el simulador | Mantener el escenario base, recalcular el alternativo, animar solo el cambio y actualizar mínimo y primera ruptura. Escribir el supuesto bajo la gráfica. | «¿Qué anticipo evitaría el déficit?» |
| Comparar una previsión original y el cierre | Superponer las series, marcar tramos sin real disponible y mostrar diferencia, horizonte y causa verificada si existe. | «¿Habíamos observado antes este retraso?» |
| Abrir «Cómo se calcula» | Mostrar fórmula en palabras, sustitución con cifras autorizadas, origen y fecha. Cerrar vuelve al mismo punto. | «¿Qué dato cambiaría esta conclusión?» |
| Pulsar «Añadir a mi panel» | Mostrar la pregunta y su definición; confirmar en un panel editable. Al volver, conservar el escenario y los filtros fijados. | «Avísame visualmente si vuelve a caer por debajo de mi reserva». |

**Reglas visuales de integridad.** Las barras comparativas arrancan en cero salvo vista de diferencias técnicamente justificada y rotulada. Las líneas muestran rango y unidad visibles. Todos los escenarios que se comparen comparten escala y periodo. Cero, dato desconocido y dato excluido tienen representación distinta. Una tendencia recortada debe indicar el intervalo activo y permitir restablecerlo. Usar tramado o trazo discontinuo para proyecciones y una etiqueta de escenario; evitar dobles ejes que sugieran causalidad. Al seleccionar un subconjunto, mostrar su cobertura frente al total y mantener «Resto».

**Estados de conversación.** Ofrecer «Explícame el cambio», «Enséñame el cálculo» y «Probar otro escenario» en el contexto de la selección. Cuando falte información, mostrar la pregunta del consultor junto al dato concreto que la resolvería, una opción «No lo sé» y, si tiene sentido, «Simular como hipótesis». Indicar si la declaración del usuario afecta solo a esta conversación o si propone guardarla para revisiones futuras.


### 7. Catálogo de lanzamiento · 10 informes predefinidos

**Decisión de producto.** La portada es el informe 1. Los informes 2 a 8 cubren la gestión habitual. Los dos últimos se abren cuando hay una decisión de inversión. El maestro financiero ya incluye 108 indicadores (F001–F108); se seleccionan los pertinentes por pregunta, actividad y disponibilidad. Un KPI puede reutilizarse en varios informes con la misma definición. El usuario puede crear consultas en conversación y fijarlas en cualquier panel autorizado.

| ID e informe | Pregunta de gestión y KPI destacados | Gráfica inicial y exploración | Apertura de conversación |
|---|---|---|---|
| I01 · Salud de mi empresa | ¿Cómo estoy hoy? Resultado neto del último cierre (F013), flujo libre de los últimos 12 meses (F049/C03) y menor colchón a 13 semanas (D08). | Evolución mensual del resultado neto; al pulsar una tarjeta abrir su informe, respetando sociedad y corte. | «¿Qué decisión requiere mi atención primero y por qué?» |
| I02 · Ventas, gastos y beneficio | ¿Crece mi beneficio al ritmo de las ventas? Ventas netas y crecimiento (F001–002), margen bruto (F003–004), EBITDA (F007), resultado operativo y neto (F010 y F013). Abrir gastos por naturaleza y distinguir coste recurrente. | Evolución mensual del margen bruto; seleccionar un mes para ver ventas, coste de lo vendido, gastos de estructura y variaciones en euros. | «¿Qué partida explica la caída de margen?» |
| I03 · Del beneficio al dinero | ¿Por qué gano dinero pero baja el banco? Flujo operativo (F045), inversión pagada, flujo libre (F049), conversión del EBITDA en caja (F050) y variación total de tesorería (F048). | Cascada con circulante, partidas sin efectivo, inversión y financiación según el puente elegido. Seleccionar una barra para abrir movimientos y residuo. | «¿La salida de caja es puntual o se ha repetido?» |
| I04 · Cobros, pagos y existencias | ¿Dónde está inmovilizado mi dinero? Clientes vencidos y vencido a más de 90 días (F036/F038), días de cobro, inventario y pago (F031/F033/F032), ciclo de caja (F034). | Barras de vencidos por antigüedad; abrir cliente y factura al corte. Pestañas de proveedores y existencias si la actividad las requiere. | «¿Qué cobros priorizarías y cuánto liberarían?» |
| I05 · Tesorería a 13 semanas | ¿Cuándo podría faltar dinero? Caja utilizable actual (F044), línea disponible (F056), mínimo de caja antes de financiación, menor colchón sobre la reserva (D08) y primera semana con déficit. | Líneas base y adversa con umbral cero. Pulsar una semana abre el calendario y permite desplazar un cobro o pago. | «¿Qué pasa si este cliente paga cuatro semanas tarde?» |
| I06 · Balance, solvencia y deuda | ¿Puedo sostener la deuda? Fondo de maniobra (F025), deuda neta (F059), deuda neta/EBITDA (F060), cobertura del servicio de deuda (F065) y principal por vencimiento (D11). | Barras de principal exigible por mes; abrir préstamo, cuota e intereses. Ver balance comparativo y separación corto/largo plazo. | «¿Qué vencimiento me deja menos margen de maniobra?» |
| I07 · Presupuesto, previsión y acierto | ¿Cómo cerraré el año y cuánto acertamos antes? Desviación de ventas y EBITDA (F069/F071), cierre esperado (F073), error histórico absoluto/porcentual (MAE/F074) y sesgo con unidad explícita. | Ventas reales frente al presupuesto congelado por mes; superponer previsión futura fechada en una vista con corte visible. Seleccionar una emisión original para contrastarla con el cierre. | «¿Por qué hemos revisado la previsión desde el mes pasado?» |
| I08 · Rentabilidad por cliente, producto o proyecto | ¿Qué parte del negocio deja margen? Según dimensión, margen de cliente y coste de servir (F079/F083), margen de producto (F100) o margen real/final previsto del proyecto (F091/F093). Mostrar también ventas, coste pendiente de asignación y cobertura. | Barras de margen atribuible por cliente; alternar producto o proyecto con su definición y base. Ver importe y porcentaje; abrir costes y horas. | «¿Qué cliente factura mucho y aporta poco después del reparto o del soporte?» |
| I09 · Inversiones y contrataciones | ¿Puedo asumir esta decisión? Desembolso inicial, diferencia de caja mínima con/sin decisión, aportación adicional necesaria para mantener la reserva, plazo de recuperación y valor actual neto (VAN) cuando haya flujos y tasa. | Dos líneas de caja con y sin decisión; cambiar fecha, coste o calendario de pagos y ver cuándo aparece la diferencia. | «Si compro esta máquina en marzo, ¿qué anticipo puedo pagar sin agotar la reserva?» |
| I10 · Valoración de la empresa | ¿Qué rango de valor se justifica y a qué retorno? Valor de operaciones, valor de los fondos propios frente al precio, margen de seguridad (V03), rentabilidad interna y múltiplo del inversor (V04). | Mapa de sensibilidad a tasa de descuento y crecimiento; seleccionar celda para abrir flujos, hipótesis, deuda y puente al capital. | «¿Qué tendría que cumplirse para justificar el precio que me piden?» |

**Presentación.** En portada mostrar tres cifras. En cada informe de detalle elegir hasta cuatro KPI destacados; el resto se abre en «Ver desglose». Cada tarjeta indica importe o porcentaje, unidad, corte, periodo comparable e impacto económico. La IA propone una acción o una pregunta para despejar la duda decisiva. Cobertura, conciliación y antigüedad de los datos acompañan al indicador. Sin presupuesto congelado se puede ver previsión y suspender la comparación presupuestaria. Sin un calendario y una tasa defendibles se pueden mostrar los desembolsos conocidos y dejar el VAN pendiente. En negocios de servicios sin inventario relevante se marcan como no aplicables las métricas de existencias.

**Criterio de entrega.** Un informe está listo cuando dispone de entrada en la navegación, al menos una gráfica fijable, tarjetas calculadas o estado explícito de dato faltante, desglose autorizado y una conversación que hereda la selección. Validar que el mismo KPI concilia entre portada, detalle y widget para la misma sociedad, fecha y versión. Verificar que cambiar la fecha del último cobro en I05 se refleja también en I01 una vez refrescado el cálculo. La demo suministrada cubre el caso de tesorería I05; los diez informes son el alcance especificado para la app.
