import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSim, warmUp } from "./harness";

vi.mock("@/lib/db", async () => (await import("./harness")).dbModule());
const sendText = vi.fn(async (_i: { conversationId: string; text: string }) => ({ messageId: "m" }));
const sendTemplate = vi.fn(async (_i: { conversationId: string; variables?: string[] }) => ({ messageId: "m" }));
vi.mock("@/server/inbox/send", async (orig) => ({ ...(await orig<object>()), sendText }));
vi.mock("@/server/whatsapp/templates", async (orig) => ({ ...(await orig<object>()), sendTemplate }));
vi.mock("@/server/notify/owner-telegram", () => ({ notifyOwnerViaTelegram: vi.fn(async () => undefined) }));

beforeAll(warmUp, 180_000);
beforeEach(() => {
  sendText.mockClear();
  sendTemplate.mockClear();
});

const HORA = 3_600_000;

async function cita(opts: { channel: string; inboundHace?: number; message?: string | null; templateId?: string | null }) {
  const sim = await createSim();
  const schema = await import("@/lib/db/schema");
  const { newId } = await import("@/lib/db/ids");
  const { eq } = await import("drizzle-orm");
  await sim.db
    .update(schema.conversation)
    .set({ channel: opts.channel, lastInboundAt: new Date(Date.now() - (opts.inboundHace ?? 48) * HORA) } as never)
    .where(eq(schema.conversation.id, sim.conversationId));
  const reminders = [{ id: "r1", minutesBefore: 60, message: opts.message ?? null, templateId: opts.templateId ?? null }];
  await sim.db
    .insert(schema.calendarSettings)
    .values({ id: newId("calendarSettings"), organizationId: sim.organizationId, weeklyHours: {}, remindersEnabled: true, reminders } as never)
    .onConflictDoUpdate({ target: schema.calendarSettings.organizationId, set: { remindersEnabled: true, reminders } });
  const [conv] = await sim.db.select().from(schema.conversation).where(eq(schema.conversation.id, sim.conversationId));
  const id = newId("booking");
  await sim.db.insert(schema.booking).values({
    id,
    organizationId: sim.organizationId,
    conversationId: sim.conversationId,
    contactId: conv!.contactId,
    kind: "session",
    status: "agendada",
    scheduledAt: new Date(Date.now() + 55 * 60_000),
    durationMinutes: 30,
    serviceName: "Servicio A",
  } as never);
  const marcas = async () =>
    (await sim.db.select().from(schema.booking).where(eq(schema.booking.id, id)))[0]!.remindersSent;
  const barrer = async () => (await import("@/server/agenda/reminders")).runReminderSweep();
  const mios = () => sendText.mock.calls.filter((c) => c[0].conversationId === sim.conversationId);
  const plantillas = () => sendTemplate.mock.calls.filter((c) => c[0].conversationId === sim.conversationId);
  return { sim, marcas, barrer, mios, plantillas };
}

