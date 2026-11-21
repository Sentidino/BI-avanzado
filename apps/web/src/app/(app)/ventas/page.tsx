import type { Metadata } from "next";

import { ReportScreen } from "@/components/reports/screen";

export const metadata: Metadata = { title: "Ventas" };

/** Esta página es un informe: su contenido es configuración (src/lib/reports), no código. */
export default function Page({ searchParams }: PageProps<"/ventas">) {
  return <ReportScreen slug="ventas" path="/ventas" searchParams={searchParams} />;
}
