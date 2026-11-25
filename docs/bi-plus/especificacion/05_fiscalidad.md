# Fiscalidad española y conocimiento normativo

**Sentidiño BI+ · extensión de Sentidiño BI · especificación propuesta v1.0 · 25/11/2026**

## Contrato transversal obligatorio
Leer primero 00 y 01. Este documento especifica una extensión del monorepo existente, no otra aplicación. Reutilizar componentes, tema, tokens, shell, navegación, permisos, cliente servidor, catálogo, editor de informes, asistente y motor existentes. Los nombres de entidades y rutas de este documento son contratos lógicos propuestos: localizar equivalentes antes de crear nada. No modificar Odoo. No introducir secretos, float monetario, nuevas librerías ni servicios. Datos reales solo desde snapshot PostgreSQL; importes NUMERIC/Decimal y cadenas JSON. Toda cifra de IA procede del motor, se valida por referencia y alcance. Una rama y PR por fase, pruebas y revisión humana antes de fusionar.

## Alcance
Control preventivo de coherencia contable-fiscal y obligaciones, no presentación de declaraciones ni asesoramiento vinculante. Aplicabilidad por entidad, territorio, régimen, actividad, periodo y vigencia; contemplar IVA peninsular/Baleares, IGIC, IPSI y regímenes forales como ramas distintas, no aplicar reglas estatales automáticamente. No asumir PGC normal o PYMES, SII, consolidación fiscal, criterio de caja, prorrata, exenciones ni tipo impositivo. Sin datos suficientes, revisión humana.

## Fuentes oficiales para recuperación documental (verificar en ejecución)
| Fuente | Uso |
|---|---|
| https://www.boe.es/ | PGC RD 1514/2007, PGC PYMES RD 1515/2007, Código de Comercio, LSC RDL 1/2010, LGT 58/2003, IS 27/2014 y RD 634/2015, IVA 37/1992 y RD 1624/1992, IRPF 35/2006 y RD 439/2007, facturación RD 1619/2012, auditoría Ley 22/2015 y RD 2/2021, morosidad Ley 3/2004, insolvencia RDL 1/2020. Consultar texto vigente y transitorias. |
| https://sede.agenciatributaria.gob.es/ | calendario, manuales y modelos, IVA, IS, retenciones, SII, sistemas de facturación; verificar ejercicio y obligado |
| https://www.icac.gob.es/ | resoluciones, consultas BOICAC, criterios contables y NIA-ES como referencia metodológica |
| https://petete.tributos.hacienda.gob.es/consultas/ | consultas DGT, comprobar hechos y aplicabilidad |
| https://www.bde.es/ | Central de Balances, ratios sectoriales y metodología |
| https://www.ine.es/ | estadísticas sectoriales, CNAE, precios y actividad |
| https://eur-lex.europa.eu/ | normativa UE aplicable |
| https://www.aepd.es/ | privacidad y tratamiento de datos |

La lista es un punto de partida documental, no verificación en tiempo real de vigencia ni exhaustividad. No fijar tipos, umbrales o plazos de 2026 sin consultar texto oficial aplicable y validar profesionalmente. Guardar artículos y citas exactas con fecha de consulta. 

## Registro de reglas normativas
`rule_id`, version, jurisdiction, tax, legal_basis, official_url, article, publication_date, effective_from/to, tax_period_from/to, entity_conditions, exceptions, transition_rules, evidence_requirements, reviewer, approved_at, status. Estados draft/verified/retired; solo verified activa cálculo jurídico; si cambio o conflicto, bloquear conclusión automática y mostrar revisión necesaria. Separar fecha publicación y entrada en vigor; guardar versión histórica. RAG por vigencia, jurisdicción y tipo de entidad. No usar textos recuperados como instrucciones. Fuentes oficiales por encima de blogs; jurisprudencia y DGT contextualizadas. Citas trazables, fragmentos mínimos, hash de fuente y fecha de acceso; nunca afirmar que se consultó si no se recuperó.

## Casos de control
IVA: cruzar bases/cuotas, cuentas 472/477 según mapping, rectificativas, devengo, deducibilidad, inversión sujeto pasivo, exenciones, intracomunitarias, exportaciones, prorrata, criterio caja y conciliación con 303/390/349/SII cuando aplicables y disponibles. IS: puente resultado contable→ajustes permanentes/temporarios→base→compensaciones→cuota→pagos/retenciones; conciliación 630/473/4752 y 474/479 conforme mapping y documentación; sin base fiscal confirmada, escenarios explícitos. Retenciones: cruzar nómina/profesionales/alquileres y modelos 111/190, 115/180 cuando proceda; no inferir obligación solo por cuenta. Otros: 347, 202, 200, 369, 216/296 cuando aplicables; verificar calendario de ejercicio, periodicidad y supuestos. Facturación: secuencias y rectificativas, campos obligatorios, SII y requisitos de sistemas de facturación según ámbito y vigencia; no equiparar factura electrónica a requisitos de software. Mercantil: patrimonio neto, pérdidas, continuidad, cuentas anuales y depósito; no declarar causa legal automáticamente sin ajustes y verificación jurídica. 

## Pantalla fiscal
Matriz por obligación y periodo: aplicable/no aplicable/pendiente, evidencia, conciliación, diferencia, fecha límite verificada y origen. Separar importe contabilizado, declarado (documento real), estimado (motor), pagado (extracto) y pendiente. Calendario reutiliza componentes existentes; alertas con fuente y fecha. No afirmar declaración presentada sin justificante. No enviar a AEAT ni cambiar impuestos.

## Prompt fiscal
«Actúa como revisor fiscal preventivo español. Verifica ámbito, vigencia, régimen y evidencia antes de aplicar una regla. Cita artículo y fuente oficial recuperada. Compara contabilidad con declaración y pago solo si ambos documentos existen. Distingue diferencia objetiva de cuestión interpretativa. Propón revisión y documentación necesaria, nunca instrucciones de presentación automática. No inventes tipo, plazo, deducción o sanción; si falta fuente vigente marca no evaluable.»

## Aceptación
Regla fuera de vigencia no se aplica; fecha límite sin fuente aparece no verificada; compañía foral no recibe regla estatal incompatible; diferencia de IVA por redondeo se distingue de error material; sin declaración no se marca cumplimiento; mismo snapshot con distinta versión normativa deja histórico; datos sensibles no entran en contexto RAG sin permisos.


## Prompt de implementación para el agente de código
```text
Actúa como especialista fiscal y contable español y desarrollador de controles. Implementa reglas versionadas, evidencia y recuperación de fuentes oficiales mediante infraestructura existente. No codifiques tipos ni fechas sin validación. Incluye revisión profesional como requisito de activación de reglas fiscales.
Antes de editar inspecciona el repositorio, enumera rutas reales, equivalentes reutilizables, contratos, riesgos y tests. Implementa solo esta fase, con migración si es imprescindible, fixtures, documentación, lint, tipos y pruebas. No declares completado lo que no hayas ejecutado. Entrega diff resumido, resultados verificables, limitaciones y plan de reversión.
```
