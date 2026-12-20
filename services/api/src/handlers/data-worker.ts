import type { DynamoDBStreamEvent } from "aws-lambda";
import { dataCommands, type DataCommandName } from "../domain/commands";
import { queueWelcomeReminders } from "../domain/crm";
import { applyInbound } from "../domain/inbound";
import type { CommandRequest, CommandResponse } from "../platform/data-port";
import { ApiError } from "../platform/errors";
import { relayOutbox } from "../platform/outbox";
import { eachStreamRecord } from "../platform/stream";

type ScheduleEvent = { kind: "relay" } | { kind: "welcome-reminders" };

/**
 * Data worker, inside the VPC. Three triggers, one function:
 *  - commands invoked by the edge function (Lambda invoke);
 *  - inbound events from the event table's stream (webhook results);
 *  - schedules: relay any outbox rows a failed call left behind (5 min);
 *    queue the day-5 welcome SMS reminders (hourly, phase 4).
 */
export const handler = async (event: CommandRequest | DynamoDBStreamEvent | ScheduleEvent) => {
  if ("Records" in event) return eachStreamRecord(event, applyInbound);
  if (event.kind === "relay") return { relayed: await relayOutbox(200) };
  if (event.kind === "welcome-reminders") {
    const queued = await queueWelcomeReminders();
    return { queued, relayed: queued ? await relayOutbox(200) : 0 };
  }
  if (event.kind === "command") return runCommand(event.command, event.args);
  throw new Error("Unknown event");
};

async function runCommand(command: DataCommandName, args: unknown[]): Promise<CommandResponse> {
  const fn = dataCommands[command] as ((...a: unknown[]) => Promise<unknown>) | undefined;
  if (!fn) return { ok: false, error: { status: 400, message: `Unknown command ${command}` } };
  try {
    return { ok: true, result: await fn(...args) };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: e.toJSON() };
    console.error(JSON.stringify({ level: "ERROR", msg: "command failed", command, err: String((e as Error)?.stack ?? e) }));
    return { ok: false, error: { status: 500, message: "Something went wrong" } };
  }
}
