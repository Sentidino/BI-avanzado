import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

/**
 * Comprobaciones de calidad del simulador (SIM-9): accesibilidad WCAG 2.1 AA con axe, ausencia de
 * desbordamiento horizontal a 390 px y claro y oscuro. No lanzan: devuelven lo que falla, para que el
 * recorrido recoja todo y lo afirme de una vez al final, en lugar de parar en la primera pantalla.
 */
const AXE_SOURCE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

type AxeNode = { target: unknown[]; html: string; failureSummary?: string; any: { data?: { contrastRatio?: number; fgColor?: string; bgColor?: string; expectedContrastRatio?: string } }[] };
type AxeViolation = { id: string; impact: string | null; help: string; nodes: AxeNode[] };

/** Lo que axe encuentra en la pantalla visible, ya resumido en una línea por regla. */
export async function axeViolations(page: Page, where: string): Promise<string[]> {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: AXE_SOURCE });
  const violations = await page.evaluate(async (tags) => {
    const axe = (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: AxeViolation[] }> } }).axe;
    return (await axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] })).violations;
  }, TAGS);
  const detail = (n: AxeNode): string => {
    const data = n.any[0]?.data;
    const contrast = data?.contrastRatio ? ` [contraste ${data.contrastRatio}:1, mínimo ${data.expectedContrastRatio}, texto ${data.fgColor} sobre ${data.bgColor}]` : "";
    return `${n.target.join(" ")}${contrast}${process.env.E2E_DETALLE ? ` <${n.html.slice(0, 140)}>` : ""}`;
  };
  return violations.map((v) => `${where}: ${v.id} (${v.impact}) ${v.help} — ${v.nodes.length} elemento(s), p. ej. ${v.nodes.slice(0, 2).map(detail).join(" | ")}`);
}

