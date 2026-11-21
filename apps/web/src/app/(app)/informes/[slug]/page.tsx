import type { Metadata } from "next";

import { ReportScreen } from "@/components/reports/screen";

export const metadata: Metadata = { title: "Informe" };

/** Informe a medida del cliente, guardado como configuración. */
export default function Page({ params, searchParams }: PageProps<"/informes/[slug]">) {
  return <ReportScreen slug={params.then((value) => value.slug)} searchParams={searchParams} />;
}
