import { describe, expect, it } from "vitest";

import { accentTheme, contrast, isHexColor, readableOn, shade } from "./brand-color";

describe("color de marca", () => {
  it("valida el formato", () => {
    expect(isHexColor("#1d4ed8")).toBe(true);
    for (const bad of ["#1D4ED8", "1d4ed8", "#fff", "red", "#1d4ed8;} body{display:none", null]) {
      expect(isHexColor(bad)).toBe(false);
    }
  });
  it("elige el texto que se lee", () => {
    expect(readableOn("#1d4ed8")).toBe("#ffffff");
    expect(readableOn("#fde047")).toBe("#0f1729");
  });
  it("aclara y oscurece", () => {
    expect(shade("#000000", 0.5)).toBe("#808080");
    expect(shade("#ffffff", -1)).toBe("#000000");
  });
  it("garantiza contraste del acento con los dos fondos", () => {
    for (const color of ["#fde047", "#ffffff", "#000000", "#0f172a", "#16a34a", "#e11d48"]) {
      const theme = accentTheme(color);
      expect(contrast(theme.light, "#ffffff")).toBeGreaterThanOrEqual(3);
      expect(contrast(theme.dark, "#161a22")).toBeGreaterThanOrEqual(3);
      expect(contrast(theme.light, theme.lightText)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.dark, theme.darkText)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("no toca un color que ya contrasta", () => {
    expect(accentTheme("#1d4ed8").light).toBe("#1d4ed8");
  });
});