/** Elementos que sobresalen por la derecha de la pantalla: lo que produce desplazamiento horizontal. */
export async function overflowing(page: Page, where: string): Promise<string[]> {
  const found = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const bad: string[] = [];
    const worst: { right: number; name: string }[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || box.right <= width + 1) continue;
      // Un contenedor con su propio desplazamiento (una tabla ancha) o fijo (el asistente cerrado,
      // fuera de la pantalla) contiene lo que sobresale: no ensancha la página.
      let ancestor: HTMLElement | null = el;
      let contained = false;
      while (ancestor && ancestor !== document.body) {
        const style = getComputedStyle(ancestor);
        if (style.position === "fixed" || (ancestor !== el && ["auto", "scroll", "hidden", "clip"].includes(style.overflowX))) {
          contained = true;
          break;
        }
        ancestor = ancestor.parentElement;
      }
      if (!contained) worst.push({ right: Math.round(box.right), name: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${String(el.className).split(/\s+/).slice(0, 3).join(".")} (hasta ${Math.round(box.right)}px)` });
    }
    worst.sort((a, b) => b.right - a.right);
    bad.push(...worst.slice(0, 3).map((w) => w.name));
    if (bad.length === 0 && document.documentElement.scrollWidth > width + 1) {
      // Sin culpable a la vista: se oculta cada elemento por turno y se anotan los que, al faltar, quitan
      // el desplazamiento. El más pequeño de ellos (el más profundo) es el que ensancha la página.
      const fixers: { el: HTMLElement; size: number }[] = [];
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
        const previous = el.style.display;
        el.style.display = "none";
        if (document.documentElement.scrollWidth <= width + 1) fixers.push({ el, size: el.querySelectorAll("*").length });
        el.style.display = previous;
      }
      fixers.sort((a, b) => a.size - b.size);
      const first = fixers[0]?.el;
      if (first) {
        const chain: string[] = [];
        for (let el: HTMLElement | null = first; el; el = el.parentElement) {
          const box = el.getBoundingClientRect();
          chain.push(`${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 3).join(".")}{w=${Math.round(box.width)} x=${Math.round(box.left)} sw=${el.scrollWidth} cw=${el.clientWidth} ox=${getComputedStyle(el).overflowX} d=${getComputedStyle(el).display}}`);
        }
        bad.push(`cadena: ${chain.join(" < ")}`);
      }
      bad.push(...fixers.slice(0, 3).map(({ el }) => `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 4).join(".")} <${el.textContent?.trim().slice(0, 30)}> (${Math.round(el.getBoundingClientRect().right)}px)`));
    }
    return { scroll: document.documentElement.scrollWidth, width, bad: bad.slice(0, 4) };
  });
  return found.scroll > found.width + 1 ? [`${where}: desborda a ${found.width}px (ancho ${found.scroll}px), p. ej. ${found.bad.join(" | ")}`] : [];
}

/** Sin transiciones: al cambiar de tema los colores tardarían en llegar y axe mediría colores a medias. */
async function withoutTransitions(page: Page): Promise<void> {
  await page.evaluate(() => {
    if (document.getElementById("e2e-sin-transiciones")) return;
    const style = document.createElement("style");
    style.id = "e2e-sin-transiciones";
    style.textContent = "*,*::before,*::after{transition:none!important;animation:none!important}";
    document.head.appendChild(style);
  });
}

/** Sin cargas en curso y sin la barra de efectos del asistente atenuada (señal de «pendiente»). */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"], dl.opacity-55'), undefined, { timeout: 15_000 });
}

/**
 * Axe con un reintento para el contraste. Una barra atenuada a propósito mientras recalcula (o un fundido que
 * no ha terminado en un ejecutor lento) da un contraste bajo que no es del diseño; si es un defecto de verdad,
 * persiste cuando la pantalla ya está quieta y se informa igual.
 */
async function axeStable(page: Page, where: string): Promise<string[]> {
  const first = await axeViolations(page, where);
  if (!first.some((problem) => problem.includes("color-contrast"))) return first;
  await settled(page);
  await page.waitForTimeout(700);
  await settled(page);
  return axeViolations(page, where);
}

/** Axe en claro y en oscuro, y el desbordamiento a 390 px; devuelve el viewport y el tema como estaban. */
export async function audit(page: Page, where: string, options: { dark?: boolean; mobile?: boolean } = {}): Promise<string[]> {
  const problems: string[] = [];
  // Mientras el laboratorio recalcula, sus cifras se atenúan a propósito: se mide cuando ha terminado.
  // Sin cargas en curso y sin la barra de efectos atenuada: mientras recalcula baja su opacidad a propósito
  // (señal de «pendiente») y medir el contraste en ese instante daría un falso positivo.
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"], dl.opacity-55'), undefined, { timeout: 15_000 });
  await withoutTransitions(page);
  const previousTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? "claro");
  const viewport = page.viewportSize();
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "claro";
  });
  problems.push(...(await axeStable(page, `${where} [claro]`)));
  if (options.dark) {
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "oscuro";
    });
    problems.push(...(await axeStable(page, `${where} [oscuro]`)));
  }
  await page.evaluate((theme) => {
    document.documentElement.dataset.theme = theme;
  }, previousTheme);
  if (options.mobile !== false && viewport) {
    await page.setViewportSize({ width: 390, height: 844 });
    // Margen para que la maquetación se reacomode a la nueva anchura.
    await page.waitForTimeout(400);
    problems.push(...(await overflowing(page, `${where} [390 px]`)));
    await page.setViewportSize(viewport);
    await page.waitForTimeout(200);
  }
  return problems;
}

/** Guarda una captura del manual si se pide (E2E_CAPTURAS=1). En una ejecución normal no hace nada. */
export async function capture(page: Page, name: string, options: { fullPage?: boolean } = {}): Promise<void> {
  if (!process.env.E2E_CAPTURAS) return;
  const dir = join(process.cwd(), "..", "..", "docs", "simulador", "capturas");
  mkdirSync(dir, { recursive: true });
  if (options.fullPage) {
    // Las gráficas se dibujan al entrar en pantalla: se recorre la página para que salgan todas.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 500) {
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      window.scrollTo(0, 0);
    });
  }
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: options.fullPage ?? false, animations: "disabled" });
}
