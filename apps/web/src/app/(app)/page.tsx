import { redirect } from "next/navigation";

/** El inicio es el resumen ejecutivo. */
export default function HomePage() {
  redirect("/resumen");
}
