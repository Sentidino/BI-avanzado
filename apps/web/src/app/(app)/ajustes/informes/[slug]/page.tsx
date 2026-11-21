import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ReportEditor } from "@/components/reports/editor";
import { getCatalog } from "@/lib/reports/catalog";
import { getReport } from "@/lib/reports/store";
import { requireRole } from "@/lib/session";

export const metadata: Metadata = { title: "Editar informe" };

async function Editor({ params }: { params: Promise<{ slug: string }> }) {
  const user = await requireRole("cliente_admin");
  const { slug } = await params;
  const [report, catalog] = await Promise.all([getReport(user.tenantId, slug), getCatalog(user.tenantId)]);
  if (!report) notFound();
  return (
    <>
      <header>
        <p className="text-[13px] text-muted-foreground">
          <Link href="/ajustes/informes" className="underline-offset-4 hover:underline">
            Informes
          </Link>{" "}
          / Editar
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.025em]">{report.titulo}</h1>
      </header>
      <ReportEditor key={slug} initial={report} isNew={false} catalog={catalog} />
    </>
  );
}

export default function Page({ params }: PageProps<"/ajustes/informes/[slug]">) {
  return (
    <div className="grid gap-6">
      <Suspense fallback={<div className="h-[32rem] animate-pulse rounded-xl bg-muted" />}>
        <Editor params={params} />
      </Suspense>
    </div>
  );
}
