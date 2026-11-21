import type { Metadata } from "next";

import { ReportScreen } from "@/components/reports/screen";

export const metadata: Metadata = { title: "Compras" };

/** Esta página es un informe: su contenido es configuración (src/lib/reports), no código. */
export default function Page({ searchParams }: PageProps<"/compras">) {
  return <ReportScreen slug="compras" path="/compras" searchParams={searchParams} />;
}
