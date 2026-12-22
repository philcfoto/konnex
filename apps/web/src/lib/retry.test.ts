import { describe, expect, it, vi } from "vitest";
import { whileBusy } from "./retry";

const answers = (...codes: number[]) => vi.fn(async () => new Response("{}", { status: codes.length > 1 ? codes.shift()! : codes[0] }));
const wait = vi.fn(async () => {});

describe("whileBusy", () => {
  it("tries again until the API has room", async () => {
    const read = answers(503, 429, 200);
    expect((await whileBusy(read, wait)).status).toBe(200);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("returns other errors at once", async () => {
    for (const code of [404, 500]) {
      const read = answers(code);
      expect((await whileBusy(read, wait)).status).toBe(code);
      expect(read).toHaveBeenCalledTimes(1);
    }
  });

  it("gives up in the end", async () => {
    const read = answers(503);
    expect((await whileBusy(read, wait)).status).toBe(503);
    expect(read).toHaveBeenCalledTimes(7);
  });
});
