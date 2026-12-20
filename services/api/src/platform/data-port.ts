import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import type { DataCommandName, DataCommands } from "../domain/commands";
import { ApiError } from "./errors";

/** What the edge function can ask of the data zone; same shape locally and in AWS. */
export type DataPort = DataCommands;

/** The wire format between the edge function and the data worker. */
export type CommandRequest = { kind: "command"; command: DataCommandName; args: unknown[] };
export type CommandResponse =
  | { ok: true; result: unknown }
  | { ok: false; error: { status: number; message: string; extra?: Record<string, unknown> } };

/**
 * AWS: each command is a synchronous Lambda invoke of the data worker. Only
 * functions outside the VPC call this, and only the data worker answers, so
 * calls flow one way: the data zone never reaches out (ADR 0009).
 */
export function lambdaDataPort(functionName: string, client = new LambdaClient({})): DataPort {
  const call = async (command: DataCommandName, args: unknown[]) => {
    const req: CommandRequest = { kind: "command", command, args };
    const res = await client.send(
      new InvokeCommand({ FunctionName: functionName, Payload: new TextEncoder().encode(JSON.stringify(req)) }),
    );
    if (res.FunctionError) {
      throw new Error(`data worker ${command} failed: ${res.FunctionError} ${new TextDecoder().decode(res.Payload)}`);
    }
    const body = JSON.parse(new TextDecoder().decode(res.Payload)) as CommandResponse;
    if (!body.ok) throw ApiError.from(body.error);
    return body.result;
  };
  return new Proxy({} as DataPort, {
    get: (_t, prop: string) => (...args: unknown[]) => call(prop as DataCommandName, args),
  });
}
