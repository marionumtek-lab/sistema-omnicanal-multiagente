/**
 * «¿Aceptan seguro?» — una pregunta lateral común en cualquier giro (salud, autos, viajes, casas). Si el negocio no
 * escribió nada sobre seguros en su Conocimiento ni en su Catálogo, el modelo no puede contestarla y a veces la ignora
 * para seguir con otro tema: entonces la contesta el CÓDIGO con honestidad, sin afirmar que sí ni que no.
 * Sin vocabulario de ningún giro: solo palabras de seguros.
 */

const NORM = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

const INSURANCE_WORD = /\b(seguros?|aseguradoras?|asegurad[oa]s?|insurance|medicare|medicaid|gnp|axa|metlife|bupa)\b/;

/**
 * La PREGUNTA exige el sustantivo: «seguro» suelto casi siempre es «¿seguro que hay mesa?», «¿estás seguro?» o «un
 * lugar seguro». Cuenta como seguro de cobertura si va con artículo o posesivo, con un verbo de aceptar/tener (y no
 * sigue «que»), o con su apellido («seguro médico», «seguro de auto»).
 */
const INSURANCE_NOUN = new RegExp(
  [
    "\\b(?:aseguradoras?|insurance|medicare|medicaid|gnp|axa|metlife|bupa)\\b",
    "\\b(?:soy|estoy|es) asegurad[oa]\\b",
    "\\b(?:el|los|un|unos|al|del|mi|mis|tu|tus|su|sus|nuestro|algun|ningun|con|que|cual|cuales|varios) seguros?\\b",
    "\\b(?:acept\\w*|trabaj\\w*|manej\\w*|tien\\w*|teng\\w*|tenemos|toman|recib\\w*|cubr\\w*|hay|usar|contrat\\w*|vend\\w*|ofrec\\w*|por) seguros?\\b(?!\\s+(?:de )?que\\b)",
    "\\bseguros? (?:medicos?|social|privado|popular|dental|de (?:gastos|auto|autos|carro|coche|moto|vida|salud|viaje|hogar|casa|danos))\\b",
  ].join("|")
);
const QUESTION_CUE = /\b(acept\w*|trabaj\w*|manej\w*|reciben|cubre\w*|cubren|cobertura|hay|tienen|sirve|sirven|puedo|podemos|usar|conv(?:enio|enios)|take|accept|cover)\b|\?/;

/** ¿El cliente pregunta por seguros (aceptan, cubre, trabajan con…)? */
export function asksAboutInsurance(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = NORM(text);
  return INSURANCE_NOUN.test(t) && QUESTION_CUE.test(t);
}

/** ¿El negocio ya escribió algo sobre seguros en el texto que se le pasa (conocimiento, catálogo)? */
export function mentionsInsurance(text: string | null | undefined): boolean {
  return !!text && INSURANCE_WORD.test(NORM(text));
}

/** La respuesta fija: honesta, sin inventar, sin decir a quién se consulta (ver `consultations/guard.ts`). */
export const INSURANCE_UNKNOWN_TEXT =
  "Sobre el seguro: no tengo a la mano si lo aceptan o cómo funciona la cobertura. Lo confirmo y te aviso en un momento. 🙏";
