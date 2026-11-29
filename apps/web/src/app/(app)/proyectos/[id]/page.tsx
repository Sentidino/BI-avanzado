import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardSkeleton } from "@/components/dashboard/states";
import { ProjectContent } from "@/components/proyectos/project-detail-view";

export const metadata: Metadata = { title: "Proyecto" };

async function Project({ params }: { params: Promise<{ id: string }> }) {
  return <ProjectContent id={(await params).id} />;
}

export default function Page({ params }: PageProps<"/proyectos/[id]">) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Project params={params} />
    </Suspense>
  );
}
