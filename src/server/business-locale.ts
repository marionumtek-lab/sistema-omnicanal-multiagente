import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isMexicanBusiness } from "@/lib/business-locale";
import { getBranding } from "@/server/branding";

/** `isMexicanBusiness` con los datos del negocio (moneda de la marca y zona horaria guardada). */
export async function isMexicanOrg(organizationId: string): Promise<boolean> {
  const { currency } = await getBranding(organizationId);
  if (currency !== "USD") return isMexicanBusiness(currency, null);
  const rows = await getDb()
    .select({ timezone: schema.calendarSettings.timezone })
    .from(schema.calendarSettings)
    .where(scoped(schema.calendarSettings.organizationId, organizationId))
    .limit(1);
  return isMexicanBusiness(currency, rows[0]?.timezone);
}
