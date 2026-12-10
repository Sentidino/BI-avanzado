# Análisis financiero II · Previsiones, memoria y paneles reproducibles

**Contrato v1.0** · Nombres de interfaces orientativos. Adaptar al lenguaje, transporte, catálogo y almacenamiento ya utilizados. El resultado visible, el aislamiento de datos, la trazabilidad y la reproducción de las pruebas son los criterios de compatibilidad.

## 1. Ejecución de una consulta

| Paso | Entrada y salida | Responsabilidad |
|---|---|---|
| Resolver el contexto | Sesión + selección activa → perímetro efectivo, zona horaria, moneda, permisos y datos disponibles | Backend. Una solicitud de grupo con sociedades inaccesibles devuelve «perímetro parcial». No publicar un total de grupo incompleto. |
| Interpretar la pregunta | Pregunta + contexto autorizado + catálogo → intención y parámetros propuestos | IA. Pedir aclaración solo ante ambigüedad que cambie la decisión. Una repregunta conserva el contexto autorizado de la consulta anterior. |
| Validar y calcular | Plan → consulta normalizada → resultados, evidencias, puntos y controles | Backend. Resolver fechas, comprobar compatibilidad de segmentación, calcular importes y diferencias con precisión decimal, sin SQL generado por la IA. |
| Explicar | Paquete autorizado + recuerdos vigentes → objeto narrativo | IA. El servidor comprueba referencias, cifras, permisos y coherencia de fechas con el resultado. Si falla, reintentar una vez y usar plantilla determinista con los hechos disponibles. |
| Mostrar y fijar | Narración + especificación de gráfico + definición de consulta → confirmación en panel elegido | Frontend y backend. El usuario ve la sociedad y el periodo que guardará. La tarjeta del panel se recalcula aun si el servicio de IA está indisponible. |

**Interfaz de lectura.** Registrar un catálogo permitido por instalación. Para cada métrica declarar fórmula, versión, grano (saldo, flujo, ratio), dimensiones, unidad, controles, requisitos de fuente y enlazador a evidencia. En Odoo usar adaptadores existentes para apuntes publicados, conciliaciones, facturas, vencimientos, inventario y pedidos según permisos efectivos. Consultar contratos o cargas autorizadas de la app para líneas de crédito, caja restringida, reserva o precio de inversión. El mayor contable por sí solo no acredita una línea disponible.

**Controles que producen una salida parcial.** Si el balance no cuadra, bloquear las conclusiones de solvencia dependientes. Sin coste fiable de producto, ofrecer ventas y dejar el margen pendiente. Si hay un cambio de divisa sin tipo verificable, marcar el total convertido como indisponible. Si la fuente se retrasa, indicar última sincronización y fecha efectiva del dato. Cada comprobación genera un código con el que explicar la limitación en lenguaje sencillo.

## 2. Motor predictivo y escenarios

| Horizonte | Método inicial | Evidencia y salida |
|---|---|---|
| Caja directa semanal, 13 semanas | Partir de saldo conciliado utilizable. Por fecha de caja, añadir cobros pendientes y otras entradas ejecutables; restar proveedores, personal, impuestos, inversión, intereses y principal; añadir financiación efectivamente dispuesta. Pasar saldo final al periodo siguiente. | Calendario de documentos y pagos recurrentes por sociedad. Mostrar mínimos, primer déficit, recuperación y principales partidas. Recalcular a diario ante un posible descubierto intrasemanal. |
| Ventas y margen, mensual, hasta 24 meses | Referencia simple documentada: último periodo completo o mismo mes del año anterior según estacionalidad comprobable. Comparar con métodos basados en volumen × precio, cartera firme y capacidad. Para margen usar ventas y costes proyectados coherentes, incluidos escalones de coste. | Histórico mensual preferente de 24–36 meses. Con poca historia, ofrecer cartera firme y escenarios identificados. El horizonte visible depende del soporte disponible. |
| Plan integrado e inversión | Encadenar PyG, balance y flujos mensuales por hasta 24 meses. Proyectar anualmente para valoración, habitualmente cinco años o hasta alcanzar una economía sostenible con supuestos documentados. | Conciliar variación de caja, saldos de deuda y circulante. Proyectar reinversión, financiación e impuestos por calendario. Mostrar valor sensible a tasa, crecimiento y capacidad. |

