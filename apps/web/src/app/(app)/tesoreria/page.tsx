import type { Metadata } from "next";

import { ReportScreen } from "@/components/reports/screen";

export const metadata: Metadata = { title: "Tesorería" };

/** Esta página es un informe: su contenido es configuración (src/lib/reports), no código. */
export default function Page({ searchParams }: PageProps<"/tesoreria">) {
  return <ReportScreen slug="tesoreria" path="/tesoreria" searchParams={searchParams} />;
}
