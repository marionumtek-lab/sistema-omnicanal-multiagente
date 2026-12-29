import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createSim, simDb, warmUp } from "./harness";

/** Las rutas que asumían un negocio mexicano en pesos, contra la base real (PGlite). */

const session = { organizationId: "", userId: "u_1", role: "owner" };

vi.mock("@/lib/db", async () => (await import("./harness")).dbModule());
vi.mock("@/lib/api", () => ({
  apiError: (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status }),
  parseBody: async (req: Request, schema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } }) => {
    const r = schema.safeParse(await req.json());
    return r.success ? { ok: true, data: r.data } : { ok: false, response: Response.json({ error: "invalid" }, { status: 400 }) };
  },
  withAuth: (handler: (...a: unknown[]) => Promise<Response>) => (...a: unknown[]) => handler(session, ...a),
  withManager: (handler: (...a: unknown[]) => Promise<Response>) => (...a: unknown[]) => handler(session, ...a),
  withPage: (_p: string, handler: (...a: unknown[]) => Promise<Response>) => (...a: unknown[]) => handler(session, ...a),
  withCapability: (_c: string, handler: (...a: unknown[]) => Promise<Response>) => (...a: unknown[]) => handler(session, ...a),
}));

beforeAll(warmUp, 180_000);

const json = (method: string, body: unknown) => new Request("http://x", { method, body: JSON.stringify(body) });
const metadata = (currency: string) => JSON.stringify({ branding: { name: "Negocio de ejemplo", accent: "#0d5bff", currency } });

describe("rutas para cualquier negocio", () => {
  it("un artículo nuevo sin moneda toma la del negocio", async () => {
    session.organizationId = (await createSim({ organization: { metadata: metadata("COP") } })).organizationId;
    const { POST } = await import("@/app/api/catalog/route");
    const res = await (POST as (r: Request) => Promise<Response>)(json("POST", { name: "Producto A", priceCents: 5000 }));
    expect(((await res.json()) as { item: { currency: string } }).item.currency).toBe("COP");
  });

  it("al editar un teléfono solo un negocio mexicano agrega el 52", async () => {
    const { PATCH } = await import("@/app/api/contacts/[id]/route");
    const { db } = await simDb();
    const schema = await import("@/lib/db/schema");
    for (const [currency, expected] of [["MXN", "526125550123"], ["EUR", "6125550123"]] as const) {
      const sim = await createSim({ organization: { metadata: metadata(currency) } });
      session.organizationId = sim.organizationId;
      const [contact] = await db
        .select()
        .from(schema.contact)
        .where(eq(schema.contact.organizationId, sim.organizationId))
        .limit(1);
      const res = await (PATCH as (r: Request, c: unknown) => Promise<Response>)(json("PATCH", { phone: "612 555 0123" }), {
        params: Promise.resolve({ id: contact!.id }),
      });
      expect(((await res.json()) as { contact: { phone: string } }).contact.phone).toBe(expected);
    }
  });

  it("la zona horaria se guarda sin usar la agenda y rechaza una desconocida", async () => {
    session.organizationId = (await createSim()).organizationId;
    const { GET, PUT } = await import("@/app/api/settings/timezone/route");
    const put = PUT as (r: Request) => Promise<Response>;
    expect((await put(json("PUT", { timezone: "America/Bogota" }))).status).toBe(200);
    expect(await (await (GET as () => Promise<Response>)()).json()).toEqual({ timezone: "America/Bogota" });
    expect((await put(json("PUT", { timezone: "Marte/Olimpo" }))).status).toBe(422);
  });
});