**Tesorería.** Holgura semanal = caja utilizable final + línea comprometida y elegible aún sin disponer − reserva operativa. Al disponer 50.000 € de una línea, el banco aumenta y la parte disponible cae en la misma cuantía. Controlar las fechas de expiración. Si una factura está parcialmente cobrada, solo proyectar el importe pendiente al corte. Identificar con claves de origen la misma venta a través de oportunidad → pedido → factura → cobro. Cambiar la fecha de un cobro lo mueve entre semanas por el mismo importe. Un impago reduce el total cobrable y merece un escenario distinto.

**Ejemplo de 13 semanas.** Usar el archivo de prueba. A partir de 400.000 € de caja libre, línea elegible de 100.000 € y reserva de 150.000 €, el escenario adverso traslada un cobro de 220.000 € de la semana 7 a la 11. En la semana 7 todavía quedan 15.000 € antes de usar la línea, aunque faltarían 35.000 € para mantener la reserva incluso contando esa línea. En la 8 la caja antes de usarla sería −10.000 € y la holgura −60.000 €. El riesgo es distinto para quien necesita pagar y para quien necesita conservar una reserva de seguridad. Mostrar ambas cantidades con sus etiquetas.

**Escenarios.** Conservar un conjunto de supuestos versionado: unidad, magnitud, fuente, titular, fecha de aprobación, alcance, vigencia y clave del evento afectado. Base, adverso y favorable son escenarios condicionales. Una copia editada conserva el vínculo con su versión de origen. Cuando una factura deja de estar abierta, expira un supuesto vinculado a ella: mostrar «escenario pendiente de revisión» y ofrecer actualizarlo. Evitar aplicar un retraso antiguo a la siguiente factura del mismo cliente.

**Evaluación antes de publicar un modelo.**

1. Congelar por fecha de emisión el conjunto de datos, supuestos, definición y resultado. Distinguir fecha efectiva de negocio y fecha en la que el sistema conoció el dato. En las pruebas de origen móvil, ajustar solo con información disponible en cada fecha y predecir los siguientes h periodos.
2. Comparar candidato y referencia simple sobre los mismos cortes y horizontes. Registrar n de periodos evaluados y cobertura de datos. Error en euros = previsto − real. Error absoluto medio (MAE) = media de valores absolutos de ese error; sesgo = media del error con signo. Para series de importes mostrar también WAPE = suma de errores absolutos / suma de valores reales absolutos si esta última es positiva. Para margen usar error en puntos porcentuales. Para caja registrar también alertas omitidas y falsas de ruptura de reserva y error en la primera semana afectada.
3. Definir junto con el responsable financiero, por métrica y horizonte, muestra mínima, tolerancias absolutas, coste del falso negativo y criterio de promoción. Conservar configuración versionada. Conservar la referencia si el candidato no mejora fuera de muestra bajo esos criterios. Si todavía no hay cierres evaluables, mostrar «precisión histórica pendiente».
4. Un intervalo predictivo requiere nivel declarado, método y cobertura empírica por horizonte. Si se degrada frente al objetivo configurado o falta muestra, retirar la probabilidad y mostrar escenarios. Un cambio estructural, apertura de centro o pérdida de cliente obliga a revisar comparabilidad. Mostrar error pasado como orientación, sin prometer que se repetirá.

