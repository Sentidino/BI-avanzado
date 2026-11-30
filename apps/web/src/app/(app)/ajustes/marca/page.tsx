import type { Metadata } from "next";
import { Suspense } from "react";

import { DEFAULT_BRAND_NAME, getBrand } from "@/lib/brand";
import { requireRole } from "@/lib/session";

import { BrandForm } from "./brand-form";

export const metadata: Metadata = { title: "Marca" };

async function Settings() {
  const user = await requireRole("cliente_admin");
  const brand = await getBrand(user.tenantId);
  return <BrandForm name={brand.custom && brand.name !== DEFAULT_BRAND_NAME ? brand.name : ""} color={brand.color} logo={brand.logo} />;
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Marca</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Nombre, color y logotipo con los que vuestros usuarios ven la aplicación.
        </p>
      </header>
      <Suspense fallback={<div className="h-80 max-w-xl animate-pulse rounded-xl bg-muted" />}>
        <Settings />
      </Suspense>
    </div>
  );
}
