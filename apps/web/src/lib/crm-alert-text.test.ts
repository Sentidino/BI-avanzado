import { describe, expect, it } from "vitest";

import { alertText, contactStep, postponeDate } from "./crm-alert-text";

const monteverde = { nombre: "Flagship 400 m²", etapa: "New", importe: "520000.00", tiene_correo: true, tiene_telefono: false };

describe("alertText", () => {
  it("explica el compromiso vencido y sugiere correo si falta teléfono", () => {
    const text = alertText(
      { regla: "vencida", evidencia: { resumen: "Solicitar planos al cliente", fecha_limite: "2026-11-08", dias_vencida: 16 } },
      monteverde,
    );
    expect(text.titulo).toBe("Recupera «Solicitar planos al cliente»");
    expect(text.porQue).toBe("La tarea «Solicitar planos al cliente» venció el 8 nov 2026, hace 16 días, y sigue pendiente.");
    expect(text.accion).toMatch(/^No consta teléfono: escribe un correo breve/);
  });

  it("deja el importe en formato español y nunca inventa un canal", () => {
    expect(alertText({ regla: "sin_fecha", evidencia: { importe: "520000.00" } }, monteverde).porQue).toContain("520.000\u00a0€");
    expect(contactStep({ ...monteverde, tiene_correo: false })).toMatch(/No constan teléfono ni correo/);
    expect(contactStep({ ...monteverde, tiene_telefono: true })).toBe("Llama");
  });

  it("da la cobertura del mes con sus componentes", () => {
    const text = alertText(
      {
        regla: "cobertura",
        evidencia: { comercial: "Beatriz", objetivo: "30000.00", contratado: "5000.00", ponderado: "22500.00", prevision: "27500.00", cobertura: "0.9167", deficit: "2500.00" },
      },
      null,
    );
    expect(text.titulo).toBe("Previsión del mes de Beatriz por debajo del objetivo");
    expect(text.porQue).toContain("cobertura del 91,7 %");
    expect(text.porQue).toContain("Faltan 2.500\u00a0€");
  });
});

describe("postponeDate", () => {
  it("calcula mañana, el próximo lunes y una semana", () => {
    expect(postponeDate("manana", "2026-11-24")).toBe("2026-11-25");
    expect(postponeDate("lunes", "2026-11-24")).toBe("2026-11-30");
    expect(postponeDate("lunes", "2026-11-30")).toBe("2026-12-07");
    expect(postponeDate("semana", "2026-11-24")).toBe("2026-12-01");
    expect(postponeDate("otro", "2026-11-24")).toBeNull();
  });
});
