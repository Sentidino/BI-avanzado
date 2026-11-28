# Seguridad de BI+ (08a)

Qué impide que un cliente vea o toque datos de otro, que alguien sin permiso escriba, o que un dato
personal acabe donde no debe. Cada afirmación de este documento tiene una prueba que falla si deja de ser
cierta; abajo está la tabla endpoint → prueba.

## Capas

1. **Secreto del motor.** Todo router cuelga de `require_engine_secret` (`X-Engine-Secret`). Solo
   `GET /health` es público y no devuelve datos. `/docs`, `/redoc` y `/openapi.json` no se publican.
2. **Cliente de la sesión.** Cada ruta pide `X-Tenant-Id` (UUID válido) salvo tres de infraestructura
   (`/status`, `/templates`, `/odoo/models`) que dan lo mismo a todos y no llevan datos de nadie.
3. **Filtro por `tenant_id` en toda sentencia SQL.** El escáner de SQL (`test_aislamiento_sql.py`) recorre
   el código de BI+ y de clientes, y falla si una sentencia toca una tabla con `tenant_id` sin
   mencionarlo. Hay una excepción revisada (el recuento de `audit_findings`, cuya cláusula lleva
   `f.tenant_id = :t`).
4. **Identificadores de otro cliente.** Un identificador adivinado de otro cliente da 404, igual que uno
   que no existe, y no modifica nada (`test_bi_plus_aislamiento.py`). El segundo cliente de la prueba es
   real (con su fila y su administrador de Sentidiño), así que el rechazo no puede deberse al rol.
5. **Roles y capacidades en la web.** Las acciones de servidor son endpoints que cualquiera puede invocar:
   la guarda estática (`server-actions-guard.test.ts`) exige que cada una compruebe sesión, rol o
   capacidad en su cuerpo (o en un ayudante del mismo archivo). Las excepciones están escritas con su
   motivo: `login`, `setup` y `logout`. El motor confía en el llamante firmado.
6. **Borrado y exportación.** Las tablas se descubren por la columna `tenant_id`, así que las nuevas
   (`report_runs`, `report_narratives`, `dashboard_pins`, escenarios…) entran solas.
   `test_tenant_data.py` comprueba que toda tabla de `public` es de un cliente o está justificada.

## Defensa en profundidad añadida en 08a

Las tablas hijas de la auditoría (`audit_rule_results`) se consultaban solo por `run_id`. No era
explotable (el `run_id` sale de una fila ya filtrada por cliente), pero ahora todas las sentencias de
`audit.py` llevan también `tenant_id`: un fallo futuro en un `run_id` no cruzaría clientes.

## Hallazgos de la revisión independiente y decisión

Una revisión de solo lectura del código de BI+ (motor y web) encontró tres puntos; los tres están corregidos
con su prueba:

| Hallazgo | Gravedad | Decisión | Prueba |
| :--- | :--- | :--- | :--- |
| Un usuario limitado a su cartera comercial veía todo BI+ si se le daba el módulo | Media | BI+ es de toda la empresa y no se puede limitar a una cartera: `requireModuleData("bi_plus")` lo deniega con el mensaje de cartera | `scope.test.ts` |
| La narrativa guardada se enseñaba en un informe a quien no tenía acceso a BI+ | Media | Hereda la restricción de los datos: sin acceso, el bloque sale «restringido» y lo guardado ni se lee | `bi-plus-blocks.test.ts` |
| El margen de seguridad del diagnóstico se restaba con `Number` en la web | Baja | Lo calcula el motor con `Decimal` (`margen_seguridad`) y la web solo lo muestra | `test_bi_plus_diagnostico.py` |

Notas sin cambio, con su motivo: el motor acepta `user_id` en el cuerpo de algunas escrituras sin
comprobar que el usuario es del cliente; la web lo toma siempre de la sesión y el motor solo atiende
llamadas firmadas con el secreto compartido. La narrativa acepta la empresa que manda el navegador sin
comprobar que existe: como mucho gasta una petición del límite diario del usuario y sale vacía.

## Datos personales

- **NIF.** La evidencia de un hallazgo no guarda el NIF (se muestra solo el nombre). No viaja a Claude.
- **Registros.** Ningún registro del motor ni de la web escribe correos, NIF ni nombres: los errores se
  registran con su código o su nombre de clase. La ruta de una llamada al motor se registra **sin la
  cadena de consulta** (`loggable` en `engine.ts`): el buscador de clientes manda lo que escribe el
  usuario (a veces un NIF) y antes salía en el registro de un fallo del motor. Hay prueba.
