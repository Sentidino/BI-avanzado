# AF2-03 · Plantilla `weekly_liquidity`: tesorería a 13 semanas (I05)

Primera plantilla activa de «Análisis financiero II». Responde a **«¿cuándo podría faltar dinero?»** para una empresa, con dos cantidades distintas porque no es lo mismo necesitar pagar que querer conservar un colchón:

| Cantidad | Cómo se calcula |
| :--- | :--- |
| **Caja antes de financiación** | Caja utilizable (saldo contable de caja y bancos menos caja restringida) más los cobros y menos los pagos previstos de cada semana, sin usar ninguna línea de crédito |
| **Colchón (holgura)** | Esa caja, más la línea de crédito elegible aún sin disponer, menos la reserva operativa. Su mínimo en las 13 semanas es el «menor colchón» (D08) |

Se ejecuta con `POST /af2/run` (`plantilla: "weekly_liquidity"`) y devuelve un paquete de resultados ([01-ejecuciones.md](01-ejecuciones.md)). La pantalla y la tarjeta de «Mi dashboard» están en [04-consulta-fija.md](04-consulta-fija.md); la conversación llega con AF2-06.

## De dónde sale cada dato

| Dato | Fuente |
| :--- | :--- |
| Saldo inicial | Saldo contable de caja y bancos de la empresa al corte (métrica `tesoreria`). No se mide la conciliación bancaria: el paquete lo dice (`conciliacion: "no_medida"`) |
| Cobros y pagos | El mismo calendario de «Previsiones» (`engine/forecast/treasury.py`, escenario esperado): facturas pendientes en su vencimiento corregido por el retraso medio real de cada contacto, nóminas, facturas habituales e IVA trimestral. **Solo de la empresa** |
| Reserva, líneas y caja restringida | Ajustes → Liquidez ([02-liquidez.md](02-liquidez.md)), **lo vigente al final de cada semana**: una póliza que vence en la semana 5 deja de contar desde la 5 |

No incluye ventas ni compras aún sin facturar (salvo las habituales), retenciones ni impuesto sobre sociedades, como «Previsiones».

## Semanas

La semana 1 empieza **al día siguiente del corte** y cada una dura siete días; el punto de cada semana lleva la fecha de su último día. Lo que cae más allá de la semana 13 no se cuenta.

## Escenarios y supuestos

- **Base**: el calendario tal cual.
- **Adverso** (`downside`): el calendario con un **conjunto de supuestos** aplicado. Hoy hay un tipo de supuesto, `mover`: una partida (un cobro o un pago), entera o en parte, pasa a otra fecha **por el mismo importe**. Con él se expresan un retraso («el cliente paga cuatro semanas tarde») y una mitigación («adelantar 60.000 € de la semana 11 a la 7»). Mover no cambia el total: los dos escenarios acaban con la misma caja, salvo que algo salga del horizonte. Un impago (reducir el total) será otro tipo de supuesto.
- Un conjunto se guarda con `POST /af2/supuestos` y se usa con el parámetro `supuestos` de la plantilla. **No se modifica**: editarlo es guardar otra versión que apunta a la anterior (`origen`). El paquete lleva su etiqueta (`supuestos-<id>-v<versión>`), que es el `assumption_set_version` de la consulta fija.
- **Un supuesto caduca** si su partida ya no está en el calendario (la factura se cobró o se anuló) o si pide mover más de lo que queda: no se aplica, el resto sí, y el paquete lleva la limitación `supuesto_caducado` con la clave afectada. No se traslada el retraso a otra factura del mismo cliente.
- Cada partida tiene una **clave** estable (`factura:<id de Odoo>` para una factura; tipo, fecha y contacto para lo estimado). Las 40 mayores partidas del horizonte van en las evidencias del paquete con su clave, fecha, semana e importe: es lo que usará el simulador (AF2-08).

## Hechos del paquete

Al corte: `saldo_bancos`, `caja_restringida`, `caja_utilizable` (F044), `linea_disponible` (F056), `reserva`, `liquidez_disponible` (D07) y `holgura_hoy`.

