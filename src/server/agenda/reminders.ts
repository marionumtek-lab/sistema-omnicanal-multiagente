import { and, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { getOrganizationServiceStatus } from "@/server/admin/clients";
import { conceptFromFicha } from "@/server/payments/auto-send-plan";
import { getDb, schema } from "@/lib/db";
import type { CalendarReminder } from "@/lib/db/schema";
import { dayLabelInTz, timeInTz } from "@/lib/time/slots";
import { SendError, sendText } from "@/server/inbox/send";
import { windowStateFor } from "@/server/channels/capabilities";
import { isChannel } from "@/lib/channels";
import { sendTemplate, TemplateError } from "@/server/whatsapp/templates";
import {
  POST_SERVICE_DELAY_MINUTES,
  POST_SERVICE_SENT_MARK,
  POST_SERVICE_STALE_HOURS,
  postServiceDue,
  renderPostServiceMessage,
} from "@/lib/post-service";

/**
 * Recordatorios automáticos de cita (los que el dueño configure: uno o varios, a la hora que elija) — mismo
 * patrón in-process que `server/ai/followups.ts` (Constitución II: sin cola
 * externa). La ventana la decide cada canal (`windowStateFor`): si admite texto
 * libre se manda el texto; en WhatsApp con la ventana cerrada (o si el hueco
 * solo tiene plantilla) va la plantilla; si no hay forma, se salta.
 *
 * Cada envío se RECLAMA en la base antes de salir: tras una caída a medias no se
 * repite (a lo mucho uno se queda sin mandar), y un fallo en una fila no
 * detiene las demás ni a los otros negocios.
 */

/**
 * Un recordatorio cuyo momento ya pasó por más de esto se descarta sin
 * mandarlo: una cita agendada con 2 horas de aviso no debe recibir de golpe el
 * "3 días antes". Cubre un reinicio del servidor sin mandar avisos rancios.
 */
const STALE_AFTER_MS = 30 * 60 * 1000;

const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

let sweeping = false;

export function startReminderSweeper(): void {
  setInterval(() => {
    if (sweeping) return; // el barrido anterior sigue corriendo — no se solapan
    sweeping = true;
    void runReminderSweep()
      .catch((err) => console.error("[recordatorios] barrido falló:", err))
      .finally(() => {
        sweeping = false;
      });
  }, SWEEP_INTERVAL_MS);
}

export async function runReminderSweep(): Promise<void> {
  await runPostServiceSweep().catch((err) => console.error("[post-servicio] barrido falló:", err));
  const db = getDb();
  const orgs = await db
    .select({
      organizationId: schema.calendarSettings.organizationId,
      timezone: schema.calendarSettings.timezone,
      reminders: schema.calendarSettings.reminders,
    })
    .from(schema.calendarSettings)
    .where(eq(schema.calendarSettings.remindersEnabled, true));

  for (const org of orgs) {
    try {
      // Sin plan (o servicio suspendido): no se mandan recordatorios. Las citas
      // siguen en BD; al pagar, el barrido retoma los que aún estén por venir.
      const service = await getOrganizationServiceStatus(org.organizationId);
      if (!service || service.status === "suspended" || service.planLocked) continue;
      for (const reminder of org.reminders) {
        if (!(reminder.minutesBefore > 0)) continue;
        await sweepReminder(org.organizationId, org.timezone, reminder);
      }
    } catch (err) {
      console.error(`[recordatorios] falló el negocio ${org.organizationId}:`, err);
    }
  }
}

/**
 * ¿El canal de esa conversación admite un aviso AUTOMÁTICO de texto libre ahora? La etiqueta de agente humano de
 * Instagram y Messenger es solo para mensajes escritos por una persona: usarla aquí puede restringir la cuenta.
 */
function acceptsText(row: { channel: string; lastInboundAt: Date | null; adWindowUntil: Date | null }): boolean {
  const channel = isChannel(row.channel) ? row.channel : "whatsapp";
  return windowStateFor(channel, { lastInboundAt: row.lastInboundAt, adWindowUntil: row.adWindowUntil }) === "open";
}

/** Anota la marca en la cita solo si no estaba: true = este barrido es quien debe mandarlo. */
async function claimBookingMark(bookingId: string, mark: string): Promise<boolean> {
  const value = JSON.stringify([mark]);
  const claimed = await getDb()
    .update(schema.booking)
    .set({ remindersSent: sql`${schema.booking.remindersSent} || ${value}::jsonb` })
    .where(and(eq(schema.booking.id, bookingId), sql`not (${schema.booking.remindersSent} @> ${value}::jsonb)`))
    .returning({ id: schema.booking.id });
  return claimed.length > 0;
}

/**
 * «¿Cómo te fue?»: una vez por cita, unas horas después de que termina. Mensaje fijo del negocio (sin modelo, sin
 * tokens), solo con la ventana abierta (no hay plantilla para esto) y sin molestar a quien pidió que no le escriban.
 */
async function runPostServiceSweep(): Promise<void> {
  const db = getDb();
  const orgs = await db
    .select({
      organizationId: schema.calendarSettings.organizationId,
      message: schema.calendarSettings.postServiceMessage,
    })
    .from(schema.calendarSettings)
    .where(eq(schema.calendarSettings.postServiceEnabled, true));

  for (const org of orgs) {
    try {
      await sweepPostService(org.organizationId, org.message);
    } catch (err) {
      console.error(`[post-servicio] falló el negocio ${org.organizationId}:`, err);
    }
  }
}

async function sweepPostService(organizationId: string, message: string | null): Promise<void> {
  const db = getDb();
  const service = await getOrganizationServiceStatus(organizationId);
  if (!service || service.status === "suspended" || service.planLocked) return;

  const now = new Date();
  const rows = await db
    .select({
      bookingId: schema.booking.id,
      conversationId: schema.booking.conversationId,
      scheduledAt: schema.booking.scheduledAt,
      durationMinutes: schema.booking.durationMinutes,
      serviceName: schema.booking.serviceName,
      remindersSent: schema.booking.remindersSent,
      channel: schema.conversation.channel,
      lastInboundAt: schema.conversation.lastInboundAt,
      adWindowUntil: schema.conversation.adWindowUntil,
      followupsPausedAt: schema.conversation.followupsPausedAt,
      contactName: schema.contact.name,
    })
    .from(schema.booking)
    .innerJoin(schema.conversation, eq(schema.conversation.id, schema.booking.conversationId))
    .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
    .where(
      and(
        eq(schema.booking.organizationId, organizationId),
        eq(schema.booking.kind, "session"),
        sql`${schema.booking.status} in ('agendada', 'realizada')`,
        eq(schema.booking.isTest, false),
        sql`${schema.contact.blockedAt} is null`,
        // Ya terminó (con el margen) y no hace más de un día: lo demás no se manda.
        sql`${schema.booking.scheduledAt} + (${schema.booking.durationMinutes} || ' minutes')::interval + (${POST_SERVICE_DELAY_MINUTES} || ' minutes')::interval <= now()`,
        sql`${schema.booking.scheduledAt} + (${schema.booking.durationMinutes} || ' minutes')::interval + (${POST_SERVICE_DELAY_MINUTES + POST_SERVICE_STALE_HOURS * 60} || ' minutes')::interval > now()`
      )
    );

  await runPostSaleSweep(organizationId, message, now);

  for (const row of rows) {
    if (!row.conversationId) continue;
    if (row.remindersSent.includes(POST_SERVICE_SENT_MARK)) continue;
    try {
      // Enviado, descartado por ventana cerrada o por baja: ya no se vuelve a intentar.
      if (!(await claimBookingMark(row.bookingId, POST_SERVICE_SENT_MARK))) continue;
      const endsAt = new Date(row.scheduledAt.getTime() + row.durationMinutes * 60_000);
      if (!postServiceDue(endsAt, now) || row.followupsPausedAt || !acceptsText(row)) continue;
      const firstName = row.contactName?.trim().split(/\s+/)[0];
      const usable = firstName && !/^(contacto|cliente|usuario|sin nombre)/i.test(firstName) ? firstName : null;
      await sendText({
        conversationId: row.conversationId,
        organizationId,
        text: renderPostServiceMessage(message, { nombre: usable, servicio: row.serviceName }),
        aiGenerated: false,
      });
    } catch (err) {
      console.error(`[post-servicio] no se pudo enviar a ${row.conversationId}:`, err);
    }
  }
}

/**
 * «¿Cómo te fue?» tras una VENTA, para los negocios sin citas (tiendas, comercios…): cuando el trato
 * pasó a una etapa ganada hace unas horas. Una vez por conversación, con la misma plantilla y las mismas reglas
 * (ventana abierta, sin bloqueados ni bajas). Quien además tiene una cita reciente ya lo recibe por la cita.
 */
async function runPostSaleSweep(organizationId: string, message: string | null, now: Date): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({
      conversationId: schema.conversation.id,
      channel: schema.conversation.channel,
      lastInboundAt: schema.conversation.lastInboundAt,
      adWindowUntil: schema.conversation.adWindowUntil,
      followupsPausedAt: schema.conversation.followupsPausedAt,
      contactName: schema.contact.name,
      ficha: schema.contact.ficha,
      occurredAt: schema.leadStageEvent.occurredAt,
    })
    .from(schema.leadStageEvent)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.leadStageEvent.contactId))
    .innerJoin(
      schema.conversation,
      and(
        eq(schema.conversation.contactId, schema.contact.id),
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.isTest, false)
      )
    )
    .where(
      and(
        eq(schema.leadStageEvent.organizationId, organizationId),
        eq(schema.leadStageEvent.toStageKind, "won"),
        eq(schema.leadStageEvent.approximate, false),
        sql`${schema.conversation.postSaleSentAt} is null`,
        sql`${schema.contact.blockedAt} is null`,
        sql`${schema.conversation.channel} <> 'email'`,
        // Entre 2 h y 26 h después de la venta: ni antes (puede no haber llegado) ni días después.
        sql`${schema.leadStageEvent.occurredAt} <= now() - (${POST_SERVICE_DELAY_MINUTES} || ' minutes')::interval`,
        sql`${schema.leadStageEvent.occurredAt} > now() - (${POST_SERVICE_DELAY_MINUTES + POST_SERVICE_STALE_HOURS * 60} || ' minutes')::interval`,
        // Con una cita reciente o próxima, el mensaje ya sale por la cita.
        sql`not exists (
          select 1 from booking b
          where b.contact_id = ${schema.contact.id}
            and b.kind = 'session'
            and b.status in ('agendada', 'realizada')
            and b.scheduled_at > now() - interval '3 days'
        )`
      )
    )
    .limit(100);

  const done = new Set<string>();
  for (const row of rows) {
    if (done.has(row.conversationId)) continue;
    done.add(row.conversationId);
    try {
      // Enviado o descartado (ventana cerrada, baja): no se vuelve a intentar.
      const claimed = await db
        .update(schema.conversation)
        .set({ postSaleSentAt: now })
        .where(and(eq(schema.conversation.id, row.conversationId), isNull(schema.conversation.postSaleSentAt)))
        .returning({ id: schema.conversation.id });
      if (claimed.length === 0 || row.followupsPausedAt || !acceptsText(row)) continue;
      const firstName = row.contactName?.trim().split(/\s+/)[0];
      const usable = firstName && !/^(contacto|cliente|usuario|sin nombre)/i.test(firstName) ? firstName : null;
      const concept = conceptFromFicha((row.ficha as Record<string, unknown> | null) ?? null);
      await sendText({
        conversationId: row.conversationId,
        organizationId,
        text: renderPostServiceMessage(message, { nombre: usable, servicio: concept ?? "tu compra" }),
        aiGenerated: false,
      });
    } catch (err) {
      console.error(`[post-venta] no se pudo enviar a ${row.conversationId}:`, err);
    }
  }
}

