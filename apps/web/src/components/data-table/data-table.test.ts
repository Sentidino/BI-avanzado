import { describe, expect, it } from "vitest";

import { formatCell } from "./data-table";

describe("formatCell", () => {
  it("formatea cada tipo en es-ES y deja «No evaluable» para las cifras sin dato", () => {
    expect(formatCell("520000.00", "money")).toBe("520.000 €");
    expect(formatCell("0.9167", "percent")).toMatch(/^91,7\s%$/u);
    expect(formatCell(1234, "int")).toBe("1.234");
    expect(formatCell(1, "days")).toBe("1 día");
    expect(formatCell(null, "money")).toBe("No evaluable");
    expect(formatCell(null, "text")).toBe("—");
    expect(formatCell(null, "date")).toBe("—");
    expect(formatCell({ text: "Flagship", href: null }, "link")).toBe("Flagship");
    expect(formatCell("2026-11-08", "date")).toBe("8 nov 2026");
  });
});
