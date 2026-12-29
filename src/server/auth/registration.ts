import { count } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { isSuperAdminEmail } from "@/lib/superadmin";

/**
 * Registro público cerrado tras la primera organización (FR-060), salvo la
 * variable de escape ALLOW_SIGNUP=true. Las cuentas de equipo las crea el
 * propietario (bypass interno del gate).
 *
 * Con la instancia ya instalada, un correo de SUPERADMIN_EMAILS no se puede registrar por la puerta pública aunque el
 * registro esté abierto: no se verifica el correo, así que cualquiera podría quedarse con el panel de la instancia.
 */
export async function isPublicSignupAllowed(email?: string | null): Promise<boolean> {
  const open = process.env.ALLOW_SIGNUP === "true";
  const reserved = isSuperAdminEmail(email);
  if (open && !reserved) return true;
  const db = getDb();
  const rows = await db.select({ n: count() }).from(schema.organization);
  return (rows[0]?.n ?? 0) === 0;
}
