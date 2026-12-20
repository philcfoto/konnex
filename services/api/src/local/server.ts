import { createServer, type IncomingMessage } from "node:http";
import { dataCommands } from "../domain/commands";
import { applyInbound } from "../domain/inbound";
import { handleOutbound } from "../domain/notify";
import { verifyDevToken } from "../platform/dev-auth";
import { LocalEventBus, setEventBus } from "../platform/events";
import { json, router, type ApiRequest, type Route } from "../platform/http";
import { relayOutbox } from "../platform/outbox";
import { dataRoutes } from "../routes/data";
import { edgeRoutes } from "../routes/edge";

/**
 * The whole API in one process, for local development and CI: the same
 * routes API Gateway sends to the data and edge functions, the data
 * commands as plain calls, and an in-process event bus standing in for the
 * DynamoDB event table and its streams. Needs only DATABASE_URL.
 */
const bus = new LocalEventBus();
setEventBus(bus);
bus.subscribe("notify", "out", async (e) => void (await handleOutbound(e)));
bus.subscribe("data-worker", "in", async (e) => void (await applyInbound(e)));

const localRoutes: Route[] = [
  // The architect view reads this to show the event table locally.
  { method: "GET", path: "/_local/events", handler: async () => json({ events: bus.log.slice(0, 40) }) },
];
const route = router([...dataRoutes, ...edgeRoutes(dataCommands), ...localRoutes]);

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return chunks.length ? Buffer.concat(chunks).toString("utf8") : null;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(",") : v;
  const bearer = headers.authorization?.replace(/^Bearer\s+/i, "");
  const apiReq: ApiRequest = {
    method: (req.method ?? "GET").toUpperCase(),
    path: url.pathname,
    params: {},
    query: url.searchParams,
    headers,
    body: await readBody(req),
    claims: verifyDevToken(bearer) as ApiRequest["claims"],
  };
  const out = await route(apiReq);
  const hasBody = out.body !== undefined && out.status !== 204;
  res.writeHead(out.status, { ...(hasBody ? { "content-type": "application/json" } : {}), ...out.headers });
  res.end(hasBody ? JSON.stringify(out.body) : undefined);
  console.log(`${apiReq.method} ${apiReq.path} ${out.status}`);
});

const port = Number(process.env.PORT ?? 4000);
server.listen(port, () => console.log(`Konnex API (local) on http://localhost:${port}`));

// Stand-in for the scheduled relay: anything a failed inline relay left behind.
setInterval(() => relayOutbox().catch((e) => console.error("relay failed", e)), 30_000).unref();
