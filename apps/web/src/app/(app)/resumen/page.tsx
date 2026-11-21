import type { Metadata } from "next";

import { ReportScreen } from "@/components/reports/screen";

export const metadata: Metadata = { title: "Resumen ejecutivo" };

/** Esta página es un informe: su contenido es configuración (src/lib/reports), no código. */
export default function Page({ searchParams }: PageProps<"/resumen">) {
  return <ReportScreen slug="resumen" path="/resumen" searchParams={searchParams} />;
}