async function sweepReminder(
  organizationId: string,
  timezone: string,
  reminder: CalendarReminder
): Promise<void> {
  const db = getDb();
  const now = new Date();
  const leadMs = reminder.minutesBefore * 60 * 1000;
  const cutoff = new Date(now.getTime() + leadMs);

  const rows = await db
    .select({
      bookingId: schema.booking.id,
      organizationId: schema.booking.organizationId,
      conversationId: schema.booking.conversationId,
      scheduledAt: schema.booking.scheduledAt,
      serviceName: schema.booking.serviceName,
      remindersSent: schema.booking.remindersSent,
      channel: schema.conversation.channel,
      lastInboundAt: schema.conversation.lastInboundAt,
      adWindowUntil: schema.conversation.adWindowUntil,
    })
    .from(schema.booking)
    .innerJoin(
      schema.conversation,
      eq(schema.conversation.id, schema.booking.conversationId)
    )
    .where(
      and(
        eq(schema.booking.organizationId, organizationId),
        eq(schema.booking.kind, "session"),
        eq(schema.booking.status, "agendada"),
        eq(schema.booking.isTest, false),
        // Contacto bloqueado en el CRM: no se le recuerda nada.
        sql`not exists (select 1 from contact c where c.id = ${schema.conversation.contactId} and c.blocked_at is not null)`,
        gt(schema.booking.scheduledAt, now),
        lte(schema.booking.scheduledAt, cutoff)
      )
    );

  for (const row of rows) {
    if (!row.conversationId) continue; // sin conversación no hay a quién mandarle
    if (row.remindersSent.includes(reminder.id)) continue;
    try {
      if (!(await claimBookingMark(row.bookingId, reminder.id))) continue;
      const dueAt = row.scheduledAt.getTime() - leadMs;
      if (now.getTime() - dueAt > STALE_AFTER_MS) continue;
      await attemptReminder({ ...row, timezone, message: reminder.message, templateId: reminder.templateId });
    } catch (err) {
      const detail = err instanceof SendError || err instanceof TemplateError ? err.message : err;
      console.error(`[recordatorios] no se pudo enviar (${reminder.id}) a ${row.conversationId}:`, detail);
    }
  }
}

