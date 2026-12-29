/**
 * ¿El negocio es mexicano? De eso depende completar un teléfono de 10 dígitos con el 52: en otro país ese prefijo
 * produce un número equivocado.
 */
const MEXICAN_TIMEZONES = new Set(
  [
    "Mexico_City", "Tijuana", "Cancun", "Merida", "Monterrey", "Matamoros", "Chihuahua", "Ciudad_Juarez", "Ojinaga",
    "Mazatlan", "Bahia_Banderas", "Hermosillo",
  ].map((z) => `America/${z}`)
);

/**
 * Moneda MXN = mexicano. Con dólares (frontera, turismo) lo decide la zona horaria que el negocio tenga GUARDADA; con
 * cualquier otra moneda no: la zona por omisión es la de México y no significa que el negocio lo sea.
 */
export function isMexicanBusiness(currency: string, savedTimezone: string | null | undefined): boolean {
  return currency === "MXN" || (currency === "USD" && MEXICAN_TIMEZONES.has(savedTimezone ?? ""));
}
