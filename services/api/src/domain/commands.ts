import { relaySoon } from "../platform/outbox";
import { createPendingOrder, markPaid, orderForPayment } from "./orders";
import { confirmEmail, smsSignupInfo, startEmailSignup, startSmsSignup, verifySms } from "./signup";

const thenRelay =
  <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
  async (...a: A): Promise<R> => {
    const out = await fn(...a);
    await relaySoon();
    return out;
  };

/**
 * The data commands the edge function (outside the VPC) may ask the data
 * worker (inside it) to run. In AWS each call is a Lambda invoke scoped by
 * IAM to this one function; locally it is a plain function call. Commands
 * that write to the outbox relay it straight away.
 */
export const dataCommands = {
  createPendingOrder: thenRelay(createPendingOrder),
  orderForPayment,
  markPaid: thenRelay(markPaid),
  startEmailSignup,
  confirmEmail: thenRelay(confirmEmail),
  startSmsSignup,
  smsSignupInfo,
  verifySms: thenRelay(verifySms),
};

export type DataCommands = typeof dataCommands;
export type DataCommandName = keyof DataCommands;
