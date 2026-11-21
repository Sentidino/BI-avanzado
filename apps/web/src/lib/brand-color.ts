/** Color de acento del cliente: validación y variantes con contraste suficiente. */
const HEX = /^#[0-9a-f]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** Luminancia relativa WCAG. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Mezcla hacia blanco (cantidad > 0) o hacia negro (cantidad < 0). */
export function shade(hex: string, amount: number): string {
  const target = amount >= 0 ? 255 : 0;
  const t = Math.abs(amount);
  return `#${channels(hex)
    .map((c) => Math.round(c + (target - c) * t).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Texto que se lee sobre el color: blanco o casi negro, el que más contraste dé. */
export function readableOn(hex: string): string {
  return contrast(hex, "#ffffff") >= contrast(hex, "#0f1729") ? "#ffffff" : "#0f1729";
}

/**
 * Variables CSS del acento para los fondos claros y para el oscuro. Si el color elegido no se
 * distingue lo bastante del fondo, se oscurece o se aclara hasta que lo haga (3:1 como mínimo).
 */
export function accentTheme(hex: string): { light: string; lightText: string; dark: string; darkText: string } {
  let light = hex;
  for (let i = 0; i < 12 && contrast(light, "#ffffff") < 3; i++) light = shade(light, -0.12);
  let dark = hex;
  for (let i = 0; i < 12 && contrast(dark, "#161a22") < 3; i++) dark = shade(dark, 0.12);
  return { light, lightText: readableOn(light), dark, darkText: readableOn(dark) };
}