async function attemptReminder(row: {
  conversationId: string | null;
  organizationId: string;
  scheduledAt: Date;
  serviceName: string | null;
  timezone: string;
  message: string | null;
  templateId: string | null;
  channel: string;
  lastInboundAt: Date | null;
  adWindowUntil: Date | null;
}): Promise<void> {
  const conversationId = row.conversationId!;
  const { organizationId } = row;
  const canText = acceptsText(row);
  const cuando = `${dayLabelInTz(row.scheduledAt.toISOString(), row.timezone)} a las ${timeInTz(row.scheduledAt.toISOString(), row.timezone)}`;
  const servicio = row.serviceName ?? "tu cita";
  const custom = row.message?.trim();
  // Las plantillas solo existen en WhatsApp.
  const templateId = row.channel === "whatsapp" ? row.templateId : null;

  if (canText && custom) {
    const text = custom.replaceAll("{{fecha}}", cuando).replaceAll("{{servicio}}", servicio);
    await sendText({ conversationId, organizationId, text, aiGenerated: false });
  } else if (templateId) {
    // Por posición: {{1}} = fecha y hora, {{2}} = servicio (`sendTemplate` toma solo las que tenga la plantilla).
    await sendTemplate({ organizationId, conversationId, templateId, variables: [cuando, servicio] });
  } else if (canText && row.templateId) {
    // Solo hay plantilla y este canal no las usa: recordatorio genérico.
    const text = `Te recordamos tu cita ${cuando}${row.serviceName ? ` (${row.serviceName})` : ""}.`;
    await sendText({ conversationId, organizationId, text, aiGenerated: false });
  }
}