Fundamento de comparación temporal, métodos simples, error e intervalos. [Hyndman y Athanasopoulos, Forecasting: Principles and Practice, cap. 5](https://otexts.com/fpp3/toolbox.html).

## 3. Memoria financiera que aprende de los cierres

Separar documentalmente el **hecho** (la empresa cobró determinada factura una fecha concreta), la **hipótesis** (podría demorarse una campaña), la **decisión** (se negoció un anticipo) y el **resultado verificado** (entró una cantidad en el banco). El conocimiento metodológico reutilizable procede del catálogo financiero y de fuentes profesionales documentadas. La experiencia específica solo se aplica dentro del perímetro y las condiciones en que se observó.

| Entidad lógica | Campos imprescindibles | Ciclo de vida |
|---|---|---|
| Cierre o captura de datos | tenant, conexión, sociedad, periodo, conocido_desde, versión, cobertura, estado y evidencia | Congelar la versión original. Una reapertura conserva la versión anterior y registra el nuevo cierre. |
| Emisión de previsión | ID, corte, horizonte, versión del modelo y supuestos, instantánea de origen, importes por periodo, método, referencia | Inmutable. Al vencer cada horizonte enlazar con el real verificado y calcular desviación. |
| Recuerdo financiero | ID, alcance, tipo, texto corto, magnitud/unidad, evidencia, detectado_en, vigencia, estado, autor, revisión previa | Hecho conciliado puede registrarse automáticamente por evento único; afirmación manual o inferida entra como propuesta. Confirmar, corregir, caducar o retirar desde la interfaz. |
| Acción y desenlace | ID de hipótesis/recuerdo, decisión, responsable, plazo, impacto estimado, coste, ejecución, resultado verificado y soporte | Una propuesta comunicada no acredita ejecución. Comparar fechas e importes después del cierre. Atribuir causalidad únicamente con prueba suficiente. |

**Recuperación para una pregunta.** Filtrar primero por permisos actuales, sociedad, fecha de conocimiento, vigencia, segmento y naturaleza de la decisión. Priorizar registros confirmados con evidencia, recientes y comparables. Incluir una contradicción material aunque tenga menor similitud textual. Deduplicar por evento. Devolver al modelo un extracto mínimo con identificador y fecha. Cualquier índice vectorial y caché se particiona por cliente y aplica los mismos permisos que la lectura del original. Una baja de permisos o retirada de un recuerdo invalida copias derivadas conforme a la política de retención de la app.

**Caso de aprendizaje (ficticio).** El 1 de marzo la versión A esperaba 80.000 € de cobros en marzo. El cierre conciliado verifica 65.000 €. El error es +15.000 € de sobreestimación. En abril se comprueba que una factura de 12.000 € se pagó tarde. Se pueden atribuir 12.000 € del desfase a ese documento; los 3.000 € restantes siguen en investigación. Probar un nuevo supuesto de cobro para esa cartera en cortes posteriores; publicar su efecto solo tras evaluarlo. Al preguntar por la decisión de marzo, recuperar lo que entonces se sabía. Al preguntar qué se aprendió, incluir la evidencia de abril. Si se reabre el cierre, mostrar qué evaluación se ha revisado.

## 4. Contrato entre cálculo, explicación y gráfica

**Paquete de resultados del backend.** Incluir run_id, tenant y perímetro efectivo, corte, periodo comparable, moneda, moneda de origen si procede, fecha de sincronización, fuentes, estado de conciliación, versión de cálculo y de supuestos. Cada hecho contiene ID, etiqueta, valor decimal o nulo, unidad, comparación calculada, cobertura, fecha y referencias de evidencia. Cada serie declara grano, eje y unidad y entrega puntos con fecha o categoría, valor, estado real/previsto y escenario. El backend resuelve enlaces autorizados al abrir detalle. La API puede usar decimales como cadenas normalizadas para conservar precisión y convertirlos para el renderizado.

**Contrato de narración.** Todas las claves del ejemplo siguiente son obligatorias. Son enumeraciones cerradas: status = ok, partial, missing o clarify; las cuatro colecciones facts, hypotheses, actions y limits aceptan cero elementos. Una limitación es una cadena de texto. chart_ref y follow_up admiten cadena o nulo. actions admite impacto nulo si está pendiente de simular. Validar el objeto con claves cerradas en la integración. Cada referencia debe existir en el paquete autorizado de la misma ejecución. El gráfico se construye con los puntos calculados, también si se usa la respuesta de respaldo.

```json
{
  "run_id": "demo-run-13s",
  "status": "ok",
  "answer": "Si el cobro se retrasa cuatro semanas, caerías por debajo de tu reserva en la semana 7.",
  "facts": [
    {"text": "El mayor déficit sobre la reserva sería de 60.000 € en la semana 8.", "fact_ids": ["downside_min", "downside_argmin"], "evidence_ids": ["schedule_v1", "line_v1", "reserve_v1"]}
  ],
  "hypotheses": [
    {"text": "El escenario desplaza un cobro de 220.000 € a la semana 11.", "basis_ids": ["delay_v1"], "check": "Confirmar con el cliente la fecha de abono."}
  ],
  "actions": [
    {"text": "Confirmar ese cobro y simular un anticipo si se mantiene el retraso.", "owner": "Tesorería", "due": "Antes de la semana 7", "impact_fact_id": null, "condition": "Importe neto, fecha de abono y coste pendientes de confirmar."}
  ],
  "chart_ref": "headroom_by_week",
  "chart_caption": "Mira dónde la línea del escenario adverso cruza el cero.",
  "limits": [],
  "follow_up": "¿Qué anticipo permitiría mantener la reserva?"
}
```

En una salida parcial, conservar los hechos acreditados. Si status es missing o clarify y faltan puntos verificables, chart_ref y chart_caption son nulos. El panel nunca debe presentar como explicación vigente el texto de una ejecución anterior cuando hayan cambiado los valores.

## 5. Qué significa fijar la consulta en JSON

**Se conserva** pregunta original, definición y versión de métrica, empresa, modo de corte, ventana, supuestos, escenarios, segmentación y gráfico. **Se actualiza** el resultado al llegar datos nuevos o al pulsar «Actualizar». El objeto canónico no incluye credenciales, instrucciones al modelo, SQL, datos crudos de facturas ni cifras del gráfico. En un sobre gestionado por el servidor guardar widget_id, panel_id, propietario, versión de revisión, fechas, permisos y orden del panel. Guardar la ejecución, sus referencias de evidencia y su instantánea con identidad distinta. Así se puede abrir tanto la vista actual como «Ver el informe emitido aquel día».

- **Corte móvil.** latest_valid_cutoff elige el último corte válido común de todas las fuentes obligatorias de esa consulta. Mostrar la fecha resuelta. Para caja, arrancar con saldo conocido en ese corte y agrupar los 13 tramos posteriores sin solaparlos; si la primera semana es parcial, etiquetar su intervalo. En series mensuales trailing usar los últimos cierres completos, incluido el mes de corte si está cerrado.
- **Corte fijo.** fixed + date mantiene fecha de negocio. Si se reabre ese ejercicio, el resultado puede cambiar. Para reproducir las cifras publicadas usar la ejecución emitida con sus versiones, captura y fecha de conocimiento.
- **Validación.** Validar consulta_fija.schema.json (JSON Schema Draft 2020-12 con validación de formatos). Después comprobar contra catálogos reales zona IANA, moneda, IDs accesibles, cardinalidad del perímetro, informe disponible, dimensiones del KPI y compatibilidad del conjunto de supuestos. Ejemplo: company exige exactamente una sociedad. Consolidated exige un perímetro autorizado y eliminaciones disponibles. Rechazar proyectos o clientes como filtro de saldo bancario global; la simulación del cliente se identifica en los supuestos. Para D08 semanal exigir umbral cero rotulado; para importes sin referencia, umbral nulo y etiqueta «Sin umbral». Evitar guardar una serie que el backend no sabe recalcular.
- **Filtrado.** segments usa listas vacías para «todos los autorizados» dentro del perímetro fijado. El panel no cambia de sociedad al cambiar el selector global. Mostrar la sociedad fijada en el título secundario. Un escenario por factura puede dejar de ser aplicable al avanzar el corte; mostrar ese estado al refrescar.
- **Guardar.** Verificar permisos de edición y lectura, normalizar claves y colecciones sin alterar el orden visual acordado. Usar clave de idempotencia por operación y transacción para guardar definición y vínculo al panel. Reintentar el mismo clic devuelve el mismo widget. Una edición incluye versión esperada; si otra persona editó antes, mostrar conflicto y conservar ambas intenciones hasta resolverlo.
- **Refrescar.** Resolver ámbito y permisos de nuevo, validar la versión de plantilla y supuestos, ejecutar y reemplazar atómicamente el último resultado correcto. Clave de caché incluye tenant, perímetro, permisos efectivos, hash canónico, corte resuelto y revisiones de datos. Ante fallo temporal mostrar «Última ejecución válida» con fecha a quien siga autorizado. Si se revoca acceso, ocultar datos y caché inmediatamente.
- **Evolución.** Si una versión de fórmula o plantilla se retira, migrar con equivalencia comprobada o marcar «Requiere revisión». Mantener pregunta y último informe histórico conforme a los permisos. Una consulta nueva que aún carece de plantilla se puede discutir en chat; ofrecer guardar cuando disponga de definición reproducible.
- **Accesibilidad.** Misma consulta para gráfica y tabla. Soportar teclado, lectura textual del mínimo, etiquetas y unidad visibles. En sensibilidad, ocultar las celdas financieramente inválidas y explicar el motivo.

El esquema del paquete valida quince plantillas. Los alias de métrica del JSON se enlazan con el catálogo real de Sentidiño BI. En particular, D08.weekly_headroom es la serie de holguras y D08 es su mínimo. El refresco ejecuta una plantilla autorizada, con versión fijada; el texto de la pregunta solo sirve de etiqueta y contexto. [Especificación de JSON Schema 2020-12](https://json-schema.org/draft/2020-12).

Las gráficas iniciales de los diez informes se vinculan a las siguientes plantillas: I01 monthly_net_result, I02 monthly_margin, I03 profit_to_cash, I04 overdue_by_bucket, I05 weekly_liquidity, I06 debt_maturities, I07 sales_vs_budget, I08 segment_margin, I09 cash_with_decision e I10 investment_sensitivity. Para sales_vs_budget, assumption_set_version identifica la versión congelada del presupuesto. Para cash_with_decision, identifica el expediente y sus flujos incrementales aprobados. Para segment_margin, el servidor resuelve la definición por dimensión (F079 por cliente, F091 por proyecto, margen atribuible en euros por producto y F100 en el detalle porcentual), con cobertura y coste sin asignar. El calendario de deuda usa principal contractual conocido al corte y respeta la versión de datos de cada ejecución. Deshabilitar una plantilla hasta que esté implementada y verificada contra los datos de la instalación.

## 6. Pruebas que debe pasar la implementación

| Entrada o acción | Resultado comprobable |
|---|---|
| Archivo de tesorería con escenario base y retraso | Gráfica y tabla presentan los 13 puntos del archivo en EUR. Mínimo base 160.000 €. Adverso: primera falta de reserva semana 7, peor punto −60.000 € semana 8, regreso sobre el umbral semana 11. Ambos escenarios terminan con idéntica caja. |
| Caso ficticio anterior, mitigación: mover 60.000 € netos de la semana 11 a la 7 sin costes | Holgura adversa en semanas 7, 8, 9 y 10 = 25.000, 0, 45.000 y 30.000 €. Desde la 11 coincide con el adverso original. Si hay comisión, recalcular su efecto por fecha. |
| CFO 480.000 €, capex pagado 650.000 €, EBITDA 1.100.000 € | C03 = −170.000 € y C02 = 43,64 %. La explicación vincula ambas cifras con sus propios componentes. |
| Factura de 100 €, vencida el 15/12, cobra 40 € el 20/12 y 60 € el 10/01 | Al 31/12 quedan 60 € y lleva 16 días vencida. Al 31/01 quedan cero. Una reapertura conserva la emisión original. |
| Empresas con ventas/EBITDA 100/20 y 900/90, sin eliminaciones necesarias | Margen conjunto = 11 %. Si falta acceso a una entidad, bloquear el dato consolidado y explicar el perímetro parcial. |
| Falta conciliación o saldo inicial; falta precio en valoración | Caja prevista indisponible o provisional según la fuente; mostrar obligaciones conocidas y la evidencia decisiva. Sin precio, puede haber rango de valor con soporte; queda pendiente la conclusión sobre la oferta. |
| Descuento y crecimiento terminal iguales | Bloquear perpetuidad y celda afectada. Si EBITDA ≤ 0, no calcular múltiplo EV/EBITDA; mostrar otros enfoques disponibles. |
| Error histórico medido con un dato que solo se supo después del corte | La validación temporal excluye el dato al entrenar. El cierre posterior sí entra como real al evaluar la emisión. |
| Un recuerdo de otra sociedad, retirado, vencido o aún desconocido en esa fecha | No llega al contexto de cálculo. Una corrección autorizada crea revisión; puede recuperarse el antecedente válido para un análisis histórico autorizado. |
| Misma definición, tras cambiar la fecha de un cobro en origen | El widget se refresca y refleja el nuevo valor o la invalidez del supuesto. La pregunta, el hash de definición y el informe anterior conservan su identidad. |
| Doble clic, caída de la IA, conflicto de edición o acceso revocado | Una sola tarjeta, cálculo y texto de respaldo, conflicto explícito y ocultación tras la revocación, respectivamente. Repetir pruebas también mediante acceso directo al ID y a la evidencia. |
| Alias inexistente, formato de fecha inválido, gráfica no válida para su plantilla o campo arbitrario extra | Rechazo antes de persistir o calcular. La UI explica qué cambiar. Un resultado sin puntos no dibuja una línea de ceros. |

**Aceptación por la persona usuaria.** Sin consultar un manual debe poder explicar en sus propias palabras cuándo aparece el problema, qué cifra seguir, qué dato podría cambiar la conclusión y cómo volver a ver el mismo análisis en su panel. Verificarlo sobre el caso controlado y después sobre una sociedad real autorizada con al menos un cierre conciliado.

## 7. Control verificable de las respuestas y las gráficas

Mantener una tabla de afirmaciones por ejecución con ID, tipo (observado, declarado, estimado, hipótesis), fecha y referencias. Para importes, tasas, fechas y extremos relevantes, pedir a la IA referencias a hechos concretos y renderizar el valor desde el servidor mediante marcadores. Por ejemplo, la plantilla «El menor colchón es {downside_min} en la semana {downside_argmin}» se completa con el resultado autorizado en esa ejecución. Conservar también los valores originales del usuario en un espacio de declaraciones. Una declaración sin verificar no sustituye al valor del ERP.

Para el texto libre, comprobar que el hecho respalda la frase completa: entidad, concepto, unidad, dirección, signo, periodo, escenario y relación mayor/menor. La coincidencia de una cifra suelta es insuficiente. La capa de revisión narrativa complementa el control determinista. Si no puede validar una frase, sustituirla por texto de plantilla apoyado en hechos o reconocer la limitación. Registrar correcciones y fallos sin enviar documentos innecesarios al modelo.

| Prueba de conversación y visualización | Aceptación |
|---|---|
| El usuario pregunta «¿por qué aquí?» tras seleccionar la semana 8 y luego cambia de sociedad | Conservar el ámbito de análisis de forma explícita o solicitar nueva selección. Nunca mezclar el punto de una sociedad con evidencia de otra. |
| Se conoce un crecimiento del 10 % en ventas y un crecimiento del 2 % en caja | Rechazar «la caja creció un 10 %»: la cifra existe, pero pertenece a otro concepto. |
| El usuario afirma que el cliente pagará mañana y el vencimiento documentado es posterior | Registrar promesa fechada como declaración y simularla en copia. Mostrar las dos fechas y comprobar el abono después. |
| Solo hay datos de nueve de doce meses y se solicita el total anual | Mostrar subtotal para nueve meses con cobertura o previsión rotulada si el modelo puede sustentarla. La gráfica deja huecos en el histórico. |
| Se pide un margen excluyendo penalizaciones | Mostrar importe contable, ajuste con signo y fuente, regla de inclusión, resultado ajustado y reconciliación. Una exclusión sin evidencia se trata como supuesto. |
| La fuente demuestra un desplazamiento de cobro pero no explica por qué el cliente se retrasó | Comunicar el efecto en caja. Si la causa operativa cambia la acción propuesta, preguntar por ella y solicitar soporte. |
