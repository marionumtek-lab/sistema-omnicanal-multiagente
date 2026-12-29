import { BrandingClient } from "@/components/settings/branding-client";
import { agendaEnabled } from "@/server/agenda/flag";
import { requirePage } from "@/server/roles/guard";

export const dynamic = "force-dynamic";

export default async function BrandingSettingsPage() {
  await requirePage("settings-company");
  return (
    <div className="space-y-6">
      {/* Con la agenda encendida la zona horaria vive en su pestaña. */}
      <BrandingClient showTimezone={!agendaEnabled()} />
    </div>
  );
}
