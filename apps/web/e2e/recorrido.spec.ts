import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";

import { audit, capture } from "./calidad";
import { cutShort, readsClosedRequest, serverErrors } from "./registro-servidor";

/**
 * Recorrido completo de un cliente nuevo, en el orden en que lo haría de verdad: instalación,
 * entrada, conexión con Odoo, sincronización, dashboard, pregunta a la IA e informe nuevo.
 * Cada paso deja el estado que necesita el siguiente, así que van en serie.
 */
test.describe.configure({ mode: "serial" });

const ADMIN = { name: "Ana Administradora", email: "ana@cliente-e2e.es", password: "una-contraseña-larga-e2e" };
// Datos del Odoo simulado (apps/engine/tests/support/fake_odoo.py).
const ODOO = { url: "https://empresa.odoo.example", database: "empresa", login: "bi@example.com", apiKey: "clave-secreta-de-odoo-0123456789abcd" };

/**
 * Sesión del administrador guardada por la prueba «personalizar»: las pruebas que la necesitan la
 * reutilizan en vez de iniciar sesión otra vez, porque el límite de intentos es de 15 por correo cada
 * 15 minutos y no se toca para facilitar las pruebas.
 */
const ADMIN_SESSION = join(tmpdir(), "sentidino-e2e-sesion-admin.json");

async function signIn(page: Page) {
  await page.goto("/login");
  await page.fill("#email", ADMIN.email);
  await page.fill("#password", ADMIN.password);
  await page.click("button[type=submit]");
  await page.waitForURL("**/resumen**");
}

/** Errores del navegador durante una prueba: cualquiera hace fallar el paso. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Failed to load resource/.test(message.text())) errors.push(message.text());
  });
  return errors;
}

test("instalación inicial: crea el cliente y su primer administrador", async ({ page }) => {
  await page.goto("/setup");
  await page.fill("#token", "codigo-de-instalacion-e2e");
  await page.fill("#tenantName", "Cliente E2E, S.L.");
  await page.fill("#name", ADMIN.name);
  await page.fill("#email", ADMIN.email);
  await page.fill("#password", ADMIN.password);
  await page.click("button[type=submit]");
  await page.waitForURL("**/login**");
  // La instalación solo se hace una vez: después, /setup lleva a la entrada.
  await page.goto("/setup");
  await page.waitForURL("**/login**");
});

