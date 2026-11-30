import "server-only";

import { cache } from "react";

import { accentTheme, isHexColor } from "@/lib/brand-color";
import { query } from "@/lib/db";

export const DEFAULT_BRAND_NAME = "Sentidiño BI+";
export const MAX_LOGO_BYTES = 100 * 1024;

export type Brand = { name: string; color: string | null; logo: string | null; custom: boolean };

/** Marca del cliente. Lo que no haya configurado se queda con la de Sentidiño. */
export const getBrand = cache(async (tenantId: string): Promise<Brand> => {
  const rows = await query<{ brand_name: string | null; brand_color: string | null; brand_logo: string | null }>(
    "SELECT brand_name, brand_color, brand_logo FROM tenants WHERE id = $1",
    [tenantId],
  );
  const row = rows[0];
  return {
    name: row?.brand_name?.trim() || DEFAULT_BRAND_NAME,
    color: isHexColor(row?.brand_color) ? row.brand_color : null,
    logo: row?.brand_logo ?? null,
    custom: Boolean(row?.brand_name || row?.brand_color || row?.brand_logo),
  };
});

export async function saveBrand(
  tenantId: string,
  brand: { name: string | null; color: string | null; logo?: string | null },
): Promise<void> {
  // `logo` sin definir conserva el que hay; null lo quita.
  if (brand.logo === undefined) {
    await query("UPDATE tenants SET brand_name = $2, brand_color = $3 WHERE id = $1", [tenantId, brand.name, brand.color]);
  } else {
    await query("UPDATE tenants SET brand_name = $2, brand_color = $3, brand_logo = $4 WHERE id = $1", [
      tenantId,
      brand.name,
      brand.color,
      brand.logo,
    ]);
  }
}

/** Hoja de estilos con el acento del cliente. El color ya está validado como #rrggbb. */
export function accentCss(color: string): string {
  const { light, lightText, dark, darkText } = accentTheme(color);
  return (
    `:root{--primary:${light};--primary-foreground:${lightText};--ring:${light}}` +
    `:root[data-theme="oscuro"]{--primary:${dark};--primary-foreground:${darkText};--ring:${dark}}`
  );
}

const SIGNATURES: [string, number[]][] = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["image/webp", [0x52, 0x49, 0x46, 0x46]],
];

/** Convierte el archivo subido en data URL, comprobando tamaño y que de verdad es una imagen. */
export function logoDataUrl(bytes: Uint8Array): { ok: true; url: string } | { ok: false; error: string } {
  if (bytes.length > MAX_LOGO_BYTES) return { ok: false, error: "El logotipo pesa más de 100 KB." };
  const match = SIGNATURES.find(([, magic]) => magic.every((byte, index) => bytes[index] === byte));
  if (!match) return { ok: false, error: "El logotipo debe ser una imagen PNG, JPEG o WebP." };
  if (match[0] === "image/webp" && String.fromCharCode(...bytes.slice(8, 12)) !== "WEBP") {
    return { ok: false, error: "El logotipo debe ser una imagen PNG, JPEG o WebP." };
  }
  return { ok: true, url: `data:${match[0]};base64,${Buffer.from(bytes).toString("base64")}` };
}
