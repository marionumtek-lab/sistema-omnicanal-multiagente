import { describe, expect, it } from "vitest";
import { toSpokenText } from "@/lib/ai/speech-text";
import { isMexicanBusiness } from "@/lib/business-locale";
import { pctToBp } from "@/lib/catalog-tax";
import { validateAgentFicha } from "@/lib/ficha-validate";
import { asksAboutInsurance } from "@/lib/insurance-question";
import { hasOperatorSite, resolveOperator } from "@/lib/operator";
import { DEFAULT_LEAD_CURRENCY, leadMoneyCurrency, mergedLeadMoney } from "@/lib/pipeline-defaults";
import { extractAmountsCents } from "@/server/ai/price-guard";
import { chargeCurrencyFor, resolveChargeCents } from "@/server/payments/auto-send-plan";
import { samePhone } from "@/server/staff/identify";

/** Cosas que antes asumían un negocio mexicano en pesos: deben servir en cualquier país y moneda, sin cambiar México. */

const item = { id: "i1", name: "Producto A", available: true, stock: null, priceCents: 5000, currency: "EUR" };

describe("moneda del cobro", () => {
  it("un trato sin monto no aporta su moneda: manda la del artículo", () => {
    expect(DEFAULT_LEAD_CURRENCY).toBeNull();
    expect(leadMoneyCurrency({ amountCents: null, currency: "MXN" })).toBeNull();
    expect(leadMoneyCurrency({ amountCents: 100, currency: "USD" })).toBe("USD");
    expect(
      resolveChargeCents({ leadAmountCents: null, leadCurrency: "MXN", concept: "Producto A", catalog: [item], defaultCurrency: "COP" })
    ).toMatchObject({ amountCents: 5000, currency: "EUR" });
  });

  it("el monto del modelo toma la moneda de su origen y, si no hay, la del negocio", () => {
    expect(chargeCurrencyFor(5000, { catalog: [item], businessCurrency: "COP" })).toBe("EUR");
    expect(chargeCurrencyFor(15000, { catalog: [item], businessCurrency: "COP" })).toBe("EUR");
    expect(chargeCurrencyFor(700, { catalog: [], businessCurrency: "COP" })).toBe("COP");
    expect(chargeCurrencyFor(700, { catalog: [], others: [{ amountCents: 700, currency: "USD" }], businessCurrency: "COP" })).toBe("USD");
  });

  it("al fusionar contactos el monto viaja con su moneda", () => {
    const sinMonto = { amountCents: null, currency: "MXN" };
    expect(mergedLeadMoney(sinMonto, { amountCents: 900, currency: null })).toEqual({ amountCents: 900, currency: null });
    expect(mergedLeadMoney(sinMonto, sinMonto)).toEqual({ amountCents: null, currency: null });
  });
});

describe("teléfonos", () => {
  it("solo un negocio mexicano completa 10 dígitos con 52", () => {
    expect(isMexicanBusiness("MXN", null)).toBe(true);
    expect(isMexicanBusiness("USD", "America/Tijuana")).toBe(true);
    expect(isMexicanBusiness("USD", null)).toBe(false);
    expect(isMexicanBusiness("COP", "America/Mexico_City")).toBe(false);
  });

  it("la ficha del agente conserva números de otros países", () => {
    expect(validateAgentFicha({ telefono: "+34 612 345 678" }, { mexican: false }).ficha.telefono).toBe("34612345678");
    expect(validateAgentFicha({ telefono: "1234567" }, { mexican: false }).rejected).toEqual(["telefono"]);
    expect(validateAgentFicha({ telefono: "612 345 678" }).rejected).toEqual(["telefono"]);
  });

  it("reconoce al equipo con números de 8 o 9 dígitos", () => {
    expect(samePhone("612 345 678", "34612345678")).toBe(true);
    expect(samePhone("5555 1234", "50255551234")).toBe(true);
    expect(samePhone("5555 1234", "34655551234999")).toBe(false);
    expect(samePhone("1234567", "501234567")).toBe(false);
  });
});

describe("pregunta de seguro", () => {
  for (const t of ["¿Seguro que hay mesa?", "¿seguro?", "¿estás seguro?", "¿Es un lugar seguro?", "¿Están seguros que abren?", "¿de seguro hay lugar?"])
    it(`no: «${t}»`, () => expect(asksAboutInsurance(t)).toBe(false));
  for (const t of ["¿aceptan seguro?", "¿Y el seguro?", "¿se paga con seguro?", "¿Seguro de gastos médicos, sí o no?", "¿qué seguros manejan?"])
    it(`sí: «${t}»`, () => expect(asksAboutInsurance(t)).toBe(true));
});

describe("dinero en otras monedas", () => {
  it("el guardia de precios ve euros, soles y códigos ISO", () => {
    for (const t of ["€1.500", "1.500 €", "1500 euros", "S/ 1500", "EUR 1,500.00", "1500 COP", "PEN 1,500.00"])
      expect(extractAmountsCents(t), t).toContain(150000);
    expect(extractAmountsCents("$1,500 pesos")).toContain(150000);
    expect(extractAmountsCents("Son 2 personas, s/n")).toEqual([]);
  });

  it("la voz lee «$» con la moneda del negocio", () => {
    expect(toSpokenText("Cuesta $1,500")).toBe("Cuesta 1500 pesos");
    expect(toSpokenText("Cuesta $20", "USD")).toBe("Cuesta 20 dólares");
    expect(toSpokenText("Cuesta €20", "EUR")).toBe("Cuesta 20 euros");
    expect(toSpokenText("Cuesta S/ 20", "PEN")).toBe("Cuesta 20 soles");
    expect(toSpokenText("Cuesta $1.500", "COP")).toBe("Cuesta 1500 pesos");
    expect(toSpokenText("Cuesta $20 MXN", "USD")).toBe("Cuesta 20 pesos");
  });
});

describe("impuesto y enlaces legales", () => {
  it("acepta cualquier tasa", () => {
    expect(pctToBp("21")).toBe(2100);
    expect(pctToBp("10,5 %")).toBe(1050);
    expect(pctToBp("101")).toBeNull();
    expect(pctToBp("abc")).toBeNull();
  });

  it("sin web del operador no hay a dónde enlazar", () => {
    expect(hasOperatorSite(resolveOperator({}).siteUrl)).toBe(false);
    expect(hasOperatorSite(resolveOperator({ OPERATOR_SITE_URL: "https://operador.test" }).siteUrl)).toBe(true);
  });
});
