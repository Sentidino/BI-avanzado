# SIM-9: calidad y lista de aceptación final del Simulador

Cierra el módulo. Qué se midió, cómo, y qué queda pendiente de decisión.

## Qué añade esta fase

- **Calidad en el recorrido e2e** (`apps/web/e2e/calidad.ts`, usado por `recorrido.spec.ts`): en cada pantalla
  del simulador, axe-core 4.14.1 con las reglas WCAG 2.0/2.1 A y AA, **claro y oscuro**, y comprobación de
  **desbordamiento horizontal a 390 px**. Lo que falla se acumula y se afirma al final.
- **Vigilancia de rendimiento** en el mismo recorrido, con holgura para la integración continua.
- **Prueba de rendimiento del motor** (`apps/engine/tests/test_simulador_rendimiento.py`, límite 500 ms).
- **Capturas automáticas** (`E2E_CAPTURAS=1`) para el manual, que no se desfasa.
- Manual (`14`), guion de demostración (`15`) y esta lista.

## Fallos reales que encontró la auditoría (y se corrigieron)

| Dónde | Problema | Arreglo |
| :--- | :--- | :--- |
| Estado de carga del dashboard | Región sin nombre accesible | `aria-label="Calculando las cifras"` |
| Menú lateral | Rótulo de grupo con contraste bajo (`/80`) | Color pleno |
| Menú de usuario | Iniciales sin contraste suficiente | Iniciales por `data-initials` (no se leen duplicadas) |
| Diferencias del simulador | Verde de estado como texto (3,35:1) | `text-success` |
| Escenarios y presupuesto a 390 px | Tablas con texto solo para lectores ensanchaban la página | Contenedores `relative min-w-0` con su desplazamiento |

## Rendimiento medido

Criterio del diseño: pantalla en menos de 1,5 s y recálculo del laboratorio en menos de 500 ms con un plan de
tamaño real. En un equipo de pruebas (motor y base de datos locales, navegador real):

| Medida | Resultado | Criterio |
| :--- | :--- | :--- |
| Recalcular en el motor, plan de 12 meses con muchas palancas | ≈ 35 ms | 500 ms |
| Recalcular en el motor, plan de 36 meses | ≈ 130 ms | 500 ms |
| Recálculo completo en el navegador (teclear → respuesta del servidor) | ≈ 430 ms | 500 ms |
| Abrir el laboratorio | ≈ 460 ms | 1.500 ms |
| Abrir el plan | ≈ 450 ms | 1.500 ms |
| Aprobar y ver el presupuesto | ≈ 500 ms | 1.500 ms |

En integración continua solo se vigila con holgura (2 s por recálculo, 5 s por pantalla) porque los
ejecutores compartidos son más lentos y variables; el criterio estricto se verifica en equipo local y con
datos del cliente en la entrega. El recálculo de 430 ms incluye ida y vuelta a la base de datos de pruebas
y queda cerca del límite: **con una base remota (Neon) la latencia de red se suma**; si el cliente lo nota,
la palanca es acortar la espera de 300 ms antes de recalcular.

## Aceptación por fase

| Fase | Aceptación del diseño | Evidencia |
| :--- | :--- | :--- |
| SIM-1 | Aislamiento por cliente, guarda de acciones, exportación y borrado | `ISOLATION` en `test_simulador_planes.py`; guarda de acciones; e2e «se activa persona a persona» |
| SIM-2 | Golden tests; identidad de caja; misma entrada, misma huella | Tests del motor (`02-sim-2-motor.md`) |
| SIM-3 | Partida cuadra con Pérdidas y Ganancias | Tests del punto de partida (`03`) |
| SIM-4 | Recorrido e2e completo; teclado | e2e (asistente) y auditoría axe de los pasos |
| SIM-5 | Plantilla con errores da esos errores | Tests de tabla (`07`) y e2e |
| SIM-6 | Pantalla igual al motor; cascada cuadra; 390 px sin desbordamiento | Tests, e2e y comprobación a 390 px de esta fase |
| SIM-7 | Ninguna cifra sin verificar; sin clave el módulo funciona | Verificador de cifras, e2e con asistente simulado |
| SIM-8 | Desviaciones cuadran con el real | `test_simulador_presupuesto.py` (14) y e2e |
| SIM-9 | Lista cerrada | Este documento |

Criterios transversales: cero violaciones axe AA en claro y oscuro, cero desbordamientos a 390 px y cero
errores de consola en el recorrido (comprobado al final del test del simulador).

## Pendiente

**Decisiones (nada bloquea la entrega):**

1. Contenido del plan y escenarios en **JSON con decimales como texto** (valor por defecto) o columnas `NUMERIC`.
2. Cuándo cerrar el repositorio (escaneo de secretos, revisión de la licencia, bots de Vercel).
3. Margen inferior global para que el botón flotante «Preguntar» no tape contenido.
4. «Duplicar plan aprobado» (hoy: borrar y crear otro) y lectura de desviaciones por Claude: no implementados.

**Limitaciones conocidas:**

- Otros módulos usan `text-status-good` como texto (3,35:1): la auditoría de esta fase cubre solo el simulador.
  Se ve en la auditoría de BI+ (08b).
- La captura del presupuesto muestra «sin meses cerrados» porque el plan de prueba empieza después de la
  fecha de corte; las desviaciones se verifican en tests y en la demostración con datos del cliente.
- Fuera de la primera versión: IVA, impuesto por tramos, existencias y retenciones (se dice en pantalla).