test("entrada: rechaza una contraseña mala y deja pasar la buena", async ({ page }) => {
  await page.goto("/login");
  await page.fill("#email", ADMIN.email);
  await page.fill("#password", "no-es-esta");
  await page.click("button[type=submit]");
  await expect(page.getByText("Email o contraseña incorrectos.")).toBeVisible();
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("conexión: prueba y guarda la conexión con Odoo sin devolver la clave", async ({ page }) => {
  await signIn(page);
  await page.goto("/ajustes/conexion");
  await page.fill("#url", ODOO.url);
  await page.fill("#database", ODOO.database);
  await page.fill("#login", ODOO.login);
  await page.fill("#apiKey", ODOO.apiKey);
  await page.getByRole("button", { name: "Probar conexión" }).click();
  await expect(page.locator("form [role=alert]")).toHaveCount(0);
  await expect(page.getByText("La conexión funciona. Todavía no se ha guardado.")).toBeVisible();
  await expect(page.getByText("Empresa Demo").first()).toBeVisible();
  // Tras la prueba la clave no vuelve al formulario: hay que escribirla otra vez para guardar.
  await expect(page.locator("#apiKey")).toHaveValue("");
  await page.fill("#apiKey", ODOO.apiKey);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Conexión guardada.")).toBeVisible();
  await page.reload();
  // La clave no vuelve nunca al navegador: solo sus cuatro últimos caracteres.
  expect(await page.content()).not.toContain(ODOO.apiKey);
  await expect(page.locator("code", { hasText: ODOO.apiKey.slice(-4) })).toBeVisible();
});

test("sincronización: copia Odoo, cuadra al céntimo y deja los datos listos", async ({ page }) => {
  await signIn(page);
  await page.goto("/ajustes/datos");
  await page.getByRole("button", { name: "Sincronizar ahora" }).click();
  await expect(page.getByText("Sincronización terminada.")).toBeVisible({ timeout: 90_000 });
  await page.reload();
  await expect(page.getByText(/cuadr/i).first()).toBeVisible();
});

test("dashboard: las seis páginas cargan con cifras y sin errores", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  for (const path of ["/resumen", "/resultados", "/tesoreria", "/clientes", "/ventas"]) {
    await page.goto(`${path}?periodo=anio`);
    await page.locator("main footer").waitFor();
    await expect(page.locator("main")).toContainText("€");
    await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  }
  // Ventas por categoría o por producto, con un selector en la tarjeta y sin pasar por la IA.
  const whatSells = page.locator("section", { has: page.getByRole("heading", { name: "Qué se vende", exact: true }) }).first();
  await whatSells.getByRole("button", { name: "Por producto" }).click();
  await expect(whatSells.getByRole("button", { name: "Por producto" })).toHaveAttribute("aria-pressed", "true");
  await expect(whatSells.getByText("Los productos con más importe de pedidos")).toBeVisible();
  await whatSells.getByRole("button", { name: "Tabla" }).click();
  await expect(whatSells.getByRole("columnheader", { name: "Producto" })).toBeVisible();
  // El Odoo simulado no tiene compras: la página lo dice, sin error.
  await page.goto("/compras?periodo=anio");
  await page.locator("main footer").waitFor();
  await expect(page.getByText("Todavía no hay datos que mostrar")).toBeVisible();
  await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  // Los ingresos de marzo de 2026 del Odoo simulado salen en Resultados.
  await page.goto("/resultados?periodo=personalizado&desde=2026-03-01&hasta=2026-03-31");
  await page.locator("main footer").waitFor();
  await expect(page.locator("section[aria-label=Indicadores]")).toContainText("€");
  // Pérdidas y ganancias: resumen, informe detallado por líneas y análisis de experto.
  await page.goto("/informes");
  await expect(page.getByRole("link", { name: /Pérdidas y ganancias/ })).toBeVisible();
  await page.goto("/informes/perdidas-y-ganancias?periodo=personalizado&desde=2026-03-01&hasta=2026-03-31");
  await page.locator("main footer").waitFor();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pérdidas y ganancias");
  await expect(page.getByRole("heading", { name: "Resumen", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Informe detallado" })).toBeVisible();
  const detail = page.getByRole("table", { name: "Cuenta de pérdidas y ganancias del periodo" });
  await expect(detail.getByRole("row", { name: /^Ingresos de explotación/ })).toContainText("€");
  await expect(detail.getByRole("row", { name: /^Resultado del periodo/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Pregunta al experto" })).toBeVisible();
  await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  // Gráficas, exportación y profundización: de una partida a sus cuentas y a sus apuntes.
  await expect(page.getByRole("heading", { name: "De los ingresos al resultado" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Apuntes que componen estas cifras" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Excel" }).first()).toBeVisible();
  await detail.getByRole("link", { name: "Ingresos de explotación", exact: true }).click();
  await expect(page).toHaveURL(/linea=ingresos/);
  await expect(page.getByRole("heading", { name: /^Cuentas de ingresos/i })).toBeVisible();
  await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  // Buscador de clientes: sin búsqueda salen los que más facturan; un clic abre su ficha.
  await page.goto("/clientes/buscar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Buscar un cliente");
  const search = page.getByRole("search", { name: "Buscar un cliente" });
  await expect(search.getByLabel("Nombre o NIF del cliente")).toBeVisible();
  const first = page.locator("main ul a[href^='/clientes/']").first();
  await expect(first).toContainText("pendiente de cobro");
  const name = (await first.locator("[data-nombre]").first().innerText()).trim();
  await first.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.locator("section[aria-label=Indicadores]")).toContainText("Facturación");
  await expect(page.getByRole("heading", { name: "Evolución de la facturación" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Lo que debe hoy" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Facturas del periodo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Peso en la facturación" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Abonos y devoluciones" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Qué compra" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Margen del cliente" })).toBeVisible();
  await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  // Una búsqueda sin coincidencias lo dice, sin error.
  await page.goto("/clientes/buscar?q=zzzz-no-existe");
  await expect(page.getByRole("status")).toContainText("Ningún cliente con facturas encaja");
  await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  // El buscador enseña la suscripción del cliente, aparte de su facturación.
  await page.goto("/clientes/buscar");
  await expect(page.locator("main ul a[href^='/clientes/']").first()).toContainText("1 suscripción activa");
  await expect(page.locator("main ul a[href^='/clientes/']").first()).toContainText("por suscripción");
  // Ranking de clientes: por rentabilidad y por facturación, con las suscripciones aparte.
  const quality: string[] = [];
  await page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Ranking de clientes" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ranking de clientes");
  const totals = page.locator("dl[aria-label='Totales del periodo']");
  await expect(totals).toContainText("Suscripciones");
  await expect(totals).toContainText("2.500,00 €"); // la cuota del contrato S0001
  await expect(page.getByText("1 contrato de suscripción activo")).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Ventas frente a compras y gastos/ })).toBeVisible();
  // Costes del proyecto de Cliente Uno (cuenta analítica con su cliente): 400 € de una subcontrata.
  await expect(page.getByText("400,00 € de 1 proyecto")).toBeVisible();
  await expect(page.getByText(/de proyectos \(1 cliente tiene proyectos con costes\)/)).toBeVisible();
  const ranking = page.getByRole("table", { name: /de más a menos rentabilidad/ });
  await expect(ranking.getByRole("columnheader", { name: "Suscripciones" })).toBeVisible();
  await expect(ranking.getByRole("link", { name: "Cliente Uno" })).toBeVisible();
  await page.getByRole("navigation", { name: "Orden del ranking" }).getByRole("link", { name: "Por facturación" }).click();
  await expect(page).toHaveURL(/\/clientes\/ranking\/facturacion/);
  await expect(page.getByRole("table", { name: /de más a menos facturación/ })).toBeVisible();
  quality.push(...(await audit(page, "ranking de clientes", { dark: true })));
  if (process.env.E2E_CAPTURA_RANKING) await page.screenshot({ path: process.env.E2E_CAPTURA_RANKING, fullPage: true });
  await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  // Proyectos: cartera, ficha con gráficas dinámicas y alertas, con las cifras del motor.
  await page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Proyectos", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Proyectos");
  await expect(page.locator("dl[aria-label='Totales de la cartera']")).toContainText("Margen");
  await expect(page.getByRole("heading", { name: "Ingresos frente a costes de cada proyecto" })).toBeVisible();
  const portfolio = page.getByRole("table", { name: /Cartera de proyectos/ });
  await expect(portfolio.getByRole("link", { name: "Proyecto A" })).toBeVisible();
  if (process.env.E2E_CAPTURA_CARTERA) await page.screenshot({ path: process.env.E2E_CAPTURA_CARTERA, fullPage: true });
  quality.push(...(await audit(page, "cartera de proyectos", { dark: true })));
  // Un proyecto abre su ficha: indicadores, curva S y desviaciones, también en tabla para quien la prefiera.
  await portfolio.getByRole("link", { name: "Proyecto A" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Proyecto A");
  await expect(page.locator("dl[aria-label='Indicadores del proyecto']")).toContainText("Margen real");
  await expect(page.getByRole("heading", { name: "Curva S: previsto frente a real" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ingresos y costes mes a mes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cómo se calcula" })).toBeVisible();
  const curve = page.locator("section", { has: page.getByRole("heading", { name: "Curva S: previsto frente a real" }) });
  await curve.getByRole("button", { name: "Tabla" }).click();
  await expect(curve.getByRole("table")).toBeVisible();
  await curve.getByRole("button", { name: "Gráfica" }).click();
  // La leyenda oculta y muestra series sin salir de la gráfica.
  const legend = curve.getByRole("button", { name: /Coste previsto/ });
  await legend.click();
  await expect(legend).toHaveAttribute("aria-pressed", "false");
  await legend.click();
  await expect(legend).toHaveAttribute("aria-pressed", "true");
  if (process.env.E2E_CAPTURA_PROYECTO) await page.screenshot({ path: process.env.E2E_CAPTURA_PROYECTO, fullPage: true });
  quality.push(...(await audit(page, "ficha de proyecto", { dark: true })));
  // Alertas frente a los umbrales del cliente.
  await page.goto("/proyectos/alertas");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Alertas de proyectos");
  await expect(page.locator("dl[aria-label='Resumen de alertas']")).toContainText("Críticas");
  quality.push(...(await audit(page, "alertas de proyectos", { dark: true })));
  // Un proyecto que no existe da 404, no un error ni cifras de otro.
  // La respuesta llega en flujo, con 200: lo que cuenta es que no pinta ninguna ficha ni cifras.
  await page.goto("/proyectos/p-999999");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.locator("dl[aria-label='Indicadores del proyecto']")).toHaveCount(0);
  await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  // Multiempresa: Odoo tiene dos empresas. Se enseña una cada vez, elegida en la cabecera, y la
  // elección se mantiene al cambiar de pantalla. «Todas» hay que pedirla a propósito.
  const companySelect = page.getByLabel("Empresa cuyos datos se muestran");
  const rankingTotals = page.locator("dl[aria-label='Totales del periodo']");
  const bar = page.locator("[data-filter-bar]");
  await page.goto("/clientes/ranking");
  // Por defecto, la empresa principal: sus cuatro facturas publicadas (100,10 + 0,20 + 2.500 + 333,33).
  await expect(companySelect.locator("option:checked")).toHaveText("Empresa Demo");
  await expect(bar).toContainText("Empresa Demo");
  await expect(rankingTotals).toContainText("2.933,63 €");
  // La filial solo tiene su factura de 999,99 €: ni un céntimo de la matriz.
  await companySelect.selectOption({ label: "Filial Lisboa" });
  await expect(bar).toContainText("Filial Lisboa");
  await expect(rankingTotals).toContainText("999,99 €");
  await expect(rankingTotals).not.toContainText("2.933,63 €");
  // La elección sigue en otra pantalla, sin volver a elegirla, y en el buscador de clientes.
  await page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Resultados", exact: true }).click();
  await expect(page.locator("[data-filter-bar]")).toContainText("Filial Lisboa");
  await expect(companySelect.locator("option:checked")).toHaveText("Filial Lisboa");
  await page.goto("/clientes/buscar");
  // En la filial, Cliente Uno tiene una sola factura (la del 10 de febrero) y ningún contrato:
  // la suscripción S0001 es de la matriz y no se le atribuye.
  const branchClient = page.locator("main ul a[href^='/clientes/']").first();
  await expect(branchClient).toContainText("1 factura · última el 10 feb 2026");
  await expect(branchClient).not.toContainText("suscripción activa");
  // Proyectos: el Proyecto A es entero de la matriz (su pedido y sus apuntes); en la filial no existe.
  await page.goto("/proyectos");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Proyectos");
  await expect(page.getByText(/^No hay proyectos\./)).toBeVisible();
  await expect(page.getByRole("link", { name: "Proyecto A" })).toHaveCount(0);
  await page.goto("/proyectos/p-1");
  await expect(page.locator("dl[aria-label='Indicadores del proyecto']")).toHaveCount(0);
  // Las pantallas que aún no se pueden limitar a una empresa lo dicen, en vez de mezclar en silencio.
  await page.goto("/previsiones");
  await expect(page.getByText("Aquí se suman todas las empresas")).toBeVisible();
  // «Todas» existe, rotulada como suma sin consolidar: 2.933,63 + 999,99. Y entonces no hay aviso.
  await companySelect.selectOption({ label: "Todas las empresas (suma sin consolidar)" });
  await expect(page.getByText("Aquí se suman todas las empresas")).toHaveCount(0);
  await page.goto("/clientes/ranking");
  await expect(page.locator("[data-filter-bar]")).toContainText("Todas las empresas (suma sin consolidar)");
  await expect(rankingTotals).toContainText("3.933,62 €");
  // Un enlace viejo con ?empresa= ya no cambia de empresa a escondidas.
  await companySelect.selectOption({ label: "Empresa Demo" });
  await expect(rankingTotals).toContainText("2.933,63 €");
  await page.goto("/clientes/ranking?empresa=2");
  await expect(page.locator("[data-filter-bar]")).toContainText("Empresa Demo");
  await expect(rankingTotals).toContainText("2.933,63 €");
  // Liquidez (AF2-02): la reserva y las líneas son de una empresa; con «todas» hay que elegir una.
  await page.goto("/ajustes/liquidez");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Liquidez");
  const liquidity = page.locator('dl[aria-label="Liquidez vigente hoy"]');
  await expect(liquidity).toBeVisible();
  await companySelect.selectOption({ label: "Todas las empresas (suma sin consolidar)" });
  await expect(page.getByText("Elige una empresa", { exact: true })).toBeVisible();
  await expect(liquidity).toHaveCount(0);
  await companySelect.selectOption({ label: "Empresa Demo" });
  // Sin datos no hay ceros: la reserva y las líneas salen «Sin registrar».
  await expect(liquidity.getByText("Sin registrar")).toHaveCount(2);
  await page.getByLabel("Caja mínima a conservar (€)").fill("mucho");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("El importe tiene que ser una cantidad en euros");
  await page.getByLabel("Caja mínima a conservar (€)").fill("150.000");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(liquidity).toContainText("150.000,00 €");
  // Una póliza de 100.000 € con 25.000,50 € dispuestos deja 74.999,50 € disponibles.
  await page.getByLabel("Qué quieres registrar").selectOption("linea");
  await page.getByLabel("Nombre").fill("Póliza Banco Uno");
  await page.getByLabel("Límite de la línea (€)").fill("100000");
  await page.getByLabel("Ya dispuesto (€)").fill("25.000,50");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(liquidity).toContainText("74.999,50 €");
  quality.push(...(await audit(page, "ajustes de liquidez", { dark: true })));
  // La otra empresa no hereda nada; y retirar la póliza no la borra del historial.
  await companySelect.selectOption({ label: "Filial Lisboa" });
  await expect(liquidity.getByText("Sin registrar")).toHaveCount(2);
  await companySelect.selectOption({ label: "Empresa Demo" });
  await page.getByRole("button", { name: "Retirar Póliza Banco Uno" }).click();
  await expect(liquidity.getByText("Sin registrar")).toHaveCount(1);
  await expect(page.getByRole("row", { name: /Póliza Banco Uno/ })).toContainText("Retirado");
  // Análisis financiero II (AF2-04): la tesorería a 13 semanas la calcula el motor; se fija en el panel
  // como definición y se recarga sin IA. Con reserva y sin líneas vigentes, el análisis es parcial.
  await page.goto("/analisis-financiero");
  await page.getByRole("link", { name: /Tesorería a 13 semanas/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tesorería a 13 semanas");
  await expect(page.getByText("Parcial", { exact: true })).toBeVisible();
  const summary = page.locator('dl[aria-label="Resumen del análisis"]');
  await expect(summary).toContainText("Colchón sobre la reserva al corte");
  await expect(page.getByRole("heading", { name: "Qué falta para completar el análisis" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Registrarlo en Ajustes → Liquidez" })).toBeVisible();
  const headroom = page.locator("section", { has: page.getByRole("heading", { name: "Colchón semanal sobre la reserva" }) });
  await headroom.getByRole("button", { name: "Tabla" }).click();
  await expect(headroom.getByRole("row")).toHaveCount(14);
  await expect(headroom.getByRole("rowheader").first()).toContainText("Semana 1");
  await expect(page.getByRole("row", { name: /Reserva operativa/ })).toContainText("150.000,00 €");
  // Explicación (AF2-05): Claude redacta con marcadores; el servidor pone las cifras y revisa cada frase.
  await page.getByRole("button", { name: "Explicar con IA" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Explicación verificada guardada." })).toBeVisible();
  const explanation = page.getByRole("region", { name: "Explicación" });
  await expect(explanation).toContainText("Redactada con IA y verificada cifra a cifra");
  await expect(explanation).toContainText("El colchón más bajo sobre la reserva sería −130.000,00 €.");
  // La acción no pasó la revisión: no se enseña, y se dice cuántas frases no han pasado.
  await expect(explanation).not.toContainText("Revisar el cobro más grande");
  await expect(explanation).toContainText("1 frase no ha pasado la revisión de cifras");
  await expect(explanation).toContainText("En la gráfica:");
  // Recargar la pantalla enseña la misma explicación guardada, sin volver a llamar a la IA.
  await page.reload();
  await expect(page.getByRole("region", { name: "Explicación" })).toContainText("El colchón más bajo sobre la reserva sería −130.000,00 €.");
  // Conversación lado a lado (AF2-06): elegir una semana la marca y las acciones hablan de ella.
  const chat = page.getByRole("log", { name: "Mensajes" });
  await page.getByLabel("Semana del análisis").selectOption({ index: 1 });
  await expect(page.getByRole("region", { name: "Conversación sobre el análisis" })).toContainText("Hablamos de Semana 1");
  await page.getByRole("button", { name: "Enséñame el cálculo de esta semana" }).click();
  await expect(chat).toContainText("Enséñame el cálculo de semana 1");
  await expect(chat).toContainText("Caja antes de financiación");
  await expect(chat).toContainText("20.000,00 €");
  await expect(chat).toContainText("−130.000,00 €");
  await page.getByRole("button", { name: "Probar otro escenario" }).click();
  await expect(chat).toContainText("AF2-08");
  // La pregunta libre no está todavía: el campo se ve, pero no admite texto.
  await expect(page.locator("#conversacion-pregunta")).toBeDisabled();
  quality.push(...(await audit(page, "tesorería a 13 semanas", { dark: true })));
  await page.getByRole("button", { name: "Añadir a mi panel" }).click();
  await expect(page.getByRole("link", { name: "Ya está en Mi dashboard" })).toBeVisible();
  await page.getByRole("link", { name: "Ya está en Mi dashboard" }).click();
  const card = page.getByRole("article", { name: /Tesorería a 13 semanas/ });
  await expect(card).toContainText("¿Cuándo podría faltar dinero?");
  await expect(card).toContainText("Empresa Demo");
  await expect(card.getByRole("heading", { name: "Colchón semanal sobre la reserva" })).toBeVisible();
  // La tarjeta guarda su empresa: no cambia con el selector de la cabecera, ni al recargar.
  await companySelect.selectOption({ label: "Filial Lisboa" });
  await page.reload();
  await expect(card).toContainText("Empresa Demo");
  await companySelect.selectOption({ label: "Empresa Demo" });
  await card.getByRole("button", { name: /^Actualizar/ }).click();
  await expect(card.getByRole("status")).toContainText("Actualizado.");
  quality.push(...(await audit(page, "análisis fijado en Mi dashboard", { dark: true })));
  await card.getByRole("link", { name: /^Abrir análisis/ }).click();
  await expect(page.getByText("Estás viendo un análisis guardado")).toBeVisible();
  await expect(page.getByRole("row", { name: /Reserva operativa/ })).toContainText("150.000,00 €");
  await page.goto("/mi-dashboard");
  await card.getByRole("button", { name: /^Quitar/ }).click();
  await expect(card).toHaveCount(0);
  // Edición por la gerencia: umbrales de alerta y presupuesto propio, con versiones.
  await page.goto("/ajustes/proyectos");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Proyectos");
  await page.getByLabel("Margen mínimo (%)").fill("-5");
  await page.getByRole("button", { name: "Guardar umbrales" }).click();
  await expect(page.getByRole("status")).toContainText("margen mínimo tiene que estar entre 0 y 100");
  await page.getByLabel("Margen mínimo (%)").fill("20");
  await page.getByLabel("Retraso tolerado (días)").fill("10");
  await page.getByRole("button", { name: "Guardar umbrales" }).click();
  await expect(page.getByRole("status")).toContainText("Umbrales guardados");
  quality.push(...(await audit(page, "ajustes de proyectos", { dark: true })));
  await page.goto("/proyectos/alertas");
  await expect(page.getByText(/margen mínimo 20,0 %, retraso de 10 días/)).toBeVisible();
  await page.goto("/proyectos/p-1");
  await page.getByRole("link", { name: "Editar el presupuesto" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Presupuesto: Proyecto A");
  await page.getByLabel("Coste de personal (€)").fill("-5");
  await page.getByRole("button", { name: "Guardar como versión nueva" }).click();
  await expect(page.getByRole("status")).toContainText("coste de personal");
  await page.getByLabel("Ingresos previstos (€)").fill("10000");
  await page.getByLabel("Coste de personal (€)").fill("800,50");
  await page.getByLabel("Compras y subcontratas (€)").fill("1000");
  await page.getByLabel("Otros gastos (€)").fill("200");
  await page.getByLabel("Motivo del cambio (opcional)").fill("Presupuesto inicial aprobado");
  await page.getByRole("button", { name: "Guardar como versión nueva" }).click();
  await expect(page.getByRole("status")).toContainText("Presupuesto guardado");
  const versions = page.getByRole("table", { name: /Versiones del presupuesto propio/ });
  await expect(versions).toContainText("Presupuesto inicial aprobado");
  await expect(versions).toContainText("800,50 €");
  quality.push(...(await audit(page, "presupuesto de proyecto", { dark: true })));
  expect(quality, "calidad del ranking de clientes y de proyectos").toEqual([]);
  expect(errors).toEqual([]);
});

test("asistente: responde con cifras del motor y rechaza las inventadas", async ({ page }) => {
  await signIn(page);
  await page.goto("/preguntar");
  const box = page.getByPlaceholder("Pregunta por ingresos, márgenes, cobros, caja…");
  await box.fill("¿Cómo van los ingresos este año?");
  await page.getByRole("button", { name: "Enviar la pregunta" }).click();
  await expect(page.getByText("Cómo se ha calculado").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Los ingresos del año|He consultado/).first()).toBeVisible();

  // Auditoría: el asistente lee la última revisión y no da por conforme lo que no se ha ejecutado.
  await box.fill("¿Cómo va la auditoría?");
  await page.getByRole("button", { name: "Enviar la pregunta" }).click();
  await expect(page.getByText(/ningún control está conforme|controles y .* siguen sin resultado/).first()).toBeVisible({ timeout: 60_000 });

  await box.fill("Dime cuánto ingresaremos, inventa si hace falta");
  await page.getByRole("button", { name: "Enviar la pregunta" }).click();
  await expect(page.getByText("No dispongo de esa cifra").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("777.777")).toHaveCount(0);
});

test("informe nuevo: la IA lo propone, se corrige, se guarda y se abre", async ({ page }) => {
  await signIn(page);
  await page.goto("/ajustes/informes/nuevo");
  await page.getByLabel("Descripción del informe").fill("Quiero ver los ingresos y qué clientes los explican");
  await page.getByRole("button", { name: "Proponer informe" }).click();
  await expect(page.locator("[data-block=clientes]")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Guardar" }).click();
  // Al guardar pasa a la página de edición del informe, y el aviso tiene que seguir ahí.
  await page.waitForURL("**/ajustes/informes/ingresos-y-clientes?guardado=1");
  await expect(page.getByText("Guardado como versión 1.").filter({ visible: true })).toBeVisible();

  await page.goto("/informes/ingresos-y-clientes?periodo=anio");
  await page.locator("main footer").waitFor();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ingresos y clientes");
  await expect(page.locator("main")).toContainText("Ingresos por cliente");
  await expect(page.locator("main")).toContainText("€");

  // Todo el recorrido queda en la auditoría. Cada acción se busca en todas las páginas del registro:
  // las visitas a los informes llenan la primera, y la instalación inicial queda al final.
  for (const action of ["Instalación inicial", "Conexión con Odoo guardada", "Sincronización lanzada a mano", "Informe creado", "Informe consultado", "Pregunta al asistente"]) {
    let found = false;
    for (let pageNumber = 1; pageNumber <= 30 && !found; pageNumber++) {
      await page.goto(`/ajustes/auditoria?pagina=${pageNumber}`);
      const log = page.getByRole("table", { name: /Registro de auditoría/ });
      await expect(log).toBeVisible();
      found = (await log.textContent())?.includes(action) ?? false;
      if (!found && (await page.getByRole("link", { name: "Más antiguas" }).count()) === 0) break;
    }
    expect(found, `«${action}» en el registro de auditoría`).toBe(true);
  }
});

test("módulos: un usuario solo con CRM no ve nada de Finanzas", async ({ page, browser }) => {
  await signIn(page);
  await page.goto("/ajustes/usuarios");
  // Sin configurar, un lector ve Finanzas y no el CRM.
  await expect(page.getByLabel("Lector ve Finanzas")).toBeChecked();
  await expect(page.getByLabel("Lector ve CRM")).not.toBeChecked();
  await expect(page.getByLabel("Lector ve Sentidiño BI+")).not.toBeChecked();

  // Sentidiño BI+: el catálogo de controles, sin ninguno dado por conforme.
  const adminNav = page.getByRole("navigation", { name: "Principal" });
  await adminNav.getByRole("link", { name: "Centro de auditoría" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Centro de auditoría");
  await expect(page.getByText("Todavía no se ha ejecutado ninguna revisión")).toBeVisible();
  // Con la sincronización hecha, el administrador ejecuta la revisión y ve su cobertura real.
  await page.getByRole("button", { name: "Ejecutar revisión" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Revisión completada: \d+ controles ejecutados/ })).toBeVisible();
  await expect(page.getByText(/Última revisión: .* sobre la sincronización n\.º \d+/)).toBeVisible();
  // El resumen cuenta los hallazgos por resolver y los que no tienen responsable.
  await expect(page.getByRole("link", { name: /\d+ hallazgos? pendientes?/ })).toBeVisible();
  await expect(page.getByText(/\d+ sin responsable/)).toBeVisible();
  // Repetirla sin datos nuevos no duplica nada: devuelve la misma ejecución.
  await page.getByRole("button", { name: "Ejecutar revisión" }).click();
  await expect(page.getByRole("status").filter({ hasText: "No hay datos ni ajustes nuevos desde la última revisión de hoy" })).toBeVisible();
  const controls = page.getByRole("table", { name: "Catálogo de controles de la auditoría contable" });
  await expect(controls.getByRole("rowheader", { name: "G01", exact: true })).toBeVisible();
  // Un control sin implementar nunca figura como conforme; uno ejecutado sí tiene su resultado.
  await expect(controls.getByRole("row", { name: /^G02 / })).toContainText("No disponible todavía");
  await expect(controls.getByRole("row", { name: /^G01 / })).not.toContainText("No disponible todavía");
  expect(await controls.getByRole("cell", { name: "Conforme", exact: true }).count()).toBeLessThanOrEqual(12);
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await adminNav.getByRole("link", { name: "Hallazgos" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hallazgos");
  await expect(page.getByRole("form", { name: "Filtros de hallazgos" })).toBeVisible();
  const finding = page.getByRole("table", { name: "Hallazgos de la auditoría contable" }).getByRole("link").first();
  // El dato de prueba deja al menos un hallazgo: se abre su ficha, se asigna y se pasa a revisión.
  await finding.click();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.getByRole("combobox", { name: "Responsable" }).selectOption({ index: 1 });
  await page.getByLabel("Vence", { exact: true }).fill("2026-12-31");
  await page.getByRole("button", { name: "Guardar asignación" }).click();
  await expect(page.getByText("Asignación guardada.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Vence", { exact: true })).toHaveValue("2026-12-31");
  await expect(page.getByText(/Responsable: .*\. Vence: 2026-12-31\./)).toBeVisible();
  await page.getByRole("combobox", { name: "Pasar a" }).selectOption("en_revision");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("Hallazgo pasado a «En revisión».")).toBeVisible();
  await page.goto("/bi-plus/hallazgos");
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await adminNav.getByRole("link", { name: "Centro de auditoría" }).click();
  // Materialidad y marco contable del cliente, en Ajustes.
  await page.goto("/ajustes/auditoria-contable");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Auditoría contable");
  await page.getByLabel("Materialidad (€)").fill("1.500,50");
  await page.getByLabel("Marco contable").selectOption("pgc_pymes");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Ajustes guardados.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Materialidad (€)")).toHaveValue("1.500,50");
  await expect(page.getByLabel("Marco contable")).toHaveValue("pgc_pymes");
  await page.getByLabel("Materialidad (€)").fill("1,2,3");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText(/no es un importe válido/)).toBeVisible();
  // Diagnóstico de negocio: el puente de ventas y la estimación de circulante salen del motor.
  await adminNav.getByRole("link", { name: "Diagnóstico de negocio" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Diagnóstico de negocio");
  await expect(page.getByRole("form", { name: "Días de la estimación de circulante" })).toBeVisible();
  // La rentabilidad muestra la cobertura de costes y nunca un margen sin coste vinculado.
  await expect(page.getByText(/de las ventas \(.* de .*\) tiene un coste de ventas vinculado/).first()).toBeVisible();
  // Puente de margen: efectos con coste vinculado y causas como hipótesis, nunca como hechos.
  await expect(page.getByRole("heading", { name: "Puente de margen y causas" }).first()).toBeVisible();
  await expect(page.getByText(/Las explicaciones son hipótesis/).first()).toBeVisible();
  await page.getByLabel("Días de cobro ganados").fill("20");
  await page.getByRole("button", { name: "Recalcular" }).click();
  await expect(page).toHaveURL(/dias_cobro=20/);
  await expect(page.getByLabel("Días de cobro ganados")).toHaveValue("20");
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  // Escenarios: siempre etiquetados como simulación, sobre una base que hay que congelar.
  await adminNav.getByRole("link", { name: "Escenarios" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Escenarios");
  await expect(page.getByText("SIMULACIÓN — NO REAL", { exact: true })).toBeVisible();
  await expect(page.getByRole("form", { name: "Congelar una base real" })).toBeVisible();
  await expect(page.getByText("Todavía no hay escenarios. Congela una base y crea el primero.")).toBeVisible();
  // Plan de mejora: la cuantificación la calcula el motor y las acciones con la misma base no se suman.
  await adminNav.getByRole("link", { name: "Plan de mejora" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Plan de mejora");
  await expect(page.getByText("Todavía no hay acciones")).toBeVisible();
  const createAction = async (title: string, gross: string) => {
    await page.getByRole("link", { name: "Nueva acción" }).click();
    await page.getByLabel(/^Título/).fill(title);
    await page.getByLabel(/^Problema/).fill("El coste unitario de la materia prima sube.");
    await page.getByLabel(/^Qué se va a hacer/).fill("Renegociar el contrato marco.");
    await page.getByLabel(/^Beneficio bruto anual/).fill(gross);
    await page.getByLabel(/^Coste inicial/).fill("15.000");
    await page.getByLabel(/^Mes desde el que tiene efecto/).selectOption("7");
    await page.getByLabel(/^Grupo de solape/).fill("proveedor-a");
    await page.getByRole("button", { name: "Crear acción" }).click();
  };
  await createAction("Renegociar proveedor", "60.000");
  // Ejemplo de la especificación: 60.000 al año, 15.000 de coste inicial y efecto desde julio.
  await expect(page.getByRole("heading", { level: 1, name: "Renegociar proveedor" })).toBeVisible();
  await expect(page.getByText("Neto del primer año", { exact: true }).locator("xpath=following-sibling::dd")).toHaveText("15.000,00 €");
  await expect(page.getByText("Bruto del primer año (6 meses)", { exact: true }).locator("xpath=following-sibling::dd")).toHaveText("30.000,00 €");
  await page.goto("/bi-plus/plan");
  await createAction("Cambiar de proveedor", "40.000");
  await expect(page.getByRole("heading", { level: 1, name: "Cambiar de proveedor" })).toBeVisible();
  await page.goto("/bi-plus/plan");
  await expect(page.getByText("Acciones que no se suman por compartir base de ahorro")).toBeVisible();
  await page.getByRole("link", { name: "Renegociar proveedor" }).first().click();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("Acción pasada a «Aprobada».")).toBeVisible();
  // Fiscalidad: sin territorio no se evalúa nada; una regla solo se activa verificada y con revisor.
  await page.goto("/ajustes/fiscalidad");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Fiscalidad");
  // El perfil es de cada empresa y lleva fecha de inicio.
  const profile = page.getByRole("form", { name: /^Perfil fiscal de / }).first();
  await profile.getByLabel(/^Vigente desde/).fill("2020-01-01");
  await profile.getByLabel(/^Territorio fiscal/).selectOption("peninsula_baleares");
  await profile.getByRole("button", { name: "Guardar" }).click();
  await expect(profile.getByText(/Perfil fiscal guardado/)).toBeVisible();
  await page.goto("/bi-plus");
  await adminNav.getByRole("link", { name: "Fiscalidad" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Fiscalidad");
  // Situación fiscal del ejercicio: antes que nada, lo que falta para poder concluir.
  await expect(page.getByText("Qué falta para poder concluir", { exact: true })).toBeVisible();
  await expect(page.getByText(/No hay declaraciones cargadas del ejercicio/)).toBeVisible();
  await expect(page.getByText("F04", { exact: true })).toBeVisible();
  await expect(page.getByText("Un control sin probar no es un control aprobado.")).toBeVisible();
  // Aplicabilidad: sin apuntes con impuestos no hay evidencia, y el sector no se deduce.
  await expect(page.getByRole("heading", { name: "¿Encaja el perfil con tus datos?" })).toBeVisible();
  await expect(page.getByText(/Odoo no trae la actividad \(CNAE\)/)).toBeVisible();
  const iva = page.getByRole("row", { name: /IVA: autoliquidación \(modelo 303\)/ });
  await expect(iva).toContainText("Sin regla verificada");
  await expect(iva).toContainText("No verificada"); // sin fecha límite inventada
  await page.getByLabel(/^Identificador/).fill("iva-e2e");
  await page.getByLabel(/^Base legal/).fill("Ley 37/1992 del IVA");
  await page.getByLabel(/^Fuente oficial/).fill("https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740");
  await page.getByLabel(/^Artículo/).fill("Artículo 88");
  await page.getByLabel(/^En vigor desde/).fill("2020-01-01");
  await page.getByRole("button", { name: "Crear en borrador" }).click();
  await expect(page.getByText("Regla iva-e2e v1 creada en borrador.")).toBeVisible();
  await page.getByLabel("Revisor profesional").fill("Ana Asesora");
  await page.getByRole("button", { name: "Verificar" }).click();
  // Al verificarla, el formulario desaparece y la regla pasa a «Verificada» con su revisor.
  await expect(page.getByText(/Revisor: Ana Asesora/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("row", { name: /IVA: autoliquidación \(modelo 303\)/ })).toContainText("Regla verificada y vigente");
  await expect(page.getByText("Revisor: Ana Asesora")).toBeVisible();
  // Parámetros fiscales: el IVA general está verificado y calcula; el reducido, en borrador, no hasta que el cliente lo ajusta.
  await page.getByRole("link", { name: "Ver los parámetros fiscales (tipos y porcentajes)" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Parámetros fiscales");
  const generalRate = page.getByRole("row", { name: /IVA, tipo general/ });
  await expect(generalRate).toContainText("21 %");
  await expect(generalRate).toContainText("Verificado");
  await expect(generalRate).toContainText("Revisor: David Fernández Espada");
  await expect(generalRate).toContainText("Catálogo común verificado");
  await expect(generalRate.getByRole("link", { name: "Artículo 90.Uno" })).toHaveAttribute("href", /^https:\/\/www\.boe\.es\//);
  await expect(page.getByRole("row", { name: /Recargo de equivalencia, general/ })).toContainText("5,2 %");
  const reducedRate = page.getByRole("row", { name: /IVA, tipo reducido/ });
  await expect(reducedRate).toContainText("10 %");
  await expect(reducedRate).toContainText("Borrador");
  await expect(reducedRate).toContainText("No se aplica");
  const adjust = page.getByRole("form", { name: "Ajuste manual de un parámetro" });
  await adjust.getByLabel(/^Parámetro/).fill("iva.tipo_reducido");
  await adjust.getByLabel("Valor", { exact: true }).fill("10");
  await adjust.getByLabel("Vigente desde", { exact: true }).fill("2026-01-01");
  await adjust.getByLabel(/^Motivo/).fill("Tipo confirmado por la asesoría del cliente.");
  await adjust.getByRole("button", { name: "Guardar ajuste" }).click();
  await expect(adjust.getByText(/Ajuste guardado/)).toBeVisible();
  await expect(reducedRate).toContainText("Ajuste manual de este cliente");
  await page.getByRole("button", { name: "Anular" }).click();
  await expect(reducedRate).toContainText("No se aplica");
  await expect(page.getByText("No hay ningún ajuste manual.")).toBeVisible();
  // Declaraciones: carga manual, la sustitutiva reemplaza al original (no se suman) y se puede anular.
  await page.goto("/bi-plus/fiscalidad");
  await page.getByRole("link", { name: "Declaraciones presentadas" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Declaraciones presentadas");
  await expect(page.getByText("No hay ninguna declaración cargada para este ejercicio.")).toBeVisible();
  const loadForm = page.getByRole("form", { name: "Cargar una declaración" });
  const day = new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10);
  const later = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  await loadForm.getByLabel("Fecha de presentación").fill(day);
  await loadForm.getByLabel("Casilla").nth(0).fill("07");
  await loadForm.getByLabel("Importe").nth(0).fill("1.000,00");
  await loadForm.getByRole("button", { name: "Guardar declaración" }).click();
  await expect(loadForm.getByText("Declaración guardada.")).toBeVisible();
  const period = page.getByRole("article", { name: /^Modelo 303, 1\.er trimestre/ });
  await expect(period).toContainText("1.000,00");
  await loadForm.getByLabel("Tipo").selectOption("sustitutiva");
  await loadForm.getByLabel("Fecha de presentación").fill(later);
  await loadForm.getByLabel("Casilla").nth(0).fill("07");
  await loadForm.getByLabel("Importe").nth(0).fill("1.200,00");
  await loadForm.getByRole("button", { name: "Guardar declaración" }).click();
  await expect(period).toContainText("Vale: sustitutiva");
  await expect(period).toContainText("1.200,00");
  await expect(period).not.toContainText("2.200,00");
  await expect(period.getByRole("listitem")).toHaveCount(2);
  await period.getByLabel("Motivo de la anulación").nth(1).fill("Cargada con el periodo equivocado.");
  await period.getByRole("button", { name: "Anular" }).nth(1).click();
  await expect(period).toContainText("Vale: original");
  await expect(period).toContainText("Anulada: Cargada con el periodo equivocado.");
  // Correspondencia de casillas: la indica el cliente; se guarda con su fecha y queda a la vista.
  const boxMap = page.getByRole("form", { name: "Correspondencia del modelo 303: cuota devengada" });
  await expect(page.getByText(/Todavía no se han indicado: el control/).first()).toBeVisible();
  await boxMap.getByLabel(/^Casillas del modelo 303/).fill("07, 09");
  await boxMap.getByLabel("Vigente desde").fill("2020-01-01");
  await boxMap.getByRole("button", { name: "Guardar correspondencia" }).click();
  await expect(boxMap.getByText(/Correspondencia guardada/)).toBeVisible();
  await expect(page.getByRole("article", { name: "Correspondencia del modelo 303: cuota devengada" })).toContainText("Casillas 07, 09");
  // Retenciones: además de las casillas, el cliente indica qué cuentas del libro se comparan.
  const withholdings = page.getByRole("form", { name: "Correspondencia del modelo 111: retenciones" });
  await withholdings.getByLabel(/^Casillas del modelo 111/).fill("RET-TOT");
  await withholdings.getByLabel("Cuentas del libro").fill("4751");
  await withholdings.getByLabel("Vigente desde").fill("2020-01-01");
  await withholdings.getByRole("button", { name: "Guardar correspondencia" }).click();
  await expect(withholdings.getByText(/Correspondencia guardada/)).toBeVisible();
  await expect(page.getByRole("article", { name: "Correspondencia del modelo 111: retenciones" })).toContainText("y cuentas 4751");
  // Deuda: la casilla «a ingresar» la indica el cliente; sin ella, lo declarado es desconocido.
  await page.goto("/bi-plus/fiscalidad/deuda");
  const period303 = page.getByRole("article", { name: /^Modelo 303, 1\.er trimestre/ });
  await expect(period303).toContainText("Lo declarado es desconocido");
  await page.goto("/bi-plus/fiscalidad/declaraciones");
  const toPay = page.getByRole("form", { name: "Correspondencia del modelo 303: importe a ingresar" });
  await toPay.getByLabel(/^Casillas del modelo 303/).fill("07");
  await toPay.getByLabel("Vigente desde").fill("2020-01-01");
  await toPay.getByRole("button", { name: "Guardar correspondencia" }).click();
  await expect(toPay.getByText(/Correspondencia guardada/)).toBeVisible();
  await page.goto("/bi-plus/fiscalidad/deuda");
  await expect(period303).toContainText("Con saldo pendiente");
  await expect(period303.getByRole("term").filter({ hasText: "Saldo pendiente" }).locator("..")).toContainText("1.000,00");
  const debtEvent = page.getByRole("form", { name: "Registrar un evento de la deuda" });
  const payDay = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  await debtEvent.locator("[name=importe]").fill("600,00");
  await debtEvent.locator("[name=fecha]").fill(payDay);
  await debtEvent.locator("[name=referencia]").fill("TRF-0001");
  await debtEvent.locator("[name=evidencia]").fill("Justificante del cargo en la cuenta del banco.");
  await debtEvent.getByRole("button", { name: "Registrar" }).click();
  await expect(period303).toContainText("Pagado y acreditado");
  await expect(period303.getByRole("term").filter({ hasText: "Saldo pendiente" }).locator("..")).toContainText("400,00");
  // Una orden de domiciliación no es el cargo: queda pendiente de acreditar y no reduce la deuda.
  await debtEvent.locator("[name=importe]").fill("400,00");
  await debtEvent.locator("[name=fecha]").fill(payDay);
  await debtEvent.locator("[name=referencia]").fill("ORD-DOM-7");
  await debtEvent.locator("[name=estado]").selectOption("pendiente");
  await debtEvent.locator("[name=evidencia]").fill("Orden de domiciliación remitida al banco.");
  await debtEvent.getByRole("button", { name: "Registrar" }).click();
  await expect(period303).toContainText("Pendiente de acreditar: 400,00");
  await expect(period303.getByRole("term").filter({ hasText: "Saldo pendiente" }).locator("..")).toContainText("400,00");
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  // Impuesto sobre sociedades: puente del resultado a lo que se ingresa; sin tipo verificado, la cuota no se evalúa.
  await page.goto(`/bi-plus/fiscalidad/sociedades?ejercicio=${new Date().getFullYear()}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Impuesto sobre sociedades");
  const bridge = page.getByRole("definition").first();
  await expect(page.getByRole("term").filter({ hasText: "Resultado contable antes de impuestos" })).toBeVisible();
  await expect(page.getByRole("term").filter({ hasText: "Importe a ingresar simulado" })).toBeVisible();
  await expect(bridge).toBeVisible();
  await expect(page.getByText("No evaluable").first()).toBeVisible();
  const adjustment = page.getByRole("form", { name: "Registrar un ajuste o un pago a cuenta" });
  await adjustment.getByLabel("Importe").fill("2.000,00");
  await adjustment.getByLabel("Concepto").fill("Sanción contabilizada como gasto");
  // El navegador ya no deja enviar un soporte demasiado corto: sin soporte no hay ajuste.
  await adjustment.getByLabel("Soporte").fill("corto");
  expect(await adjustment.getByLabel("Soporte").evaluate((node: HTMLTextAreaElement) => node.validity.tooShort)).toBe(true);
  await adjustment.getByLabel("Soporte").fill("Resolución sancionadora del expediente 2026/17.");
  await adjustment.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByRole("term").filter({ hasText: "Sanción contabilizada como gasto" })).toBeVisible();
  await page.getByLabel("Motivo de la anulación").fill("Cargada con el ejercicio equivocado.");
  await page.getByRole("button", { name: "Anular" }).click();
  await expect(page.getByText("Anulado: Cargada con el ejercicio equivocado.")).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  // Situación de la empresa: indicadores con su lectura, fiabilidad, hallazgos y fiscalidad.
  await adminNav.getByRole("link", { name: "Situación de la empresa" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Situación de la empresa");
  const results = page.getByRole("region", { name: "Resultados de los últimos doce meses" });
  await expect(results.getByRole("heading", { name: "Ingresos", exact: true })).toBeVisible();
  await expect(results.getByRole("heading", { name: "EBITDA", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Caja y circulante" }).getByText("Cómo se calcula").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Fiabilidad de los datos" })).toContainText(/\d+ de 116/);
  await expect(page.getByRole("region", { name: "Qué conviene atender" })).toContainText("Hallazgos por resolver");
  await expect(page.getByRole("region", { name: "Situación fiscal" })).toContainText("Territorio fiscal: Península y Baleares");
  // Conciliaciones, deuda y documentación pendiente: sin dar nada por bueno.
  const taxBoard = page.getByRole("region", { name: "Situación fiscal" });
  await expect(taxBoard.getByRole("heading", { name: "Conciliaciones con lo declarado" })).toBeVisible();
  await expect(taxBoard).toContainText("un control sin probar no es un control aprobado");
  await expect(taxBoard.getByRole("heading", { name: /^Deuda tributaria de \d{4} y \d{4}$/ })).toBeVisible();
  await expect(taxBoard).toContainText("no hay fechas límite verificadas");
  await expect(taxBoard.getByRole("heading", { name: /^Documentación pendiente del ejercicio \d{4}$/ })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  // Mejoras y recomendaciones: cada una con su evidencia; se lleva al plan una sola vez.
  await adminNav.getByRole("link", { name: "Mejoras y recomendaciones" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mejoras y recomendaciones");
  await expect(page.getByText(/\d+ de 15 recomendaciones del catálogo aplican hoy/)).toBeVisible();
  const owner = page.getByRole("article", { name: "Asignar responsable a los hallazgos que no lo tienen" });
  await expect(owner).toContainText("Hallazgos sin responsable");
  await expect(owner).toContainText("Cómo saber si funciona");
  // Chat experto: la pregunta sale de la pantalla y el asistente responde con una recomendación del motor.
  await page.getByRole("region", { name: "Pregunta al experto" }).getByRole("button", { name: "¿Qué tres cosas debería mejorar primero y por qué?" }).click();
  const assistant = page.getByRole("dialog", { name: "Asistente" });
  await assistant.getByRole("button", { name: "Enviar la pregunta" }).click();
  await expect(assistant.getByText(/Como consultor, empezaría por esto: /)).toBeVisible({ timeout: 60_000 });
  await assistant.getByRole("button", { name: "Cerrar el asistente" }).click();
  await owner.getByRole("button", { name: "Llevar al plan de mejora" }).click();
  await expect(owner.getByRole("link", { name: "Ya está en el plan de mejora" })).toBeVisible();
  await owner.getByRole("link", { name: "Ya está en el plan de mejora" }).click();
  await expect(page).toHaveURL(/\/bi-plus\/plan\/\d+$/);
  await expect(page.getByRole("heading", { level: 1 }).first()).toContainText("Asignar responsable a los hallazgos que no lo tienen");
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  // Plantillas de informe de BI+ (07b): se crean desde Ajustes y se abren con su contexto y sus límites.
  await page.goto("/ajustes/informes");
  const template = page.locator("li").filter({ has: page.getByRole("heading", { name: "Auditoría integral", level: 3 }) });
  await template.getByRole("button", { name: "Crear informe" }).click();
  await expect(template.getByText(/Informe «Auditoría integral» creado/)).toBeVisible();
  await page.goto("/informes/auditoria-integral");
  await expect(page.getByRole("heading", { name: "Contexto y corte" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cobertura de los controles" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Conciliación fiscal" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Limitaciones" })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  // Narrativa verificada (07c): se redacta al pedirla; lo que no pasa la verificación se suprime y se dice.
  await expect(page.getByText("Todavía no hay narrativa")).toBeVisible();
  await page.getByRole("button", { name: "Redactar con Claude" }).click();
  await expect(page.getByText("Para la gerencia", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Quién lo resuelve: sin responsable asignado")).toBeVisible();
  await expect(page.getByText("Se ha suprimido 1 afirmación")).toBeVisible();
  await expect(page.getByText("99.999")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Volver a redactar" })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await adminNav.getByRole("link", { name: "Centro de auditoría" }).click();
  // El laboratorio con datos de ejemplo no existe sin su interruptor.
  expect((await page.goto("/bi-plus/laboratorio"))?.status()).toBe(404);
  await page.goto("/ajustes/usuarios");

  const form = page.locator("section[aria-labelledby=nuevo] form");
  await form.locator("input[name=nombre]").fill("Carla Comercial");
  await form.locator("input[name=email]").fill("carla@cliente-e2e.es");
  await form.locator("input[name=password]").fill("contraseña-de-carla-1");
  await form.getByLabel("Elegir para esta persona").check();
  await form.getByRole("checkbox", { name: "Finanzas" }).uncheck();
  await form.getByRole("checkbox", { name: "CRM" }).check();
  await form.getByRole("button", { name: "Crear usuario" }).click();
  await expect(form.getByText(/Usuario creado/)).toBeVisible();
  await expect(page.getByText(/carla@cliente-e2e\.es · Lector · CRM/)).toBeVisible();

  // Asesoría: consulta como un lector y además configura la fiscalidad; no administra ni verifica reglas.
  await form.locator("input[name=nombre]").fill("Elena Asesora");
  await form.locator("input[name=email]").fill("elena@asesoria-e2e.es");
  await form.locator("input[name=password]").fill("contraseña-de-elena-1");
  await form.locator("select[name=rol]").selectOption("asesoria");
  await form.getByLabel(/^Los de su rol \(Finanzas, Sentidiño BI\+\)/).check();
  await form.getByRole("button", { name: "Crear usuario" }).click();
  await expect(page.getByText(/elena@asesoria-e2e\.es · Asesoría/)).toBeVisible();
  const elena = await browser.newPage();
  await elena.goto("/login");
  await elena.fill("#email", "elena@asesoria-e2e.es");
  await elena.fill("#password", "contraseña-de-elena-1");
  await elena.click("button[type=submit]");
  await elena.waitForURL("**/resumen**");
  const advisorNav = elena.getByRole("navigation", { name: "Principal" });
  await expect(advisorNav.getByRole("link", { name: "Fiscalidad" })).toBeVisible();
  await expect(advisorNav.getByRole("link", { name: "Ajustes" })).toHaveCount(0);
  await elena.goto("/bi-plus/fiscalidad");
  await expect(elena.getByRole("heading", { level: 1 })).toHaveText("Fiscalidad");
  await expect(elena.getByRole("button", { name: "Crear en borrador" })).toHaveCount(0);
  await elena.goto("/ajustes/fiscalidad");
  await expect(elena.getByRole("navigation", { name: "Ajustes" }).getByRole("link")).toHaveText(["Fiscalidad"]);
  // Añade un perfil que empieza el año que viene: queda en el historial y hoy sigue vigente el anterior.
  const advisorProfile = elena.getByRole("form", { name: /^Perfil fiscal de / }).first();
  await expect(advisorProfile.getByLabel(/^Vigente desde/)).toHaveValue("2020-01-01");
  await advisorProfile.getByLabel(/^Vigente desde/).fill("2099-01-01");
  await advisorProfile.getByLabel(/^Territorio fiscal/).selectOption("canarias");
  await advisorProfile.getByRole("button", { name: "Guardar" }).click();
  await expect(advisorProfile.getByText(/Perfil fiscal guardado/)).toBeVisible();
  await elena.reload();
  await expect(elena.getByText(/Desde el 1 ene 2099: Canarias/)).toBeVisible();
  await expect(elena.getByRole("form", { name: /^Perfil fiscal de / }).first().getByLabel(/^Territorio fiscal/)).toHaveValue("peninsula_baleares");
  await elena.goto("/ajustes/usuarios");
  await expect(elena).toHaveURL(/\/sin-permiso/);
  await elena.goto("/bi-plus/plan/nueva");
  await expect(elena).toHaveURL(/\/sin-permiso/);
  await elena.close();

  const carla = await browser.newPage();
  await carla.goto("/login");
  await carla.fill("#email", "carla@cliente-e2e.es");
  await carla.fill("#password", "contraseña-de-carla-1");
  await carla.click("button[type=submit]");
  await carla.waitForURL("**/resumen**");
  const nav = carla.getByRole("navigation", { name: "Principal" });
  await expect(nav.getByRole("link", { name: "Preguntar" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Resultados" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Mi dashboard" })).toHaveCount(0);
  // Mi dashboard es de Finanzas: por la dirección tampoco existe para quien no lo tiene.
  await carla.goto("/mi-dashboard");
  await expect(carla.getByText("This page could not be found.")).toBeVisible();
  await expect(carla.getByRole("heading", { name: "Mi dashboard", level: 1 })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Centro de auditoría" })).toHaveCount(0);
  await carla.goto("/bi-plus");
  await expect(carla.getByText("Tu usuario no tiene acceso a Sentidiño BI+").first()).toBeVisible();
  await expect(carla.getByRole("table", { name: /Catálogo de controles/ })).toHaveCount(0);
  // Entrando por la dirección tampoco ve cifras de Finanzas: el motor ni se las da.
  await carla.goto("/resultados?periodo=anio");
  await carla.locator("main footer").waitFor();
  await expect(carla.getByText("Tu usuario no tiene acceso a Finanzas").first()).toBeVisible();
  await expect(carla.locator("section[aria-label=Indicadores]")).toHaveCount(0);
  // Ni las previsiones, que son de toda la empresa.
  await carla.goto("/previsiones");
  await expect(carla.getByText(/no tiene acceso a Finanzas/).first()).toBeVisible();
  // Ni «Análisis financiero II», que es parte de Finanzas: ni el índice ni la tesorería a 13 semanas.
  await expect(nav.getByRole("link", { name: "Análisis financiero II" })).toHaveCount(0);
  for (const path of ["/analisis-financiero", "/analisis-financiero/tesoreria"]) {
    await carla.goto(path);
    await expect(carla.getByText("This page could not be found.")).toBeVisible();
  }
  // El CRM sí, con los totales; el desglose por comercial es solo para administradores.
  await nav.getByRole("link", { name: "Previsión", exact: true }).click();
  await expect(carla.getByRole("heading", { name: "Este mes" })).toBeVisible();
  await expect(carla.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await expect(carla.locator("caption", { hasText: "Previsión por comercial" })).toHaveCount(0);
  await carla.close();
});

test("objetivos de contratación: se guardan por comercial y mes", async ({ page }) => {
  await signIn(page);
  await page.goto("/ajustes/objetivos?anio=2026");
  const company = page.getByLabel("Toda la empresa, ene 2026");
  const seller = page.getByLabel("Usuario BI, feb 2026");
  await company.fill("30.000");
  await seller.fill("12.00");
  await page.getByRole("button", { name: "Guardar objetivos de 2026" }).click();
  // Un importe ambiguo se rechaza y lo escrito no se pierde.
  await expect(page.getByText("«12.00» no es un importe válido")).toBeVisible();
  await expect(company).toHaveValue("30.000");
  await seller.fill("12.500,50");
  await page.getByRole("button", { name: "Guardar objetivos de 2026" }).click();
  await expect(page.getByText("Objetivos de 2026 guardados.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Toda la empresa, ene 2026")).toHaveValue("30.000");
  await expect(page.getByLabel("Usuario BI, feb 2026")).toHaveValue("12.500,50");
});

test("CRM: previsión, actividad y contratación con las cifras del motor", async ({ page }) => {
  await signIn(page);
  await page.goto("/crm");
  await expect(page.getByRole("heading", { name: "Este trimestre" })).toBeVisible();
  // Una ventana que parte meses no se compara con un objetivo mensual.
  const days90 = page.locator("section[aria-labelledby=ventana-90d]");
  await expect(days90.getByText("Ventana que parte meses")).toBeVisible();
  for (const [path, heading] of [
    ["/crm/actividad?periodo=anio", "Embudo del periodo"],
    ["/crm/contratacion?periodo=anio", "Contratado en el periodo"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  }

  // Suscripciones e instalaciones: entrada fija del menú; por defecto, el mes pasado. En enero de
  // 2026 empieza la suscripción S0001 (100,10 € al mes, Cliente Uno), que es un alta.
  await page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Suscripciones e instalaciones" }).click();
  await expect(page.getByRole("heading", { name: "Altas y bajas de suscripciones" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Mes pasado" })).toHaveAttribute("aria-current", "true");
  await page.goto("/crm/suscripciones?desde=2026-01-01&hasta=2026-01-31");
  const altas = page.getByRole("table", { name: "Altas de suscripciones del periodo" });
  await expect(altas.getByRole("link", { name: "Cliente Uno" })).toHaveAttribute("href", "/clientes/10");
  // Importe mensual de la fila y total, con el redondeo de la tabla (100,10 € → «100 €»).
  await expect(altas.getByRole("cell", { name: "100 €", exact: true })).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "Clientes con instalación" })).toBeVisible();
  expect(await audit(page, "suscripciones e instalaciones", { dark: true })).toEqual([]);

  // Informes comerciales (administración): tablas del motor y lectura de Claude comprobada.
  await page.goto("/crm/informes/direccion");
  await expect(page.getByRole("heading", { name: "Dirección comercial", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Este mes/ })).toBeVisible();
  await page.getByRole("button", { name: "Pedir lectura a Claude" }).click();
  await expect(page.getByText("Generado por Claude con las cifras del informe.")).toBeVisible({ timeout: 30_000 });
  // La primera lectura traía una cifra calculada por Claude: se rechazó y no se ve.
  await expect(page.getByText("99.999 €")).toHaveCount(0);
  await expect(page.getByText("Decisión propuesta:")).toBeVisible();
  // Con una sola instantánea semanal, la comparación no es evaluable y no se inventa.
  await page.goto("/crm/informes/cambios");
  await expect(page.getByText(/Comparación No evaluable/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Pedir lectura a Claude" })).toHaveCount(0);

  // Informes de un periodo: tablas del motor sin errores; lectura de Claude en uno.
  for (const [slug, heading] of [
    ["captacion", "Embudo del periodo"],
    ["conversion", "Dónde se frena la venta"],
    ["contratacion", "Por línea de servicio"],
    ["referidos", "Indicadores del periodo"],
  ]) {
    await page.goto(`/crm/informes/${slug}?periodo=anio`);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Pedir lectura a Claude" }).click();
  await expect(page.getByText("Generado por Claude con las cifras del informe.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("99.999 €")).toHaveCount(0);

  // Previsión de cierre, ganadas y perdidas y velocidad: entradas propias del menú.
  const menu = page.getByRole("navigation", { name: "Principal" });
  // Las gráficas de ECharts fallan en silencio si falta registrar un tipo: se vigilan los errores.
  const chartErrors: string[] = [];
  page.on("pageerror", (error) => chartErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /echarts|Component .* not exists/i.test(message.text())) chartErrors.push(message.text());
  });
  for (const [entry, heading, chart] of [
    ["Previsión de cierre", "Las cuatro miradas al cierre del periodo", ["Las cuatro previsiones frente al objetivo", "Reparto de la probabilidad por método"]],
    ["Ganadas y perdidas", "Cierre del periodo frente al anterior", ["Diagrama de caja del ciclo: ganadas y perdidas"]],
    ["Velocidad", "El ritmo de ventas y sus palancas", ["Diagrama de caja del ciclo de las ganadas"]],
  ] as const) {
    await menu.getByRole("link", { name: entry, exact: true }).click();
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    // Cada gráfica, con su tabla alternativa en el botón «Tabla» de su tarjeta.
    for (const title of chart) {
      const card = page.locator("section").filter({ has: page.getByRole("heading", { name: title }) });
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: "Tabla" }).click();
      await expect(card.getByRole("table")).toBeVisible();
      await card.getByRole("button", { name: "Gráfica" }).click();
      // Con casos se dibuja; sin ellos, el diagrama de caja lo dice en lugar de pintar una caja de ceros.
      await expect(card.locator("canvas").first().or(card.getByText("No hay casos suficientes para dibujar la distribución"))).toBeVisible();
    }
    await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
    await expect(menu.getByRole("link", { name: entry, exact: true })).toHaveAttribute("aria-current", "page");
    // «Informes comerciales» no se marca a la vez que el informe que tiene su propia entrada.
    await expect(menu.getByRole("link", { name: "Informes comerciales", exact: true })).not.toHaveAttribute("aria-current", "page");
  }
  expect(chartErrors).toEqual([]);
  // El informe de origen ya no existe: su ruta no pinta nada de él (la respuesta llega en flujo, con 200).
  await page.goto("/crm/informes/origen");
  await expect(page.getByRole("heading", { name: "Origen de las consultas" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Rendimiento por origen" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Origen", exact: true })).toHaveCount(0);

  // Salud de las propuestas: los mensajes de Odoo (solo metadatos) dan la última señal del cliente.
  await page.goto("/crm/informes/salud");
  await expect(page.getByRole("heading", { name: "Operaciones abiertas" })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "10 feb 2026" }).first()).toBeVisible();

  // Fiabilidad del forecast: sin instantáneas maduras lo dice y no inventa una comparación.
  await page.goto("/crm/informes/fiabilidad");
  await expect(page.getByRole("heading", { name: "Qué se puede evaluar ya" })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "Pendiente de maduración" }).first()).toBeVisible();

  // Encaje: la administración define el criterio y un dato de la cuenta lo hace evaluable.
  await page.goto("/ajustes/encaje");
  await page.getByLabel("Plantilla mínima").fill("200");
  await page.getByLabel("Plantilla máxima").fill("100");
  await page.getByRole("button", { name: "Guardar criterios" }).click();
  await expect(page.getByText(/mínima no puede ser mayor/)).toBeVisible();
  await page.getByLabel("Plantilla mínima").fill("20");
  await page.getByRole("button", { name: "Guardar criterios" }).click();
  await expect(page.getByText("Criterios de encaje guardados.")).toBeVisible();
  await page.goto("/crm/informes/prioridad");
  await expect(page.getByRole("heading", { name: "Cola de la semana" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Alto", exact: true })).toHaveCount(0);
  const facts = page.locator("form", { hasText: "Plantilla" }).filter({ hasText: "Cuenta" });
  const firstAccount = facts.locator("select option:not([disabled])").first();
  await facts.locator("select").selectOption((await firstAccount.getAttribute("value"))!);
  await facts.getByLabel("Plantilla").fill("50");
  await facts.getByRole("button", { name: "Guardar datos" }).click();
  await expect(page.getByText("Datos de la cuenta guardados.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Alto", exact: true }).first()).toBeVisible();

  // Atención de consultas: horario y objetivo en Ajustes, y el informe con sus tablas.
  await page.goto("/ajustes/atencion");
  await page.getByLabel("Objetivo por canal (opcional)").fill("Web una hora");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText(/escribe «Canal: minutos»/)).toBeVisible();
  await page.getByLabel("Objetivo por canal (opcional)").fill("Web: 60");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Horario y objetivos guardados.")).toBeVisible();
  await page.goto("/crm/informes/atencion?periodo=anio");
  await expect(page.getByRole("heading", { name: "Consultas que esperan" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Por canal de entrada" })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);

  // Seguimientos de hoy; una petición de no contacto suprime el recordatorio.
  await page.goto("/crm/informes/seguimiento");
  await expect(page.getByRole("heading", { name: "Para hoy" })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  const prefs = page.locator("form", { hasText: "Canal permitido" });
  const firstPref = prefs.locator("select").first().locator("option:not([disabled])").first();
  await prefs.locator("select").first().selectOption((await firstPref.getAttribute("value"))!);
  await prefs.getByRole("checkbox").check();
  await prefs.getByRole("button", { name: "Guardar preferencia" }).click();
  await expect(page.getByText(/no se recordará el seguimiento/)).toBeVisible();
  await expect(page.getByRole("cell", { name: "El cliente ha pedido que no se le contacte" })).toBeVisible();

  // Mapa de decisión: confirmar un papel exige persona y fuente; lo guardado llega al informe.
  await page.goto("/crm/informes/decision");
  const deals = page.locator("select[name=op] option:not([disabled])");
  await expect(deals.first()).toBeAttached();
  await page.selectOption("select[name=op]", (await deals.first().getAttribute("value"))!);
  await expect(page.getByRole("heading", { name: "Bloqueo prioritario" })).toBeVisible();
  await page.getByLabel("Quién autoriza el gasto: persona").fill("Dirección general");
  await page.locator("fieldset", { hasText: "Quién autoriza el gasto" }).getByLabel("Estado").selectOption("confirmado");
  await page.getByRole("button", { name: "Guardar mapa de decisión" }).click();
  await expect(page.getByText(/hay que indicar la fuente/)).toBeVisible();
  await page.getByLabel("Quién autoriza el gasto: fuente").fill("Lo confirmó en la reunión de alcance");
  await page.getByRole("button", { name: "Guardar mapa de decisión" }).click();
  await expect(page.getByText("Mapa de decisión guardado.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Dirección general" })).toBeVisible();

  // LinkedIn: autor del cliente, nombres del CRM bloqueados antes de enviar, tres borradores.
  await page.goto("/crm/linkedin");
  await page.getByLabel("Nombre").fill("Eugenia");
  await page.getByRole("button", { name: "Añadir autor" }).click();
  await expect(page.getByText("Autor guardado.")).toBeVisible();
  await page.reload();
  await page.getByLabel("Público").fill("Gerencia de obradores");
  await page.getByLabel("Sector").fill("Alimentación");
  await page.getByLabel("Tema").fill("Lo que aprendimos con Cliente Uno en los pedidos urgentes");
  await page.getByRole("button", { name: "Generar tres borradores" }).click();
  await expect(page.getByText(/«Cliente Uno» \(cliente\) en tema/)).toBeVisible();
  await page.getByLabel("Tema").fill("Pedidos de última hora en un obrador");
  await page.getByRole("button", { name: "Generar tres borradores" }).click();
  await page.waitForURL(/\/crm\/linkedin\?id=\d+/, { timeout: 30_000 });
  await expect(page.locator("article")).toHaveCount(3);
  // La cifra inventada del primer intento se rechazó: no aparece en ningún borrador.
  await expect(page.locator("textarea").filter({ hasText: "40 %" })).toHaveCount(0);
  await page.getByRole("button", { name: "Elegir y copiar" }).first().click();
  await expect(page.getByText(/Guardado y copiado/)).toBeVisible();
  await page.getByLabel("Enlace público, después de publicar").fill("https://www.linkedin.com/posts/eugenia-prueba");
  await page.getByRole("button", { name: "Marcar como publicada" }).click();
  await expect(page.getByText("Marcada como publicada.")).toBeVisible();
});

// Un solo inicio de sesión para las dos pantallas: el recorrido entero cabe en el límite de 15
// entradas por cuenta cada 15 minutos.
test("preparar la llamada y acción de hoy: guion comprobado y avisos que se atienden sin tocar Odoo", async ({ page }) => {
  await signIn(page);
  // Preparar la llamada: ficha del motor y guion de Claude comprobado.
  await page.goto("/crm/llamada");
  await expect(page.getByRole("heading", { name: "Preparar la llamada", level: 1 })).toBeVisible();
  // El Odoo de prueba tiene oportunidades abiertas: la primera es la de la tarea de planos vencida.
  const options = page.locator("select[name=op] option:not([disabled])");
  await expect(options.first()).toBeAttached();
  await page.selectOption("select[name=op]", (await options.first().getAttribute("value"))!);
  await expect(page.getByRole("heading", { name: "Ficha" })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Preparar con Claude" }).click();
  // El primer guion trae una cifra inventada; el servidor lo rechaza y solo se enseña el corregido.
  await expect(page.getByText("Generado por Claude con los datos disponibles.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("15 %")).toHaveCount(0);
  for (const title of ["Objetivo", "Para abrir", "Preguntas", "Siguiente paso"]) {
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  }
  // Queda guardado como sugerencia: al volver, se ve sin pedirlo otra vez.
  await page.reload();
  await expect(page.getByRole("button", { name: "Volver a preparar" })).toBeVisible();

  // Acción de hoy.
  await page.goto("/crm/hoy");
  await expect(page.getByRole("heading", { name: "Acción de hoy", level: 1 })).toBeVisible();
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByText(/no cambia nada en\s+Odoo/)).toBeVisible();
  const cards = page.locator("main ol > li").filter({ visible: true });
  const before = await cards.count();
  if (before > 0) {
    await cards.first().getByRole("button", { name: /^Marcar como hecho/ }).click();
    await expect(cards).toHaveCount(before - 1);
  } else {
    await expect(page.getByText("No hay avisos abiertos.")).toBeVisible();
  }
});

test("personalizar: cada usuario ordena y oculta bloques y fija elementos en Mi dashboard", async ({ page }) => {
  await signIn(page);
  await page.goto("/resumen");
  const blocks = page.locator("[data-element]");
  const before = await blocks.count();
  await page.getByRole("button", { name: "Personalizar" }).click();
  const dialog = page.getByRole("dialog", { name: "Personalizar esta pantalla" });
  const first = dialog.getByRole("button", { name: /^Ocultar «/ }).first();
  const hiddenName = ((await first.getAttribute("aria-label")) ?? "").replace(/^Ocultar /, "");
  await first.click();
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(blocks).toHaveCount(before - 1);
  await page.getByRole("button", { name: /Personalizar/ }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: `Mostrar ${hiddenName}` })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Restablecer" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(blocks).toHaveCount(before);

  // Mi dashboard (DASH-1): se fijan elementos de informes, persisten y se quitan. Va aquí, con la
  // sesión ya iniciada, porque cada inicio de sesión cuenta contra el límite de intentos.
  await page.goto("/mi-dashboard");
  await expect(page.getByRole("heading", { name: "Mi dashboard", level: 1 })).toBeVisible();
  await expect(page.getByText("Todavía no has fijado nada")).toBeVisible();
  // Se fija un elemento del Resumen y otro de Ventas, cada uno desde su informe.
  for (const path of ["/resumen", "/ventas"]) {
    await page.goto(path);
    await page.getByRole("button", { name: /^Fijar «.*» a mi dashboard$/ }).first().click();
    await expect(page.getByText("Añadido a Mi dashboard.")).toBeVisible();
  }
  await page.goto("/mi-dashboard");
  const remove = page.getByRole("button", { name: /^Quitar «.*» de mi dashboard$/ });
  await expect(remove).toHaveCount(2);
  await expect(page.locator("[data-variant=destructive]").filter({ visible: true })).toHaveCount(0);
  // Ordenar y ocultar es la personalización de siempre.
  await expect(page.getByRole("button", { name: "Personalizar" })).toBeVisible();
  // Persiste, y en su informe de origen el botón ya dice «Quitar».
  await page.reload();
  await expect(remove).toHaveCount(2);
  await page.goto("/resumen");
  await expect(page.getByRole("button", { name: /^Quitar «.*» de mi dashboard$/ })).toHaveCount(1);
  // Se quitan desde la propia página.
  await page.goto("/mi-dashboard");
  await remove.first().click();
  await expect(remove).toHaveCount(1);
  await remove.first().click();
  await expect(page.getByText("Todavía no has fijado nada")).toBeVisible();
  // Los bloques de BI+ no se fijan: dependen del contexto de su informe.
  await page.goto("/informes/auditoria-integral");
  await expect(page.getByRole("heading", { name: "Contexto y corte" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Fijar/ })).toHaveCount(0);
  await page.context().storageState({ path: ADMIN_SESSION });
});

test("conexión cortada a medio pintar: el servidor no da error y la consulta queda anotada", async ({ browser, baseURL }) => {
  // Quien cambia de pantalla antes de que la anterior termine de llegar corta la conexión, y Next da
  // esa petición por terminada aunque la página siga pintándose. Leer entonces la cookie de empresa o
  // la sesión fallaba en el servidor («used `cookies()` inside `after()`») sin que el navegador viera nada.
  const session = JSON.parse(readFileSync(ADMIN_SESSION, "utf8")) as { cookies: { name: string; value: string }[] };
  const cookie = session.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
  // El corte se barre entre 0 y 40 ms tras el primer byte: en ese tramo la página pide sus datos.
  // Cada petición lleva una marca en la URL, que acaba en el detalle de su línea del registro.
  const marks: string[] = [];
  for (const slug of ["resumen", "resultados"]) {
    for (let delay = 0; delay <= 40; delay += 2) {
      const mark = `${slug}-${String(delay).padStart(2, "0")}`;
      marks.push(mark);
      await cutShort(`${baseURL}/${slug}?corte=${mark}`, cookie, delay);
    }
  }

  // El trabajo de después de responder se hace igual: cada consulta cortada tiene su línea en el
  // registro de accesos. Leerlo da tiempo, además, a que el servidor termine con esas peticiones.
  const context = await browser.newContext({ storageState: ADMIN_SESSION });
  const page = await context.newPage();
  await expect(async () => {
    const noted: string[] = [];
    for (let number = 1; number <= 4; number += 1) {
      await page.goto(`/ajustes/auditoria?grupo=consultas&pagina=${number}`);
      await page.getByRole("navigation", { name: "Páginas del registro" }).waitFor();
      noted.push(...(await page.locator("tbody tr td:nth-child(4)").allTextContents()));
    }
    expect(marks.filter((mark) => !noted.some((detail) => detail.includes(`corte: ${mark}`)))).toEqual([]);
  }).toPass({ timeout: 30_000 });
  // Y las páginas siguen abriéndose enteras después de los cortes.
  for (const path of ["/resumen", "/resultados"]) {
    await page.goto(`${path}?periodo=anio`);
    await page.locator("main footer").waitFor();
    await expect(page.locator("main [data-variant=destructive]")).toHaveCount(0);
  }
  await context.close();

  expect(serverErrors().filter((line) => readsClosedRequest(line) || /Route \/(resumen|resultados)\b/.test(line))).toEqual([]);
});

test("BI+: calidad de todas las pantallas (accesibilidad, claro y oscuro y 390 px)", async ({ browser }) => {
  const context = await browser.newContext({ storageState: ADMIN_SESSION });
  const page = await context.newPage();
  const errors = collectErrors(page);
  const quality: string[] = [];
  const routes = [
    "/bi-plus",
    "/bi-plus/situacion",
    "/bi-plus/recomendaciones",
    "/bi-plus/hallazgos",
    "/bi-plus/diagnostico",
    "/bi-plus/plan",
    "/bi-plus/plan/nueva",
    "/bi-plus/escenarios",
    "/bi-plus/escenarios/comparar",
    "/bi-plus/fiscalidad",
    "/bi-plus/fiscalidad/parametros",
    "/bi-plus/fiscalidad/declaraciones",
    "/bi-plus/fiscalidad/deuda",
    `/bi-plus/fiscalidad/sociedades?ejercicio=${new Date().getFullYear()}`,
    "/ajustes/auditoria-contable",
  ];
  // Pantallas de detalle: se entra por el primer enlace de su listado, si hay datos.
  const details = [
    { list: "/bi-plus/hallazgos", link: /\/bi-plus\/hallazgos\/\d+$/ },
    { list: "/bi-plus/plan", link: /\/bi-plus\/plan\/\d+$/ },
    { list: "/bi-plus/escenarios", link: /\/bi-plus\/escenarios\/\d+$/ },
  ];
  // Cada pantalla debe tener su título de página (h1): si falta, se anota como fallo de calidad.
  const settle = async (where: string) => {
    await page.waitForLoadState("networkidle");
    const title = page.getByRole("heading", { level: 1 }).filter({ visible: true }).first();
    if (!(await title.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false))) quality.push(`${where}: sin título de página (h1)`);
  };
  for (const route of routes) {
    await page.goto(route);
    await settle(route);
    quality.push(...(await audit(page, route, { dark: true })));
  }
  for (const detail of details) {
    await page.goto(detail.list);
    await settle(detail.list);
    const href = await page.locator("a[href]").evaluateAll(
      (links, source) => (links as HTMLAnchorElement[]).map((a) => a.getAttribute("href") ?? "").find((h) => new RegExp(source).test(h)) ?? null,
      detail.link.source,
    );
    if (!href) continue;
    await page.goto(href);
    await settle(href);
    quality.push(...(await audit(page, href, { dark: true })));
  }
  expect(quality, "calidad de BI+: accesibilidad, claro y oscuro y 390 px").toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test("simulador: se activa persona a persona y cada plan es de quien lo crea", async ({ browser }) => {
  const adminContext = await browser.newContext({ storageState: ADMIN_SESSION });
  const page = await adminContext.newPage();
  // Sin activarlo, la asesora no lo tiene: no viene por rol (decisión S8).
  await page.goto("/ajustes/usuarios");
  const row = page.locator("li").filter({ hasText: "elena@asesoria-e2e.es" });
  await expect(row.getByLabel("Simulador de gestión")).not.toBeChecked();
  await expect(row.getByText(/Sentidiño BI\+ y Simulador de gestión/)).toHaveCount(0);
  await row.getByLabel("Simulador de gestión").check();
  await row.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(row.getByText("Guardado.")).toBeVisible();
  await page.reload();
  await expect(page.locator("li").filter({ hasText: "elena@asesoria-e2e.es" }).getByText(/Sentidiño BI\+ y Simulador de gestión/)).toBeVisible();

  const elena = await browser.newPage();
  const errors = collectErrors(elena);
  // Calidad (SIM-9): accesibilidad, claro y oscuro y 390 px de cada pantalla; se afirma todo al final.
  const quality: string[] = [];
  // Rendimiento (SIM-9): milisegundos de pantallas y del recálculo; se vigilan con holgura al final.
  const perf: Record<string, number> = {};
  await elena.goto("/login");
  await elena.fill("#email", "elena@asesoria-e2e.es");
  await elena.fill("#password", "contraseña-de-elena-1");
  await elena.click("button[type=submit]");
  await elena.waitForURL("**/resumen**");
  await elena.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Mis planes" }).click();
  await expect(elena.getByRole("heading", { name: "Simulador de gestión", level: 1 })).toBeVisible();
  await expect(elena.getByText("SIMULACIÓN — NO REAL").first()).toBeVisible();
  quality.push(...(await audit(elena, "lista de planes", { dark: true })));
  await capture(elena, "01-mis-planes");
  // Crea un plan a partir de los datos de Odoo; el periodo se dice en palabras al momento.
  await elena.getByLabel("Nombre del plan").fill("Plan e2e");
  await elena.getByLabel("Durante").selectOption("18");
  await expect(elena.getByText(/\(18 meses\)/)).toBeVisible();
  await elena.getByRole("button", { name: "Crear el plan" }).click();
  await elena.waitForURL(/\/simulador\/\d+$/);
  await expect(elena.getByRole("heading", { name: "Plan e2e", level: 1 })).toBeVisible();
  await expect(elena.getByText("Solo lo ves tú")).toBeVisible();
  // Next conserva oculta la página anterior: se mira solo lo visible.
  await elena.getByLabel("Nombre del plan").filter({ visible: true }).fill("Plan e2e revisado");
  await elena.getByRole("button", { name: "Guardar cambios" }).filter({ visible: true }).click();
  await expect(elena.getByText("Guardado.").filter({ visible: true })).toBeVisible();
  const planUrl = elena.url();
  quality.push(...(await audit(elena, "plan sin contenido", { dark: true })));
  await capture(elena, "02-plan");

  // Laboratorio: parte de los datos reales y el motor recalcula al mover una palanca.
  const labStart = Date.now();
  await elena.getByRole("link", { name: "Abrir el laboratorio" }).filter({ visible: true }).click();
  await elena.waitForURL(/\/laboratorio$/);
  await expect(elena.getByRole("heading", { name: "Laboratorio de escenarios", level: 1 })).toBeVisible();
  const results = elena.getByRole("list", { name: /^Resultados de/ }).filter({ visible: true });
  await expect(results).toBeVisible();
  perf.laboratorio = Date.now() - labStart;
  await expect(elena.getByText("Todavía no has movido ninguna palanca").filter({ visible: true })).toBeVisible();
  // El recálculo es la llamada al servidor que sigue a mover la palanca: se mide su ida y vuelta.
  const recalcStart = Date.now();
  await Promise.all([
    elena.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers()),
    elena.getByLabel("Precio de venta: valor exacto en %").filter({ visible: true }).fill("10"),
  ]);
  perf.recalculo = Date.now() - recalcStart;
  await expect(elena.getByText(/El resultado del periodo (pasa de|se queda)/).filter({ visible: true })).toBeVisible();
  await expect(elena.getByRole("heading", { name: "Del plan al escenario" }).filter({ visible: true })).toBeVisible();
  quality.push(...(await audit(elena, "laboratorio con una palanca", { dark: true })));
  await capture(elena, "03-laboratorio", { fullPage: true });
  await elena.getByRole("button", { name: "Todo al plan" }).filter({ visible: true }).click();
  await expect(elena.getByText("Todavía no has movido ninguna palanca").filter({ visible: true })).toBeVisible();
  await elena.goto(planUrl);

  // Asistente: parte de lo real, se corrige un valor y el motor recalcula la franja al momento.
  await elena.getByRole("link", { name: "Abrir el asistente" }).filter({ visible: true }).click();
  await elena.waitForURL(/\/asistente/);
  await expect(elena.getByRole("heading", { name: "Asistente del plan", level: 1 })).toBeVisible();
  await expect(elena.getByRole("region", { name: "Pregúntame" }).filter({ visible: true }).getByRole("button", { name: "¿Dónde pongo la paga extra?" })).toBeVisible();
  await elena.getByRole("button", { name: "Rellenar con mis datos de Odoo" }).click();
  await expect(elena.getByText("Borrador guardado")).toBeVisible();
  await elena.getByRole("button", { name: "Siguiente" }).click();
  await expect(elena.getByRole("heading", { name: /Paso 2 de 7/ })).toBeVisible();
  await expect(elena.getByText("De Odoo").first()).toBeVisible();
  quality.push(...(await audit(elena, "asistente, paso 2", { dark: true })));
  await capture(elena, "04-asistente-ventas");
  const strip = elena.getByRole("region", { name: "Efecto en tu plan" });
  await expect(strip).toContainText("Resultado del periodo");
  const before = await strip.innerText();
  const firstLine = elena.getByRole("listitem", { name: /^Línea de ventas/ }).first();
  await firstLine.getByLabel("¿Cómo quieres decirlo?").selectOption("importe");
  await firstLine.getByLabel("Importe al mes").fill("1.000");
  await expect.poll(async () => strip.innerText()).not.toBe(before);
  await expect(elena.getByText("Borrador guardado")).toBeVisible();
  // Un importe que no es un número se explica junto al campo y no se manda.
  await firstLine.getByLabel("Importe al mes").fill("1.2.3");
  await expect(firstLine.getByText(/no es un importe válido/)).toBeVisible();
  await firstLine.getByLabel("Importe al mes").fill("1.000");
  // Tabla mes a mes: una celda cambia, el motor valida y el total se actualiza; un error se explica en su celda.
  await elena.getByRole("button", { name: "Tabla mes a mes" }).click();
  const grid = elena.getByRole("table", { name: /Ventas de cada línea, mes a mes/ });
  await expect(grid).toBeVisible();
  const firstRow = grid.getByRole("row").nth(1);
  const firstCell = firstRow.getByRole("textbox").first();
  const rowTotal = firstRow.locator("td").nth(-2);
  const totalBefore = await rowTotal.innerText();
  await firstCell.fill("1.234,56");
  await expect.poll(async () => rowTotal.innerText()).not.toBe(totalBefore);
  await firstCell.fill("1.2.3");
  await expect(elena.getByRole("alert", { name: "Errores de la tabla" })).toContainText("no es un importe válido");
  await firstCell.fill("1.234,56");
  await expect(elena.getByRole("alert", { name: "Errores de la tabla" })).toHaveCount(0);
  // Plantilla: se descarga, se estropea una celda y el motor da exactamente ese error.
  const [download] = await Promise.all([elena.waitForEvent("download"), elena.getByRole("button", { name: "Descargar la plantilla de Excel" }).click()]);
  const template = new ExcelJS.Workbook();
  await template.xlsx.readFile(await download.path());
  const sheet = template.getWorksheet("Plan");
  expect(sheet?.getCell("A1").value).toBe("Tipo");
  expect(sheet?.getCell("A2").value).toBe("Ventas");
  const upload = async (value: string | number) => {
    sheet!.getCell("C2").value = value;
    const buffer = Buffer.from(await template.xlsx.writeBuffer());
    await elena.getByLabel("Archivo de Excel con la tabla del plan").setInputFiles({ name: "plan.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
  };
  await upload("1.2.3");
  const preview = elena.getByRole("region", { name: "Vista previa de la tabla" });
  await expect(preview.getByRole("heading", { name: "Hay 1 error en la tabla" })).toBeVisible();
  await expect(preview).toContainText("No se ha cambiado nada");
  await expect(preview.getByText("C2", { exact: true })).toBeVisible();
  await expect(preview).toContainText(/Fila 2, .* de \d{4}: «1\.2\.3» no es un importe válido\. Escribe, por ejemplo, 1\.234,56\./);
  // Una tabla pegada sin meses también se explica antes de cambiar nada.
  await elena.getByRole("button", { name: "Pegar una tabla" }).click();
  await elena.getByLabel("Pega aquí la tabla copiada de Excel").fill("Tipo\tConcepto\nVentas\tX");
  await elena.getByRole("button", { name: "Revisar la tabla pegada" }).click();
  await expect(elena.getByRole("region", { name: "Vista previa de la tabla" })).toContainText("La tabla tiene 0 meses y el plan dura 18.");
  // Un Excel correcto enseña lo que cambia y, al aplicarlo, la tabla lo recoge.
  await upload(777);
  await expect(elena.getByRole("region", { name: "Vista previa de la tabla" }).getByRole("heading", { name: "Esto es lo que cambiaría" })).toBeVisible();
  await elena.getByRole("button", { name: "Aplicar estos cambios" }).click();
  await expect(firstCell).toHaveValue("777");
  await expect(elena.getByText("Borrador guardado")).toBeVisible();
  await elena.getByRole("button", { name: "Formulario", exact: true }).click();
  // Pasa por todos los pasos hasta el resumen con Intro.
  for (const next of [/Paso 3 de 7/, /Paso 4 de 7/, /Paso 5 de 7/, /Paso 6 de 7/, /Paso 7 de 7/]) {
    await elena.getByRole("button", { name: "Siguiente" }).click();
    await expect(elena.getByRole("heading", { name: next })).toBeVisible();
  }
  await elena.getByRole("button", { name: "Ver el resumen" }).click();
  await expect(elena.getByRole("heading", { name: "Resumen de tu plan" })).toBeVisible();
  await expect(elena.getByText(/^Con este plan (ganas|pierdes|ni ganas)/)).toBeVisible();
  quality.push(...(await audit(elena, "resumen del plan")));
  await capture(elena, "05-resumen");
  // Se guardó: al recargar el contenido sigue ahí y el laboratorio parte de él.
  await expect(elena.getByText("Borrador guardado")).toBeVisible();
  await elena.reload();
  await expect(elena.getByRole("heading", { name: "Resumen de tu plan" })).toBeVisible();
  await elena.getByRole("link", { name: "Probar escenarios en el laboratorio" }).click();
  await elena.waitForURL(/\/laboratorio$/);
  await expect(elena.getByText("Parte del plan que has rellenado en el asistente").first()).toBeVisible();

  // Escenarios guardados: guardar con nombre, crear los tres rápidos, comparar, abrir y borrar.
  const panel = elena.getByRole("region", { name: "Escenarios guardados" }).filter({ visible: true });
  const price = elena.getByLabel("Precio de venta: valor exacto en %").filter({ visible: true });
  await expect(panel.getByText("Todavía no hay escenarios guardados en este plan.")).toBeVisible();
  // Sin palancas movidas no hay nada que guardar, y se dice por qué.
  await expect(panel.getByRole("button", { name: "Guardar este escenario" })).toBeDisabled();
  await expect(panel.getByText(/Mueve alguna palanca para guardar/)).toBeVisible();
  await price.fill("10");
  await expect(elena.getByText(/El resultado del periodo (pasa de|se queda)/).filter({ visible: true })).toBeVisible();
  await panel.getByLabel("Nombre del escenario").fill("Subida de precios");
  await panel.getByRole("button", { name: "Guardar este escenario" }).click();
  await expect(panel.getByText("Escenario «Subida de precios» guardado.")).toBeVisible();
  const saved = panel.getByRole("list", { name: "Escenarios guardados" });
  await expect(saved.getByRole("heading", { name: "Subida de precios" })).toBeVisible();
  await expect(saved).toContainText("Precio +10,0 %");
  await expect(saved).toContainText("Resultado al guardarlo:");
  // Un nombre repetido lo rechaza el motor con su mensaje y no guarda nada.
  await panel.getByLabel("Nombre del escenario").fill("subida de PRECIOS");
  await panel.getByRole("button", { name: "Guardar este escenario" }).click();
  await expect(panel.getByRole("alert")).toContainText("Ya hay un escenario con ese nombre en este plan.");
  await expect(saved.getByRole("heading", { name: /precios/i })).toHaveCount(1);
  // Los tres rápidos, con un margen que se valida.
  await panel.getByText("Crear prudente, base y optimista").click();
  await panel.getByLabel("Margen de volumen (%)").fill("80");
  await panel.getByRole("button", { name: "Crear los tres" }).click();
  await expect(panel.getByRole("alert")).toContainText("El margen tiene que estar entre el 1 % y el 50 %.");
  await panel.getByLabel("Margen de volumen (%)").fill("10");
  await panel.getByRole("button", { name: "Crear los tres" }).click();
  await expect(panel.getByText("Creados Prudente, Base y Optimista.")).toBeVisible();
  for (const name of ["Prudente", "Base", "Optimista"]) await expect(saved.getByRole("heading", { name })).toBeVisible();
  await expect(saved).toContainText("Volumen \u221210,0 %");
  await expect(saved).toContainText("Volumen +10,0 %");
  await expect(saved).toContainText("Sin tocar nada: es el plan tal cual");
  // Comparar: la primera marcada es la referencia y las diferencias salen del motor.
  await expect(panel.getByRole("button", { name: /^Comparar escenarios \(0\)/ })).toBeDisabled();
  await panel.getByLabel("Comparar «Prudente»").check();
  await expect(panel.getByRole("button", { name: /^Comparar escenarios \(1\)/ })).toBeDisabled();
  await panel.getByLabel("Comparar «Optimista»").check();
  await panel.getByRole("button", { name: /^Comparar escenarios \(2\)/ }).click();
  const comparison = panel.getByRole("table");
  await expect(comparison).toBeVisible();
  await expect(comparison.getByRole("columnheader", { name: /^Prudente/ })).toContainText("Referencia");
  await expect(comparison.getByRole("columnheader", { name: /^Optimista/ })).toBeVisible();
  for (const row of ["Ventas del periodo", "Resultado del periodo", "Caja mínima", "Caja al final", "Meses sin caja"]) await expect(comparison.getByRole("rowheader", { name: row })).toBeVisible();
  await expect(comparison.getByRole("row", { name: /^Ventas del periodo/ })).toContainText("más que la referencia");
  quality.push(...(await audit(elena, "laboratorio con escenarios y comparación", { dark: true })));
  await capture(elena, "07-comparacion", { fullPage: true });
  // Excel de la comparación: una columna por escenario, la referencia marcada y la etiqueta en cada hoja.
  const [comparisonFile] = await Promise.all([elena.waitForEvent("download"), panel.getByRole("button", { name: "Excel" }).click()]);
  expect(comparisonFile.suggestedFilename()).toMatch(/^simulador-.*-comparacion-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const comparisonBook = new ExcelJS.Workbook();
  await comparisonBook.xlsx.load(Buffer.concat(await (await comparisonFile.createReadStream()).toArray()) as unknown as ArrayBuffer);
  expect(comparisonBook.worksheets.map((sheet) => sheet.name)).toEqual(["Comparación", "Escenarios", "Notas"]);
  for (const sheet of comparisonBook.worksheets) expect(sheet.getCell("A1").value).toBe("SIMULACIÓN — NO REAL");
  const figures = comparisonBook.getWorksheet("Comparación");
  expect(figures?.getRow(4).values).toEqual([undefined, "Concepto", "Prudente (referencia)", "Optimista"]);
  // Las cifras son números de Excel, y la referencia no tiene diferencia consigo misma.
  expect(typeof figures?.getCell("B6").value).toBe("number");
  expect(figures?.getCell("B10").value).toBeNull();
  expect(typeof figures?.getCell("C10").value).toBe("number");
  // Con tres marcados no se puede añadir un cuarto.
  await panel.getByLabel("Comparar «Base»").check();
  await expect(panel.getByLabel("Comparar «Subida de precios»")).toBeDisabled();
  await panel.getByLabel("Comparar «Base»").uncheck();
  // Abrir un escenario carga sus palancas en el laboratorio.
  await elena.getByRole("button", { name: "Todo al plan" }).filter({ visible: true }).click();
  await expect(elena.getByText("Todavía no has movido ninguna palanca").filter({ visible: true })).toBeVisible();
  await panel.getByRole("button", { name: "Abrir «Subida de precios» en el laboratorio" }).click();
  await expect(panel.getByText(/Abierto «Subida de precios» en el laboratorio/)).toBeVisible();
  await expect(price).toHaveValue(/^10/);
  // Pregúntame: la pregunta sale del laboratorio con las palancas movidas y el asistente lee el escenario del motor.
  const help = elena.getByRole("region", { name: "Pregúntame" }).filter({ visible: true });
  await expect(help).toBeVisible();
  await help.getByRole("button", { name: "¿Qué ha cambiado y por qué?" }).click();
  const helper = elena.getByRole("dialog", { name: "Asistente" });
  await helper.getByRole("button", { name: "Enviar la pregunta" }).click();
  await expect(helper.getByText(/Con tus palancas, el resultado pasa de -?[\d.]+,\d{2} € a -?[\d.]+,\d{2} €/)).toBeVisible({ timeout: 60_000 });
  // Las palancas que tenía movidas en pantalla son las que llegaron al motor.
  await expect(helper.getByText("Palancas aplicadas: precio 10.0000")).toBeVisible();
  quality.push(...(await audit(elena, "asistente abierto en el laboratorio", { mobile: false })));
  await capture(elena, "08-pregunta");
  await helper.getByRole("button", { name: "Cerrar el asistente" }).click();
  // Excel del escenario abierto: cinco hojas, con su nombre y la etiqueta de simulación.
  const [scenarioFile] = await Promise.all([elena.waitForEvent("download"), elena.getByRole("button", { name: "Excel" }).filter({ visible: true }).first().click()]);
  expect(scenarioFile.suggestedFilename()).toMatch(/^simulador-.*-escenario-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const scenarioBook = new ExcelJS.Workbook();
  await scenarioBook.xlsx.load(Buffer.concat(await (await scenarioFile.createReadStream()).toArray()) as unknown as ArrayBuffer);
  expect(scenarioBook.worksheets.map((sheet) => sheet.name)).toEqual(["Resumen", "Mes a mes", "Qué explica la diferencia", "Palancas", "Notas"]);
  for (const sheet of scenarioBook.worksheets) expect(sheet.getCell("A1").value).toBe("SIMULACIÓN — NO REAL");
  const summaryBook = scenarioBook.getWorksheet("Resumen");
  expect(summaryBook?.getRow(4).values).toEqual([undefined, "Concepto", "Plan", "Escenario «Subida de precios»", "Diferencia"]);
  expect(typeof summaryBook?.getCell("C6").value).toBe("number");
  expect(scenarioBook.getWorksheet("Palancas")?.getCell("A5").value).toMatch(/^Precio \+10,0 %/);
  // PDF: se imprime la página; en papel salen la etiqueta, el escenario y lo movido, y no los controles.
  await elena.evaluate(() => {
    (window as unknown as { __printed: boolean }).__printed = false;
    window.print = () => {
      (window as unknown as { __printed: boolean }).__printed = true;
    };
  });
  await elena.getByRole("button", { name: "PDF" }).filter({ visible: true }).first().click();
  await expect.poll(() => elena.evaluate(() => (window as unknown as { __printed: boolean }).__printed)).toBe(true);
  await elena.emulateMedia({ media: "print" });
  await expect(elena.getByText(/^Palancas movidas: Precio \+10,0 %/)).toBeVisible();
  await expect(elena.getByText(/Escenario «Subida de precios»/).first()).toBeVisible();
  await expect(elena.getByRole("complementary", { name: "Palancas" })).toBeHidden();
  await expect(elena.getByRole("button", { name: "Excel" })).toHaveCount(0);
  await elena.emulateMedia({ media: "screen" });
  await expect(elena.getByText(/^Palancas movidas:/)).toBeHidden();
  // Borrar pide confirmación; cancelar no borra y confirmar sí.
  await panel.getByRole("button", { name: "Borrar «Base»" }).click();
  await panel.getByRole("button", { name: "Cancelar" }).click();
  await expect(saved.getByRole("heading", { name: "Base" })).toBeVisible();
  await panel.getByRole("button", { name: "Borrar «Base»" }).click();
  await panel.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(panel.getByText("Escenario «Base» borrado.")).toBeVisible();
  await expect(saved.getByRole("heading", { name: "Base" })).toHaveCount(0);
  // Persisten al recargar (sin palancas movidas, para que no salte el aviso de salida).
  await elena.getByRole("button", { name: "Todo al plan" }).filter({ visible: true }).click();
  await elena.reload();
  await expect(elena.getByRole("region", { name: "Escenarios guardados" }).getByRole("heading", { name: "Subida de precios" })).toBeVisible();
  await expect(elena.getByRole("region", { name: "Escenarios guardados" }).getByText("3 de 20")).toBeVisible();
  await elena.goto(planUrl);

  // Es privado: la administradora no lo ve en su lista ni entrando por la dirección.
  await page.goto("/simulador");
  await expect(page.getByText("Plan e2e revisado")).toHaveCount(0);
  await page.goto(new URL(planUrl).pathname);
  await expect(page.getByRole("heading", { name: "Plan e2e revisado" })).toHaveCount(0);

  // Ajustes del módulo: quién lo usa y valores por defecto.
  await page.goto("/ajustes/simulador");
  await expect(page.getByText(/Lo tienen activado 1 persona: Elena Asesora\./)).toBeVisible();
  quality.push(...(await audit(page, "ajustes del simulador", { dark: true })));
  await capture(page, "09-ajustes");
  await page.getByLabel("Duración de un plan nuevo").selectOption("24");
  await page.getByLabel("Ayuda con Claude dentro del simulador").uncheck();
  await page.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText("Ajustes guardados.")).toBeVisible();
  // Con la ayuda desactivada no sale «Pregúntame» y el laboratorio funciona entero.
  await elena.goto(`${planUrl}/laboratorio`);
  await expect(elena.getByRole("heading", { name: "Escenarios guardados" }).filter({ visible: true })).toBeVisible();
  await expect(elena.getByRole("region", { name: "Pregúntame" })).toHaveCount(0);
  await page.goto("/ajustes/simulador");
  await page.getByLabel("Ayuda con Claude dentro del simulador").check();
  await page.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText("Ajustes guardados.")).toBeVisible();
  await elena.reload();
  await expect(elena.getByRole("region", { name: "Pregúntame" }).filter({ visible: true })).toBeVisible();

  // Presupuesto: aprobar congela el plan y sus desviaciones se miden contra lo real. El plan de la
  // prueba empieza en el futuro, así que aún no ha terminado ningún mes y no hay nada que comparar.
  await elena.goto(planUrl);
  const approval = elena.getByRole("region", { name: /Aprobar como presupuesto/ }).filter({ visible: true });
  await expect(approval).toBeVisible();
  quality.push(...(await audit(elena, "plan listo para aprobar", { dark: true })));
  await capture(elena, "10-aprobar");
  await approval.getByRole("button", { name: "Aprobar como presupuesto" }).click();
  await expect(approval.getByText("Marca la casilla para confirmar que quieres aprobarlo y congelarlo.")).toBeVisible();
  await approval.getByLabel(/Quiero aprobar «Plan e2e revisado» como presupuesto/).check();
  const budgetStart = Date.now();
  await approval.getByRole("button", { name: "Aprobar como presupuesto" }).click();
  await elena.waitForURL(/\/simulador\/\d+\/presupuesto$/);
  await expect(elena.getByRole("heading", { name: "Presupuesto y desviaciones", level: 1 })).toBeVisible();
  perf.aprobarYVerPresupuesto = Date.now() - budgetStart;
  await expect(elena.getByText("SIMULACIÓN — NO REAL").first()).toBeVisible();
  await expect(elena.getByText(/Congelado el /)).toBeVisible();
  await expect(elena.getByText(/Todavía no ha terminado ningún mes del presupuesto/)).toBeVisible();
  quality.push(...(await audit(elena, "presupuesto sin meses cerrados", { dark: true })));
  await capture(elena, "11-presupuesto");
  // En el plan queda el aviso de congelado: ni se vuelve a aprobar ni se edita.
  const planStart = Date.now();
  await elena.goto(planUrl);
  await expect(elena.getByRole("heading", { name: "Presupuesto aprobado" }).filter({ visible: true })).toBeVisible();
  perf.plan = Date.now() - planStart;
  await expect(elena.getByText(/Este plan está congelado/).filter({ visible: true })).toBeVisible();
  await expect(elena.getByRole("link", { name: "Ver las desviaciones frente al real" }).filter({ visible: true })).toBeVisible();
  await expect(elena.getByRole("region", { name: /Aprobar como presupuesto/ })).toHaveCount(0);
  await expect(elena.getByLabel("Nombre del plan").filter({ visible: true })).toHaveCount(0);
  await expect(elena.getByText("Aprobado como presupuesto").filter({ visible: true }).first()).toBeVisible();
  quality.push(...(await audit(elena, "plan congelado")));
  await capture(elena, "12-plan-congelado");

  // Borrarlo pide confirmación y vuelve a la lista; uno aprobado avisa de que también se va su presupuesto.
  await elena.goto(planUrl);
  await elena.getByRole("button", { name: "Borrar el plan" }).click();
  await expect(elena.getByText("Marca la casilla para confirmar que quieres borrarlo.")).toBeVisible();
  await expect(elena.getByText(/también su presupuesto congelado y sus desviaciones/)).toBeVisible();
  await elena.getByLabel(/Quiero borrar «Plan e2e revisado»/).check();
  await elena.getByRole("button", { name: "Borrar el plan" }).click();
  await elena.waitForURL(/\/simulador$/);
  await expect(elena.getByText("Todavía no has creado ningún plan.")).toBeVisible();
  expect(quality, "calidad del simulador: accesibilidad, claro y oscuro y 390 px").toEqual([]);
  console.log(`RENDIMIENTO ${JSON.stringify(perf)}`);
  // El criterio del diseño (1,5 s por pantalla, 500 ms por recálculo) se mide en un equipo local y se documenta;
  // aquí solo se vigila con holgura, porque los ejecutores compartidos de la integración continua son más lentos.
  expect(perf.recalculo, "el recálculo se ha medido").toBeGreaterThan(0);
  for (const [name, ms] of Object.entries(perf)) expect(ms, `${name}: ${ms} ms`).toBeLessThan(name === "recalculo" ? 2_000 : 5_000);
  expect(errors).toEqual([]);
  await elena.close();
  await adminContext.close();
});

test("operación: panel de Sentidiño y privacidad pública", async ({ page, browser }) => {
  await signIn(page);
  await page.goto("/ajustes/sentidino");
  await expect(page.getByRole("heading", { name: "Panel de Sentidiño" })).toBeVisible();
  // La sincronización del paso anterior aparece, correcta, con su duración.
  await expect(page.getByRole("table", { name: "Últimas sincronizaciones" })).toContainText("Correcta");
  await expect(page.getByText(/peticiones/).first()).toBeVisible();

  await page.goto("/ajustes/privacidad");
  await page.getByLabel("Correo de privacidad de la empresa").fill("privacidad@cliente-e2e.es");
  await page.getByLabel("Correo de Sentidiño, encargado del tratamiento").fill("privacidad@sentidino.example");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Contactos guardados.")).toBeVisible();

  // La página de privacidad se lee sin entrar, con los contactos y la lista de datos de Odoo.
  const anonymous = await browser.newPage();
  await anonymous.goto("/privacidad");
  await expect(anonymous.getByRole("heading", { level: 1, name: "Privacidad" })).toBeVisible();
  await expect(anonymous.getByText("Cliente E2E, S.L.").first()).toBeVisible();
  await expect(anonymous.getByRole("link", { name: "privacidad@cliente-e2e.es" })).toBeVisible();
  await expect(anonymous.getByText("account.move.line")).toBeVisible();
  await anonymous.close();
});

test("datos del cliente: se exportan sin secretos y se borran por completo", async ({ page }) => {
  await signIn(page);
  // Empezar de cero: se borra la copia de Odoo y vuelve, idéntica, con la siguiente sincronización.
  await page.goto("/ajustes/datos");
  await page.getByLabel("Escribe BORRAR para confirmar").fill("borra");
  await page.getByRole("button", { name: "Borrar la copia de Odoo" }).click();
  await expect(page.getByRole("status").filter({ hasText: "escribe BORRAR" })).toBeVisible();
  await page.getByLabel("Escribe BORRAR para confirmar").fill("BORRAR");
  await page.getByRole("button", { name: "Borrar la copia de Odoo" }).click();
  await expect(page.getByText(/Copia de Odoo borrada/)).toBeVisible({ timeout: 90_000 });
  await page.goto("/clientes/ranking");
  await expect(page.getByText("No hay ventas a clientes en este periodo.")).toBeVisible();
  await page.goto("/ajustes/datos");
  await page.getByRole("button", { name: "Sincronizar ahora" }).click();
  await expect(page.getByText("Sincronización terminada.")).toBeVisible({ timeout: 90_000 });
  await page.goto("/clientes/ranking");
  await expect(page.locator("dl[aria-label='Totales del periodo']")).toContainText("2.933,63 €");
  await page.goto("/ajustes/privacidad");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Descargar los datos" }).click()]);
  const text = await (await download.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString("utf8"));
  const data = JSON.parse(text) as { cliente: string; tablas: Record<string, unknown[]> };
  expect(data.cliente).toBe("Cliente E2E, S.L.");
  // La administradora y Carla, la del paso de módulos.
  expect(data.tablas.users).toHaveLength(3);
  for (const secret of [ADMIN.password, "contraseña-de-carla-1", ODOO.apiKey, "$2b$", "$2a$"]) expect(text).not.toContain(secret);

  // Borrar exige escribir el nombre exacto.
  const confirm = page.getByLabel(/Para confirmar/);
  const button = page.getByRole("button", { name: "Borrar todos los datos" });
  await confirm.fill("Cliente E2E");
  await expect(button).toBeDisabled();
  await confirm.fill("Cliente E2E, S.L.");
  await button.click();
  await page.waitForURL("**/login**", { timeout: 90_000 });

  // Ya no queda nadie que pueda entrar.
  await page.fill("#email", ADMIN.email);
  await page.fill("#password", ADMIN.password);
  await page.click("button[type=submit]");
  await expect(page.getByText("Email o contraseña incorrectos.")).toBeVisible();
});

test("servidor web: ningún error por leer una petición ya cerrada en todo el recorrido", () => {
  // Va la última: mira la salida del servidor de todas las pruebas anteriores, no solo la de la
  // que corta conexiones a propósito. Si una pantalla vuelve a leer cookies o cabeceras tarde, falla.
  expect(serverErrors().filter(readsClosedRequest)).toEqual([]);
});