describe("recordatorios según el canal", () => {
  it.each(["instagram", "messenger"])("%s con 48 h sin escribir: un aviso automático no usa la etiqueta de persona", async (channel) => {
    const t = await cita({ channel, message: "Tu cita {{fecha}} — {{servicio}}" });
    await t.barrer();
    expect(t.mios()).toHaveLength(0);
  });

  it.each(["telegram", "email", "webchat"])(
    "%s con 48 h sin escribir sí recibe el texto, una sola vez",
    async (channel) => {
      const t = await cita({ channel, message: "Tu cita {{fecha}} — {{servicio}}" });
      await t.barrer();
      await t.barrer();
      expect(t.mios()).toHaveLength(1);
      expect(t.mios()[0]![0].text).toContain("Servicio A");
      expect(await t.marcas()).toEqual(["r1"]);
    }
  );

  it("WhatsApp cerrado con plantilla: llena {{1}} fecha y {{2}} servicio", async () => {
    const t = await cita({ channel: "whatsapp", message: "texto", templateId: "tpl" });
    await t.barrer();
    expect(t.mios()).toHaveLength(0);
    expect(t.plantillas()[0]![0].variables).toEqual([expect.stringContaining(" a las "), "Servicio A"]);
  });

  it("solo plantilla con la ventana abierta: la manda en vez de saltarse", async () => {
    const t = await cita({ channel: "whatsapp", inboundHace: 1, templateId: "tpl" });
    await t.barrer();
    expect(t.plantillas()).toHaveLength(1);
  });

  it("solo plantilla en un canal sin plantillas: texto genérico", async () => {
    const t = await cita({ channel: "telegram", templateId: "tpl" });
    await t.barrer();
    expect(t.plantillas()).toHaveLength(0);
    expect(t.mios()[0]![0].text).toContain("Te recordamos tu cita");
  });

  it("un error inesperado en una cita no detiene las demás ni la repite", async () => {
    const a = await cita({ channel: "telegram", message: "hola" });
    const b = await cita({ channel: "telegram", message: "hola" });
    sendText.mockRejectedValueOnce(new Error("se cayó"));
    await a.barrer();
    expect(a.mios().length + b.mios().length).toBe(2);
    await a.barrer();
    expect(a.mios().length + b.mios().length).toBe(2);
  });
});

describe("guardar recordatorios", () => {
  it("rechaza una plantilla con más de 2 variables", async () => {
    const sim = await createSim();
    const schema = await import("@/lib/db/schema");
    const { newId } = await import("@/lib/db/ids");
    const { upsertSettings } = await import("@/server/agenda/settings");
    const id = newId("template");
    await sim.db.insert(schema.template).values({
      id,
      organizationId: sim.organizationId,
      name: "tres",
      language: "es_MX",
      category: "UTILITY",
      body: "{{1}} {{2}} {{3}}",
      status: "approved",
    } as never);
    await expect(
      upsertSettings(sim.organizationId, { reminders: [{ minutesBefore: 60, message: null, templateId: id }] })
    ).rejects.toThrow(/solo llena 2/);
  });
});

describe("menú de servicios", () => {
  it("con la misma fecha de alta, el orden es estable (por nombre)", async () => {
    const sim = await createSim();
    const schema = await import("@/lib/db/schema");
    const { newId } = await import("@/lib/db/ids");
    const { listServices } = await import("@/server/agenda/resources");
    const createdAt = new Date();
    await sim.db.insert(schema.agendaService).values(
      ["Servicio B", "Servicio A"].map((name) => ({
        id: newId("agendaService"),
        organizationId: sim.organizationId,
        name,
        durationMinutes: 30,
        createdAt,
      })) as never
    );
    expect((await listServices(sim.organizationId)).map((s) => s.name)).toEqual(["Servicio A", "Servicio B"]);
  });
});

describe("corridas de automatización tras un reinicio", () => {
  it("las que quedaron «running» pasan a fallidas; las que esperan no se tocan", async () => {
    const sim = await createSim();
    const schema = await import("@/lib/db/schema");
    const { newId } = await import("@/lib/db/ids");
    const { eq } = await import("drizzle-orm");
    const { failOrphanAutomationRuns } = await import("@/server/automations/engine");
    await sim.db.insert(schema.automationRun).values(
      (["running", "waiting"] as const).map((status) => ({
        id: newId("automationRun"),
        organizationId: sim.organizationId,
        kind: "flow",
        name: status,
        status,
        steps: [],
        log: [],
      })) as never
    );
    expect(await failOrphanAutomationRuns()).toBe(1);
    const rows = await sim.db
      .select()
      .from(schema.automationRun)
      .where(eq(schema.automationRun.organizationId, sim.organizationId));
    expect(Object.fromEntries(rows.map((r) => [r.name, r.status]))).toEqual({ running: "failed", waiting: "waiting" });
    expect(sendText).not.toHaveBeenCalled();
  });
});