Por escenario (`base_…` y `downside_…`): `caja_final`, `caja_min` (F054) y `caja_argmin`, `semanas_caja_negativa`, `min` (D08) y `argmin`, `semanas_bajo_reserva`, `brecha` (F055: lo que falta para conservar la reserva) y, solo si ocurren, `primera_caja_negativa`, `primera_bajo_reserva` y `recuperacion`.

Series: `caja_base`, `holgura_base`, `caja_downside` y `holgura_downside`. Gráficas: `headroom_by_week` (umbral cero, «Reserva operativa cubierta») y `cash_by_week` (umbral cero, «Caja a cero»).

## Salidas parciales

| Situación | Qué se devuelve |
| :--- | :--- |
| Sin reserva registrada | La caja y su gráfica. `reserva`, `holgura_hoy` y los mínimos de colchón quedan a `null`; no hay serie ni gráfica de colchón. Limitación `sin_reserva_operativa` |
| Sin líneas vigentes | El colchón se calcula con la caja antes de financiación. `linea_disponible` queda a `null`. Limitación `sin_lineas_de_credito` |
| Sin apuntes de caja y bancos en esa empresa | Estado `missing`, `caja_utilizable` a `null` y limitación `sin_saldo_inicial`. No se dibuja una línea de ceros |
| Supuesto que ya no vale | Se aplica el resto. Limitación `supuesto_caducado` |

## «Previsiones» también es de la empresa seleccionada

Decisión 9 del inventario. `GET /forecasts?empresa=` calcula la tesorería en el momento solo para esa empresa (saldo, facturas pendientes, nóminas, habituales e IVA). La interfaz (`lib/forecasts.ts`) pasa la empresa seleccionada en la cabecera, también a los avisos y al asistente. Con «Todas las empresas» se enseña la suma guardada, como antes.

Las **series mensuales** (cierre del año) siguen sumando todas las empresas: se precalculan con modelos estadísticos y pasarlas a una empresa es otra tarea (MULTI-2). La pantalla lo avisa.

## Qué no hace

- No explica nada en texto: la narración verificada es AF2-05 y la conversación, AF2-06.
- No hay escenario favorable (`upside`) ni supuestos de impago, coste o financiación nueva.
- No simula disponer de la línea: enseña la caja antes de usarla y el colchón contando con ella.
- No baja a detalle diario ni avisa de un descubierto dentro de la semana.
- No mide el acierto: cada ejecución queda guardada con su corte, y con eso se medirá en AF2-13.

## Verificado

`tests/test_af2_tesoreria.py` (10):

- **Caso del paquete** (`paquete/prueba_tesoreria_13_semanas.json`): las 13 semanas de caja y de colchón, base y adverso; mínimo base 160.000 €; adverso bajo reserva desde la semana 7, peor punto −60.000 € en la 8, caja negativa en la 8 y recuperación en la 11; los dos escenarios acaban con 320.000 €.
- **Mitigación del documento 03**: adelantar 60.000 € de la semana 11 a la 7 deja el colchón adverso de las semanas 7 a 10 en 25.000, 0, 45.000 y 30.000 €, y desde la 11 igual que sin mitigar.
- **Caso del PDF** (cap. 19): caja 300, restringida 80, línea 150 y caja mínima 100 → colchón 270.
- Límites de las semanas; línea que vence a mitad de horizonte; sin reserva no hay colchón pero sí caja; supuestos caducados, pagos que conservan su signo y movimientos parciales.
- Con el libro de pruebas de dos empresas: sin reserva ni líneas, salida parcial con la caja (12.875 €); la suma de los saldos de las dos empresas es el saldo de todas y sus calendarios no comparten partidas; con reserva de 3.000 €, póliza de 5.000 € con 1.000 € dispuestos y 875 € restringidos, 12.000 € utilizables y 13.000 € de colchón; al retrasar cuatro semanas el mayor cobro, falta exactamente ese importe entre la semana original y la nueva y los dos escenarios acaban igual; versión nueva de un conjunto y supuesto caducado; conjuntos de otra empresa o mal escritos, rechazados.

`tests/test_forecast.py`: la tesorería por empresa de «Previsiones» (12.875 € en la empresa 1; la suma de las dos empresas coincide con la de todas en saldo y en cobros de cada escenario).

No probado con un Odoo real.
