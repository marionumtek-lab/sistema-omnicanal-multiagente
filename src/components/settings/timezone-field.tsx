"use client";

import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { ALL_TIMEZONES, TIMEZONE_GROUPS } from "@/lib/time/zones";

/** Zona horaria del negocio para instancias sin agenda (con agenda vive en Negocio → Agenda). Guarda al elegir. */
export function TimezoneField() {
  const [timezone, setTimezone] = useState<string | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/settings/timezone")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { timezone: string } | null) => d && setTimezone(d.timezone))
      .catch(() => null);
  }, []);

  if (timezone === null) return null;

  async function save(next: string) {
    const previous = timezone;
    setTimezone(next);
    setMessage(null);
    const res = await fetch("/api/settings/timezone", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ timezone: next }),
    }).catch(() => null);
    if (res?.ok) setMessage({ error: false, text: "Zona horaria guardada" });
    else {
      setTimezone(previous);
      setMessage({ error: true, text: "No se pudo guardar la zona horaria" });
    }
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor="brand-timezone">Zona horaria del negocio</Label>
      <select
        id="brand-timezone"
        value={timezone}
        onChange={(e) => void save(e.target.value)}
        className="h-9 max-w-xs rounded-md border border-input bg-card px-2 text-sm"
      >
        {!ALL_TIMEZONES.includes(timezone) && <option value={timezone}>{timezone}</option>}
        {TIMEZONE_GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.zones.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {message && <p className={`text-xs ${message.error ? "text-destructive" : "text-text-3"}`}>{message.text}</p>}
    </div>
  );
}
