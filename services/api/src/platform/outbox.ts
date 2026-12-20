import { tx } from "./db";
import { eventBus, type EventRecord } from "./events";

type Row = { id: string; event_id: string; aggregate_type: string; aggregate_id: string; event_type: string; payload: Record<string, unknown>; created_at: Date };

/**
 * The relay half of the transactional outbox. Business transactions write
 * to konnex.event_outbox; this copies unrelayed rows to the event table and
 * stamps relayed_at. Rows are locked with SKIP LOCKED so two relays never
 * fight, and the event table's conditional write drops any duplicate if a
 * relay dies between the put and the commit (at-least-once, de-duplicated).
 *
 * Called straight after a transaction that wrote events (low latency) and
 * every few minutes by a schedule (anything a failed call left behind).
 */
export async function relayOutbox(limit = 50): Promise<number> {
  return tx(async (c) => {
    const rows = (
      await c.query<Row>(
        `SELECT id, event_id, aggregate_type, aggregate_id, event_type, payload, created_at
           FROM event_outbox WHERE relayed_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [limit],
      )
    ).rows;
    if (!rows.length) return 0;
    const bus = eventBus();
    for (const r of rows) {
      const e: EventRecord = {
        id: r.event_id,
        direction: "out",
        type: r.event_type,
        aggregate: `${r.aggregate_type}#${r.aggregate_id}`,
        payload: r.payload,
        createdAt: r.created_at.toISOString(),
      };
      await bus.put(e);
    }
    await c.query(`UPDATE event_outbox SET relayed_at = now() WHERE id = ANY($1::bigint[])`, [rows.map((r) => r.id)]);
    return rows.length;
  });
}

/** Best effort after a write: the schedule retries whatever this misses. */
export async function relaySoon(): Promise<void> {
  try {
    await relayOutbox();
  } catch (err) {
    console.error(JSON.stringify({ level: "WARN", msg: "outbox relay failed; the schedule will retry", err: String(err) }));
  }
}
