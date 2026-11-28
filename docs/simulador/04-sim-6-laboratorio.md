# SIM-6: laboratorio de escenarios

Cuarta fase del Simulador de gestión (diseño en `00-diseno.md`, sección 4.4). Es la **primera pantalla
interactiva**: sobre los datos reales de la empresa (SIM-3) el usuario mueve palancas y el motor (SIM-2)
recalcula el escenario frente al plan.

- Página: `/simulador/[id]/laboratorio` (enlace «Abrir el laboratorio» en el plan, solo si parte de Odoo).
- Motor: `POST /simulador/laboratorio` (`engine/simulador/laboratorio.py`). Sin estado: no guarda nada.
- Web: `components/simulador/{laboratorio,lever-controls,lab-charts}.tsx`, `lib/simulador-lab.ts` y la
  acción `runLabAction`.

## Qué hace una llamada

Una sola petición junta lo que la pantalla necesita para **no calcular nada por su cuenta** (regla 3 de
`CLAUDE.md`):

1. El **plan de partida** real de la empresa, con avisos y origen de cada cifra.
2. El **plan base** simulado sin palancas y el **escenario** con las del usuario.
3. Las **diferencias** frente al plan (ventas, resultado en euros y %, caja mínima y caja final), con
   `Decimal` en el motor: el navegador no resta importes.
4. La **cascada** por palanca (SIM-2): lo que aporta cada una al resultado y a la caja final; la suma es
   exactamente el cambio total.
5. La **sensibilidad** (tornado): cada palanca sola, un paso arriba y abajo, sobre el plan base. Los
   efectos son **aislados y no aditivos**, y la pantalla lo dice.

## Palancas

| Grupo | Palancas |
| :--- | :--- |
| Ventas | Volumen (−50 a +50 %), precio (−20 a +30 %) |
| Costes | Subida de proveedores (con mes de inicio), gastos fijos |
| Equipo | Coste de personal; contratar a alguien; alguien se va |
| Cobros y pagos | Días de cobro y de pago (marca del valor del plan) |
| Sucesos | Pierdo ventas (todas o de una línea), gasto puntual, inversión (CAPEX), préstamo |

Cada deslizador lleva su casilla numérica y su unidad, la marca del valor del plan, «volver al plan» y
un punto cuando está movido. Cada grupo cuenta cuántas palancas hay movidas y se puede restablecer.
Hasta 20 sucesos a la vez.

## Cómo se siente

- **Recalcula 300 ms después del último cambio**; mientras tanto las cifras siguen visibles, atenuadas
  (nunca un salto a vacío). Una respuesta vieja se descarta si el usuario siguió moviendo.
- **Deshacer** (30 pasos) y **Todo al plan**. Aviso del navegador antes de abandonar con palancas movidas
  (guardar escenarios llega después).
- **Cuatro tarjetas**: ventas, resultado, caja mínima (con aviso de déficit y mes) y punto de
  equilibrio. Las diferencias llevan **signo, color e icono**.
- **«¿Qué ha cambiado?»**: hasta tres frases con cifras del motor.
- **Gráficas** (caja mes a mes con la línea del cero, resultado mensual, cascada y tornado), cada una con
  su **tabla alternativa**.
- **Accesibilidad**: los deslizadores anuncian valor y unidad (`aria-valuetext`); las tarjetas son una
  región viva («Resultado: 54.300 €, 13.800 € más que el plan»); todo con teclado.

## Seguridad

- La acción exige el módulo (solo por usuario y nunca con ámbito de cartera comercial) y que el plan sea
  visible para quien lo pide; para los demás no existe (404). La guarda estática de acciones de 08a la
  vigila.
- Las palancas se acotan en tamaño en la acción y se validan una a una en el motor (rangos, tipos,
  `float` rechazado). Los importes viajan como texto.
- Las consultas del punto de partida mencionan `tenant_id` (escáner de SQL) y otro cliente recibe 404.

## Decisiones tomadas (por delegación)

1. El laboratorio solo existe para planes **a partir de Odoo**: sin datos reales no hay plan base. Para
   un plan «desde cero» se enseña cómo crear uno desde Odoo; el asistente de SIM-4 cubrirá ese caso.
2. La sensibilidad se calcula sobre el **plan base**, no sobre el escenario, con pasos fijos y visibles
   (volumen ±10 %, precio ±5 %, proveedores ±10 %, personal ±10 %, gastos ±10 %, cobro y pago ±15 días).
3. **Guardar y comparar hasta tres escenarios** no entra en esta fase: necesita tablas nuevas (planes con
   contenido y escenarios guardados) y se hará con SIM-4/SIM-5, que son quienes guardan el contenido.
4. En móvil las palancas van en una columna sobre los resultados; el panel inferior desplegable del diseño
   queda para la fase de calidad (SIM-9), donde se mide a 390 px.

## Fuera de esta fase

Guardar y comparar escenarios y los botones prudente/base/optimista, la ayuda con Claude, la exportación
y el paso a presupuesto (SIM-7 y SIM-8).