- **Contador de límites.** `rate_limits` guarda un hash SHA-256, no correo ni IP.
- **Narrativa.** Claude solo recibe resultados del motor visibles para el usuario; el texto de
  privacidad que lo declara está pendiente de revisión legal (tarea #88, fuera de este PR).

## Endpoint → prueba (BI+)

Todas las rutas de BI+ salen de las rutas reales de la aplicación: una ruta nueva entra en la tabla sin
tocar nada y, si tiene identificador y no tiene prueba de aislamiento, falla
`test_toda_ruta_con_identificador_tiene_su_prueba_de_aislamiento`.

- «Secreto»: `test_toda_ruta_protegida_exige_el_secreto` (`test_autorizacion_endpoints.py`).
- «Cliente»: `test_toda_ruta_exige_el_cliente_de_la_sesion` (idem).
- Las lecturas de un cliente sin datos no dan error de servidor ni devuelven nada ajeno
  (`test_un_cliente_sin_datos_no_rompe_ni_ve_nada_ajeno`).

| Método | Ruta | Secreto | Cliente | Identificador de otro cliente |
| :--- | :--- | :--- | :--- | :--- |
| GET | `/bi-plus/ajustes` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/controles` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/diagnostico` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/diagnostico/margen` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/ejecuciones/ultima` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/escenarios` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/escenarios/bases` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/escenarios/bases/{base_id}` | 401 sin él | 400 sin cabecera | `test_escenarios` |
| GET | `/bi-plus/escenarios/comparar` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/escenarios/{scenario_id}` | 401 sin él | 400 sin cabecera | `test_escenarios` |
| GET | `/bi-plus/escenarios/{scenario_id}/sensibilidad` | 401 sin él | 400 sin cabecera | `test_escenarios` |
| GET | `/bi-plus/escenarios/{scenario_id}/versiones` | 401 sin él | 400 sin cabecera | `test_escenarios` |
| GET | `/bi-plus/fiscal` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/aplicabilidad` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/casillas` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/declaraciones` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/deuda` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/parametros` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/perfiles` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/resumen` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/fiscal/sociedades` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/hallazgos` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/hallazgos/{finding_id}` | 401 sin él | 400 sin cabecera | `test_hallazgos` |
| GET | `/bi-plus/plan` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/plan/{action_id}` | 401 sin él | 400 sin cabecera | `test_plan` |
| GET | `/bi-plus/recomendaciones` | 401 sin él | 400 sin cabecera | — |
| GET | `/bi-plus/situacion` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/ejecuciones` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/escenarios` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/escenarios/bases` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/escenarios/{scenario_id}/clonar` | 401 sin él | 400 sin cabecera | `test_escenarios` |
| POST | `/bi-plus/escenarios/{scenario_id}/versiones` | 401 sin él | 400 sin cabecera | `test_escenarios` |
| POST | `/bi-plus/fiscal/declaraciones` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/fiscal/declaraciones/{declaration_id}/anular` | 401 sin él | 400 sin cabecera | `test_declaracion` |
| POST | `/bi-plus/fiscal/deuda/eventos` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/fiscal/deuda/eventos/{event_id}/anular` | 401 sin él | 400 sin cabecera | `test_evento_de_deuda` |
| POST | `/bi-plus/fiscal/parametros/ajustes` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/fiscal/parametros/ajustes/{override_id}/anular` | 401 sin él | 400 sin cabecera | `test_ajuste_de_parametro` |
| POST | `/bi-plus/fiscal/reglas` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/fiscal/reglas/{rule_pk}/retirar` | 401 sin él | 400 sin cabecera | `test_reglas_fiscales` |
| POST | `/bi-plus/fiscal/reglas/{rule_pk}/verificar` | 401 sin él | 400 sin cabecera | `test_reglas_fiscales` |
| POST | `/bi-plus/fiscal/sociedades/ajustes` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/fiscal/sociedades/ajustes/{adjustment_id}/anular` | 401 sin él | 400 sin cabecera | `test_ajuste_de_sociedades` |
| POST | `/bi-plus/hallazgos/{finding_id}/asignacion` | 401 sin él | 400 sin cabecera | `test_hallazgos` |
| POST | `/bi-plus/hallazgos/{finding_id}/estado` | 401 sin él | 400 sin cabecera | `test_hallazgos` |
| POST | `/bi-plus/plan` | 401 sin él | 400 sin cabecera | — |
| POST | `/bi-plus/plan/{action_id}/estado` | 401 sin él | 400 sin cabecera | `test_plan` |
| POST | `/bi-plus/recomendaciones/{recommendation_id}/accion` | 401 sin él | 400 sin cabecera | `test_recomendacion` |
| PUT | `/bi-plus/ajustes` | 401 sin él | 400 sin cabecera | — |
| PUT | `/bi-plus/fiscal/casillas` | 401 sin él | 400 sin cabecera | — |
| PUT | `/bi-plus/fiscal/perfiles` | 401 sin él | 400 sin cabecera | — |
| PUT | `/bi-plus/plan/{action_id}` | 401 sin él | 400 sin cabecera | `test_plan` |

## Lo que esta revisión no cubre

- Los permisos por rol y capacidad se aplican en la web, no en el motor; el motor confía en el llamante
  que lleva el secreto compartido. Si el secreto se filtrara, un atacante podría pedir datos de cualquier
  cliente: por eso el secreto vive solo en Vercel y su rotación está en `docs/operacion.md`.
- La revisión legal del texto de privacidad y la revisión de seguridad con un tercero siguen pendientes.
