import { marshall } from "@aws-sdk/util-dynamodb";
import { describe, expect, it, vi } from "vitest";
import { renderOrderConfirmation, type OrderPaidEvent } from "../src/integrations/email";
import { lambdaDataPort } from "../src/platform/data-port";
import { ApiError } from "../src/platform/errors";
import { LocalEventBus, type EventRecord } from "../src/platform/events";
import { eachStreamRecord, recordFromStream } from "../src/platform/stream";

const rec: EventRecord = {
  id: "e1", direction: "out", type: "order.paid", aggregate: "order#KX-100001", payload: { order_number: "KX-100001" }, createdAt: "2026-12-20T00:00:00.000Z",
};

describe("LocalEventBus", () => {
  it("drops duplicate ids and delivers to consumers of the right direction", async () => {
    const bus = new LocalEventBus();
    const out = vi.fn(async () => {}), inn = vi.fn(async () => {});
    bus.subscribe("notify", "out", out);
    bus.subscribe("worker", "in", inn);
    expect(await bus.put(rec)).toBe(true);
    expect(await bus.put(rec)).toBe(false);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(out).toHaveBeenCalledTimes(1);
    expect(inn).not.toHaveBeenCalled();
  });
});

describe("DynamoDB stream records", () => {
  const image = marshall({ ...rec, pk: rec.id, expiresAt: 1 }) as never;
  it("rebuild the event", () => {
    expect(recordFromStream(image)).toEqual(rec);
  });
  it("report the first failure so Lambda retries from there", async () => {
    const event = {
      Records: [
        { eventName: "INSERT", dynamodb: { NewImage: image, SequenceNumber: "1" } },
        { eventName: "INSERT", dynamodb: { NewImage: image, SequenceNumber: "2" } },
        { eventName: "REMOVE", dynamodb: { SequenceNumber: "3" } },
      ],
    };
    let n = 0;
    const res = await eachStreamRecord(event as never, async () => {
      if (++n === 2) throw new Error("SES down");
    });
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "2" }]);
  });
});

describe("lambdaDataPort", () => {
  const client = (payload: unknown, FunctionError?: string) =>
    ({ send: vi.fn(async () => ({ Payload: new TextEncoder().encode(JSON.stringify(payload)), FunctionError })) }) as never;

  it("invokes the worker with the command and returns its result", async () => {
    const c = client({ ok: true, result: { status: "paid" } });
    const port = lambdaDataPort("worker-fn", c);
    expect(await port.orderForPayment({ orderNumber: "KX-100001", orderToken: "t" })).toEqual({ status: "paid" });
    const sent = (c as unknown as { send: ReturnType<typeof vi.fn> }).send.mock.calls[0][0].input;
    expect(sent.FunctionName).toBe("worker-fn");
    expect(JSON.parse(new TextDecoder().decode(sent.Payload))).toEqual({
      kind: "command", command: "orderForPayment", args: [{ orderNumber: "KX-100001", orderToken: "t" }],
    });
  });
  it("rethrows the worker's ApiError with its status", async () => {
    const port = lambdaDataPort("w", client({ ok: false, error: { status: 409, message: "Sold out", extra: { field: "code" } } }));
    await expect(port.markPaid({ orderNumber: "KX-1", providerRef: "p", amount: 1 })).rejects.toMatchObject({ status: 409, extra: { field: "code" } });
    await expect(port.markPaid({ orderNumber: "KX-1", providerRef: "p", amount: 1 })).rejects.toBeInstanceOf(ApiError);
  });
  it("fails loudly when the worker crashes", async () => {
    const port = lambdaDataPort("w", client({ errorMessage: "timeout" }, "Unhandled"));
    await expect(port.smsSignupInfo("r")).rejects.toThrow(/Unhandled/);
  });
});

describe("order confirmation email", () => {
  const e: OrderPaidEvent = {
    order_number: "KX-100002", customer_ref: "c", email: "a@example.com", first_name: "Ann <script>", total_pence: 5445,
    subtotal_pence: 5500, discount_pence: 550, delivery_pence: 495, vat_pence: 908, code: "KONNEX10-ABCD",
    ship_to: { name: "Ann", line1: "1 Lake Rd", line2: null, town: "Keswick", postcode: "CA12 5AB", service: "standard" },
    lines: [{ sku: "KX0001-01", name: "Jacket", colour: "Lagoon", size: "M", qty: 1, total_pence: 5500 }],
  };
  it("shows the lines, discount and totals, and escapes HTML", () => {
    const m = renderOrderConfirmation(e);
    expect(m.subject).toContain("KX-100002");
    expect(m.text).toContain("Welcome 10% (KONNEX10-ABCD): −£5.50");
    expect(m.text).toContain("Total: £54.45");
    expect(m.html).toContain("Ann &lt;script&gt;");
    expect(m.html).not.toContain("<script>");
  });
});
