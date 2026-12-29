/**
 * Un trato creado automáticamente (chat nuevo) NO lleva monto: todavía no es
 * cliente ni se acordó ningún precio. El monto lo captura el dueño (o el
 * agente al acordarlo) cuando exista. Un monto inventado al nacer inflaba los
 * totales del pipeline y los reportes, y llegaba a Meta como valor de
 * conversión.
 */
export const DEFAULT_LEAD_AMOUNT_CENTS: number | null = null;
/**
 * Sin monto tampoco hay moneda: la moneda la pone quien ponga el monto (el artículo del catálogo o, si no, la moneda
 * del negocio en Ajustes → Marca). Los tratos viejos que nacieron con «MXN» y sin monto se ignoran al leerlos.
 */
export const DEFAULT_LEAD_CURRENCY: string | null = null;

type LeadMoney = { amountCents: number | null; currency: string | null };

/** La moneda de un trato solo cuenta si tiene monto. */
export function leadMoneyCurrency(lead: LeadMoney | null | undefined): string | null {
  return lead?.amountCents != null ? lead.currency : null;
}

/** Al fusionar dos contactos: el monto viaja con SU moneda (la del principal manda si tiene monto). */
export function mergedLeadMoney(main: LeadMoney, duplicate: LeadMoney): LeadMoney {
  const source = main.amountCents != null ? main : duplicate;
  return { amountCents: source.amountCents, currency: leadMoneyCurrency(source) };
}
