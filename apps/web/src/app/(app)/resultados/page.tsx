import type { Metadata } from "next";

import { ReportScreen } from "@/components/reports/screen";

export const metadata: Metadata = { title: "Resultados" };

/** Esta página es un informe: su contenido es configuración (src/lib/reports), no código. */
export default function Page({ searchParams }: PageProps<"/resultados">) {
  return <ReportScreen slug="resultados" path="/resultados" searchParams={searchParams} />;
}
