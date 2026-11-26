# Fase 05: fiscalidad

## 05a: marco fiscal y control F01

Control **preventivo** de coherencia contable-fiscal: no presenta declaraciones, no envía nada a la Agencia Tributaria ni es asesoramiento vinculante. Reutiliza el motor, el registro de controles, los permisos, los ajustes por cliente y los componentes de la aplicación; no añade librerías.

Decisiones de Sentidiño para esta entrega: alcance = marco más cruce de IVA contable; solo un administrador de Sentidiño verifica reglas; el territorio fiscal es obligatorio por cliente antes de evaluar nada.

### Qué hace

- **Ajustes fiscales por cliente** (Ajustes > Fiscalidad): territorio (península y Baleares, Canarias, Ceuta y Melilla, Álava, Bizkaia, Gipuzkoa, Navarra), criterio de caja, SII y prorrata. Lo no indicado queda como «sin indicar» (`NULL`): nunca se supone.
- **Registro de reglas normativas** (`tax_rules`, migración 0035): identificador y versión, jurisdicción, impuesto, base legal, fuente oficial, artículo, fecha de publicación y de entrada en vigor, vigencia, condiciones, excepciones, transitorias, evidencia exigida, revisor, aprobación y estado `draft`, `verified` o `retired`.
  - La **base de datos** impide que una regla `verified` carezca de base legal, fuente, artículo, entrada en vigor, revisor o fecha de aprobación.
  - Solo un usuario de Sentidiño (`sentidino_admin`) verifica, y el motor lo comprueba además de la interfaz. La fuente debe ser `https`.
  - Una regla solo se aplica si está verificada **y vigente** a la fecha. Un identificador repetido crea la versión siguiente en borrador; las versiones anteriores se conservan.
- **Matriz de obligaciones** (modelos 303, 390, 349, 111, 115, 200, 202 y 347): cada una está `pendiente` (sin territorio), `no aplica regla estatal` (régimen foral; y el IVA en Canarias, Ceuta y Melilla, donde el impuesto indirecto es otro), `sin regla verificada` o `aplicable` con las reglas que la activan. **Sin declaración cargada nunca se marca cumplimiento y no se muestra ninguna fecha límite**: ninguna fecha, tipo ni plazo está codificado.
- **Control F01, IVA repercutido contra la cuenta 477**: por cada factura de cliente publicada de los últimos 12 meses, compara la cuota del documento (con el signo del abono) con lo contabilizado en las cuentas 477 de la misma factura.
  - Una diferencia de hasta 0,05 € es **redondeo**: se cuenta, pero no abre hallazgo. Por encima de eso y de la materialidad del cliente es una diferencia material.
  - Solo se evalúa en península y Baleares. Sin territorio, «No probado»; en territorio foral, Canarias, Ceuta o Melilla, «No aplica» con su motivo.
  - Es coherencia contable interna: sin los impuestos y etiquetas fiscales de Odoo no comprueba tipos ni bases, y no concilia con ningún modelo porque no hay declaraciones cargadas. Por eso su clasificación de datos es «parciales».
- 24 controles implementados de 116.

### Endpoints del motor

`GET` y `PUT /bi-plus/fiscal/ajustes`, `GET /bi-plus/fiscal`, `POST /bi-plus/fiscal/reglas`, `POST /bi-plus/fiscal/reglas/{id}/verificar` y `/retirar`.

### Límites conocidos

- No hay recuperación documental de fuentes oficiales ni cita con hash de fuente: las reglas se registran a mano con su URL y su artículo.
- No hay calendario con fechas límite: solo puede venir de una regla verificada con su fuente, y todavía no se modela.
- Los cruces con declaraciones (303, 390, 349, SII), el impuesto sobre sociedades y las retenciones necesitan cargar las declaraciones y quedan para después.
- La identificación de las cuentas 477 usa el prefijo del Plan General Contable.

### Verificado

Motor: F01 sin territorio, forales y otros territorios, redondeo frente a diferencia material, abonos, factura sin cuota contabilizada y libro cuadrado; ajustes sin suposiciones; verificación (solo Sentidiño, regla incompleta, fuente no https, vigencia al revés, comprobación en base de datos); versiones; matriz por territorio, vigencia y estado. Web: esquemas (sin cumplimiento ni fecha sin fuente) y recorrido e2e (territorio, regla en borrador, verificación y matriz).

### Siguiente

05b: carga de declaraciones y conciliación con los modelos 303 y 390, y el puente del impuesto sobre sociedades, con las reglas ya verificadas.

Desde 05b-3 el territorio y el régimen son de cada empresa y tienen fecha de inicio (`tax_profiles`), no del cliente: ver [05b](05b-arquitectura.md).

Desde 05b-6 se pueden cargar a mano las declaraciones presentadas, con su versión eficaz por periodo: ver [05b](05b-arquitectura.md).

Desde 05b-8 se concilia el libro de IVA con el modelo 303 (F04) y se revisan las rectificativas (F10): ver [05b](05b-arquitectura.md).

Desde 05b-9 se concilian las retenciones del libro con los modelos 111 y 115 (F06): ver [05b](05b-arquitectura.md).

Desde 05b-10 hay un puente del resultado contable al importe a ingresar del impuesto sobre sociedades, con ajustes con soporte, y el control F08 contra el modelo 200: ver [05b](05b-arquitectura.md).

Desde 05b-12 se registran los pagos, compensaciones, aplazamientos y ajustes de cada deuda, con su evidencia: ver [05b](05b-arquitectura.md).

Desde 05b-13, `/bi-plus/fiscalidad` empieza por la situación fiscal del ejercicio —lo que falta para concluir, los controles y la deuda— y el asistente la consulta con `fiscal_resumen`: ver [05b](05b-arquitectura.md).
