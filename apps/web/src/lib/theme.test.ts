import { describe, expect, it } from "vitest";

import { isTheme, THEME_SCRIPT } from "./theme";

function run(stored: string | null, prefersDark: boolean, broken = false): string | undefined {
  const dataset: Record<string, string> = {};
  const localStorage = {
    getItem: () => {
      if (broken) throw new Error("bloqueado");
      return stored;
    },
  };
  const matchMedia = () => ({ matches: prefersDark });
  new Function("localStorage", "matchMedia", "document", THEME_SCRIPT)(localStorage, matchMedia, {
    documentElement: { dataset },
  });
  return dataset.theme;
}

describe("tema", () => {
  it("aplica el tema guardado", () => {
    expect(run("cielo", true)).toBe("cielo");
    expect(run("oscuro", false)).toBe("oscuro");
  });
  it("sin tema guardado sigue al sistema", () => {
    expect(run(null, true)).toBe("oscuro");
    expect(run(null, false)).toBe("claro");
  });
  it("ignora valores desconocidos y un almacenamiento bloqueado", () => {
    expect(run("<script>", false)).toBe("claro");
    expect(run(null, true, true)).toBe("claro");
    expect(isTheme("cielo")).toBe(true);
    expect(isTheme("rosa")).toBe(false);
  });
});
