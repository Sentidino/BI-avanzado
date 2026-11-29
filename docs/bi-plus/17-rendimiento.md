# 08c: rendimiento de BI+ con volumen

Medido el 29 de noviembre de 2026 con la **misma base de volumen** de `docs/volumen.md`: **5.000.000 de apuntes**, 1.000.000 de asientos de 2019 a 2026, dos empresas y 2.000 contactos. Un PostgreSQL 16 local y el motor FastAPI en una máquina de 4 núcleos y 15 GB. Neon y las funciones de Vercel tienen otra CPU y otra red: los tiempos de producción serán distintos y esta cifra sirve para comparar y para encontrar lo que escala mal.

## Objetivos (propuestos, ajustables)

| Tipo de pantalla | Objetivo con 5 millones de apuntes |
| :--- | :--- |
| Pantallas de consulta (Centro de auditoría, hallazgos, situación, fiscalidad, plan) | Menos de 1,5 s |
| Pantallas analíticas que recorren el libro (diagnóstico, puente de margen, recomendaciones) | Menos de 3 s |
| Ejecutar todos los controles (una vez por sincronización) | Menos de 120 s, dentro del límite de la función |

Son los criterios del diseño del simulador (1,5 s por pantalla) con un margen mayor para las pantallas que agregan 12 meses de apuntes por producto y cliente. **Están por confirmar con vosotros.**

## Resultado del motor (tiempo de la petición, sin contar la web)

| Pantalla | Primera | Después | Objetivo |
| :--- | ---: | ---: | :--- |
| Centro de auditoría | 13 ms | 11 ms | cumple |
| Hallazgos | 11 ms | 10 ms | cumple |
| Situación de la empresa | 58 ms | 54 ms | cumple |
| Fiscalidad | 17 ms | 12 ms | cumple |
| Plan de mejora | 8 ms | 9 ms | cumple |
| Diagnóstico de negocio | 1,84 s | 2,16 s | cumple (analítica) |
| Puente de margen | 1,42 s | 1,62 s | cumple (analítica) |
| Mejoras y recomendaciones | 1,93 s | 2,05 s | cumple (analítica) |
| **Ejecutar todos los controles** | **49,9 s** | repetir el mismo día devuelve la misma ejecución en 25 ms | cumple |

La web añade el tiempo de la página (en el recorrido de extremo a extremo, entre 0,4 y 0,5 s por pantalla con pocos datos).

## Qué se ha corregido

| Problema | Causa | Corrección | Efecto |
| :--- | :--- | :--- | :--- |
| El control de cuentas con movimientos tardaba 5,1 s | `count(DISTINCT account_id)` recorría los 5 millones de apuntes | Recorrido por el índice por cuenta, saltando de una cuenta a la siguiente | De 5.100 ms a 6 ms; la ejecución completa baja de 55,7 s a 49,9 s |
| «Ejecutar la revisión» podía cortarse en Vercel | La acción de servidor no declaraba duración máxima | `maxDuration = 300` en la página del Centro de auditoría | Cabe holgadamente con la medida de 50 s |

## Lo que queda (sin corregir, con números)

- **Ejecutar los controles son unos 50 s con 5 millones de apuntes.** No hay una consulta que lo explique: son unas 35 consultas de integridad de 0,1 a 3,3 s sobre todo el libro. Las mayores son el cuadre de cada asiento (3,3 s), los apuntes huérfanos (2,9 s), las facturas duplicadas (2,1 s) y el recuento de cuentas de ingresos por empresa (1,0 s). Si crece el volumen, la salida es lanzar los controles al terminar cada sincronización (en la tarea programada) y que el botón solo lea el resultado.
- **Diagnóstico, puente de margen y recomendaciones repiten la misma lectura del libro** (ventas por producto y margen por producto y cliente, de 1,0 a 1,6 s cada una) y se repite en cada pantalla. Unificarlas en una sola pasada o guardar su resultado por sincronización los bajaría de 2 s a menos de 1 s. No se ha tocado porque cumple el objetivo y el cambio es grande.
- **No se ha medido el simulador ni los escenarios con volumen** más allá de lo medido en SIM-9 (recalcular en 35 a 130 ms).
- **No se ha medido en una vista previa de Vercel con Neon.** Conviene repetirlo antes del primer cliente grande.

## Cómo repetirla

1. Con la base de pruebas migrada y vacía (`sentidino_e2e`, desde `apps/engine`):

   ```bash
   createdb -T sentidino_e2e sentidino_vol
   psql sentidino_vol -f scripts/volumen/preparar_bi_plus.sql
   psql sentidino_vol -f scripts/volumen/generar.sql
   VOLUME_DATABASE_URL=postgresql+psycopg://postgres@localhost:5433/sentidino_vol uv run python -m scripts.volumen.medir_refresco
   ```

2. Arranca el motor con `DATABASE_URL` apuntando a `sentidino_vol` y mide:

   ```bash
   ENGINE_URL=http://127.0.0.1:8013 ENGINE_SHARED_SECRET=… uv run python -m scripts.volumen.medir_bi_plus 3
   ```

Para ver qué consultas pasan de 150 ms: `ALTER DATABASE sentidino_vol SET log_min_duration_statement = 150;`.
