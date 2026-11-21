import type { Metadata } from "next";

import { ReportScreen } from "@/components/reports/screen";

export const metadata: Metadata = { title: "Clientes" };

/** Esta página es un informe: su contenido es configuración (src/lib/reports), no código. */
export default function Page({ searchParams }: PageProps<"/clientes">) {
  return <ReportScreen slug="clientes" path="/clientes" searchParams={searchParams} />;
}
