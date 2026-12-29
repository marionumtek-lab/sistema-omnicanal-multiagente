import { describe, expect, it, vi } from "vitest";

const applyStatusUpdate = vi.fn(async () => {
  throw new Error("falla un estado");
});
const getContact = vi.fn(async () => {
  throw new Error("falla un mensaje");
});
vi.mock("@/server/inbox/status", () => ({ applyStatusUpdate }));
vi.mock("@/lib/db", async (orig) => ({ ...(await orig<object>()), getDb: () => ({}) }));
vi.mock("@/server/whatsapp/credentials", async (orig) => ({
  ...(await orig<object>()),
  getCredentialsByPhoneNumberId: async () => ({ organizationId: "org_1" }),
}));
vi.mock("@/server/inbox/identity", async (orig) => ({
  ...(await orig<object>()),
  getOrCreateContactByIdentity: getContact,
}));

describe("lote del webhook de WhatsApp", () => {
  it("un estado o un mensaje que falla no tira el resto del lote", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { processMessagesValue } = await import("@/server/inbox/ingest");
    const msg = (id: string) => ({ id, from: "5215500000000", timestamp: "1700000000", type: "text", text: { body: "hola" } });
    const st = (id: string) => ({ id, status: "delivered", timestamp: "1700000000" });
    await expect(
      processMessagesValue({ metadata: { phone_number_id: "1" }, statuses: [st("a"), st("b")], messages: [msg("m1"), msg("m2")] })
    ).resolves.toBeUndefined();
    expect(applyStatusUpdate).toHaveBeenCalledTimes(2);
    expect(getContact).toHaveBeenCalledTimes(2);
  });
});
