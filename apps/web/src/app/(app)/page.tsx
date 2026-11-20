import { redirect } from "next/navigation";

/** Hasta que existan los dashboards (fase 5), el inicio lleva a la página Estado. */
export default function HomePage() {
  redirect("/estado");
}
