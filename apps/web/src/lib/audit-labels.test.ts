import { describe, expect, it } from "vitest";

import { ACTION_GROUPS, actionLabel, describeDetail, groupOf, viewFilters } from "@/lib/audit-labels";

describe("registro de auditoría", () => {
  it("clasifica accesos, consultas y cambios", () => {
    expect(groupOf("login.fallido")).toBe("accesos");
    expect(groupOf("informe.consultado")).toBe("consultas");
    expect(groupOf("detalle.exportado")).toBe("consultas");
    expect(groupOf("asistente.pregunta")).toBe("consultas");
    expect(groupOf("informe.editado")).toBe("cambios");
    expect(groupOf("usuario.contraseña_cambiada")).toBe("cambios");
    expect(groupOf("odoo.conexion.guardar")).toBe("cambios");
    expect(groupOf("plan_cuentas.asignar")).toBe("cambios");
  });

  it("ningún patrón está en dos grupos", () => {
    const all = Object.values(ACTION_GROUPS).flatMap((group) => group.patterns as readonly string[]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("da un texto legible y no rompe con acciones desconocidas", () => {
    expect(actionLabel("detalle.exportado")).toBe("Detalle exportado");
    expect(actionLabel("algo.nuevo")).toBe("algo.nuevo");
  });

  it("resume el detalle en una frase y lo acorta", () => {
    expect(describeDetail({ desde: "2026-01-01", filtros: { empresa: [1, 2] }, activo: true, vacio: null })).toBe(
      "desde: 2026-01-01 · filtros: empresa 1, 2 · activo: sí",
    );
    expect(describeDetail({})).toBe("");
    expect(describeDetail({ pregunta: "x".repeat(400) }).length).toBe(220);
  });

  it("de los parámetros de la página guarda solo filtros con nombre válido, ordenados y acotados", () => {
    expect(viewFilters({ periodo: "anio", empresa: ["1", "2"], "<script>": "x", vacio: "", largo: "y".repeat(300) })).toEqual({
      empresa: "1,2",
      largo: "y".repeat(120),
      periodo: "anio",
    });
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${String.fromCharCode(97 + i)}`, "1"]));
    expect(Object.keys(viewFilters(many)).length).toBe(12);
  });
});
