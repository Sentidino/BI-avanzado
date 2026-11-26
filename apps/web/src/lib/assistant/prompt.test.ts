import { describe, expect, it } from "vitest";

import { SYSTEM_PROMPT, contextBlock } from "./prompt";

describe("instrucciones del asistente para el tablero de gerencia", () => {
  it("fijan el papel de consultor y auditor y sus límites", () => {
    expect(SYSTEM_PROMPT).toContain("# Tablero de gerencia: consultor y auditor");
    for (const rule of ["nunca sumes empresas", "no hay umbrales", "No inventes recomendaciones nuevas ni estimes ahorros", "No sustituyes a la asesoría fiscal o contable", "como mucho tres puntos"]) {
      expect(SYSTEM_PROMPT, rule).toContain(rule);
    }
    // Texto fijo: sin fechas ni datos del cliente, para que la caché de prompts lo reutilice.
    expect(SYSTEM_PROMPT).not.toMatch(/\b20\d{2}-\d{2}-\d{2}\b/);
  });

  it("el contexto dice la pantalla y la empresa desde las que se pregunta", () => {
    const block = contextBlock({ pagina: "Mejoras y recomendaciones (tablero de gerencia de Sentidiño BI+)", empresa: "2" }, "2026-11-26");
    expect(block).toContain("El usuario está en la página: Mejoras y recomendaciones (tablero de gerencia de Sentidiño BI+).");
    expect(block).toContain("Empresa seleccionada (identificador): 2.");
    expect(contextBlock({ pagina: "Situación de la empresa" }, "2026-11-26")).toContain("Empresa: todas.");
  });
});
