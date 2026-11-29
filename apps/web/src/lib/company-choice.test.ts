import { describe, expect, it } from "vitest";

import { isValidChoice, resolveCompany } from "@/lib/company-choice";

const two = [
  { id: 5, nombre: "Filial" },
  { id: 2, nombre: "Matriz" },
];

describe("company-choice", () => {
  it("con una sola empresa no hay nada que elegir ni que filtrar", () => {
    expect(resolveCompany("7", [{ id: 1, nombre: "Única" }])).toMatchObject({ selected: null, value: "todas" });
    expect(resolveCompany(undefined, [])).toMatchObject({ selected: null });
  });

  it("con varias y sin elección, enseña la principal (id más bajo), nunca la suma", () => {
    expect(resolveCompany(undefined, two)).toMatchObject({ selected: 2, value: "2" });
  });

  it("respeta la empresa elegida y «todas» solo si se pide", () => {
    expect(resolveCompany("5", two)).toMatchObject({ selected: 5, value: "5" });
    expect(resolveCompany("todas", two)).toMatchObject({ selected: null, value: "todas" });
  });

  it("una elección desconocida o manipulada vuelve a la principal", () => {
    expect(resolveCompany("99", two).selected).toBe(2);
    expect(resolveCompany("5 OR 1=1", two).selected).toBe(2);
  });

  it("solo se pueden guardar empresas que existen", () => {
    expect(isValidChoice("5", two)).toBe(true);
    expect(isValidChoice("todas", two)).toBe(true);
    expect(isValidChoice("99", two)).toBe(false);
  });
});
