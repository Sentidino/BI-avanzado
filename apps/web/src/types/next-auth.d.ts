import type { DefaultSession } from "next-auth";

import type { Role } from "@/lib/roles";

declare module "next-auth" {
  interface User {
    role: Role;
    tenantId: string;
    /** Milisegundos de la entrada, según el reloj de la base de datos. */
    loginAt: number;
  }

  interface Session {
    user: {
      id: string;
      role: Role;
      tenantId: string;
      /** Milisegundos de la entrada. 0 en sesiones anteriores a que existiera el dato. */
      loginAt: number;
    } & DefaultSession["user"];
  }
}
