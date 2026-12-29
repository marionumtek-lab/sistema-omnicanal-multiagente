import { z } from "zod";
import { apiError, parseBody, withCapability } from "@/lib/api";
import { CalendarSettingsError, getSettings, upsertSettings } from "@/server/agenda/settings";

export const dynamic = "force-dynamic";

/**
 * La zona horaria del negocio. Vive en `calendar_settings`, pero la usan también reportes, catálogo y automatizaciones:
 * por eso se puede fijar aunque la agenda esté apagada.
 */
export const GET = withCapability("company_config", async (session) => {
  const { timezone } = await getSettings(session.organizationId);
  return Response.json({ timezone });
});

export const PUT = withCapability("company_config", async (session, req: Request) => {
  const body = await parseBody(req, z.object({ timezone: z.string().trim().min(1).max(64) }));
  if (!body.ok) return body.response;
  try {
    const { timezone } = await upsertSettings(session.organizationId, { timezone: body.data.timezone });
    return Response.json({ timezone });
  } catch (err) {
    if (err instanceof CalendarSettingsError) return apiError(422, "invalid_body", err.message);
    throw err;
  }
});
