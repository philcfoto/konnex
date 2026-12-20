import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

/**
 * One record on the event table (ADR 0005). "out" records come from the
 * PostgreSQL outbox and fan out to integration functions outside the VPC;
 * "in" records come from webhooks and are applied by the data worker inside
 * the VPC. The id is the idempotency key: writing the same id twice is a
 * no-op, so retries and duplicate webhooks are safe.
 */
export type EventRecord = {
  id: string;
  direction: "out" | "in";
  type: string;
  aggregate: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export interface EventBus {
  /** Returns false when the id was already written (a duplicate). */
  put(e: EventRecord): Promise<boolean>;
}

const TTL_DAYS = 30;

/** AWS: the DynamoDB event table, reached from the VPC through a free gateway endpoint. */
export class DynamoEventBus implements EventBus {
  private readonly doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
  });
  constructor(private readonly table: string) {}

  async put(e: EventRecord): Promise<boolean> {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.table,
          Item: {
            pk: e.id,
            direction: e.direction,
            type: e.type,
            aggregate: e.aggregate,
            payload: e.payload,
            createdAt: e.createdAt,
            expiresAt: Math.floor(Date.now() / 1000) + TTL_DAYS * 86400,
          },
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
      return true;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) return false;
      throw err;
    }
  }
}

type Handler = (e: EventRecord) => Promise<void>;

/**
 * Local: the same contract in one process. Records are kept (newest first)
 * so the architect view can show them, and handed to the registered
 * consumers after the current request, like a DynamoDB stream would.
 */
export class LocalEventBus implements EventBus {
  readonly log: (EventRecord & { deliveredTo: string[]; error?: string })[] = [];
  private readonly seen = new Set<string>();
  private readonly consumers: { name: string; direction: EventRecord["direction"]; handle: Handler }[] = [];

  subscribe(name: string, direction: EventRecord["direction"], handle: Handler) {
    this.consumers.push({ name, direction, handle });
  }

  async put(e: EventRecord): Promise<boolean> {
    if (this.seen.has(e.id)) return false;
    this.seen.add(e.id);
    const entry = { ...e, deliveredTo: [] as string[], error: undefined as string | undefined };
    this.log.unshift(entry);
    if (this.log.length > 100) this.log.pop();
    setImmediate(async () => {
      for (const c of this.consumers.filter((c) => c.direction === e.direction)) {
        try {
          await c.handle(e);
          entry.deliveredTo.push(c.name);
        } catch (err) {
          entry.error = `${c.name}: ${String(err)}`;
          console.error(JSON.stringify({ level: "ERROR", msg: "local consumer failed", consumer: c.name, type: e.type, err: String(err) }));
        }
      }
    });
    return true;
  }
}

let bus: EventBus | undefined;

export function eventBus(): EventBus {
  bus ??= process.env.EVENT_TABLE ? new DynamoEventBus(process.env.EVENT_TABLE) : new LocalEventBus();
  return bus;
}

/** Tests and the local server install their own bus. */
export function setEventBus(b: EventBus) {
  bus = b;
}
