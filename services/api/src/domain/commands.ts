import { relaySoon } from "../platform/outbox";
import {
  backfillCandidates, customerSnapshot, customerSnapshots, reconcileInventory, recordExternalRefs, recordIntegrationIssues,
  recordIntegrationRun, removeExternalRef, signupSnapshot,
} from "./crm";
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
 * that write to the outbox relay it straight away. Notify and Reconcile
 * (also outside the VPC) use the same port for snapshots and external ids.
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
  // Phase 4: what the sync worker and the reconcile job need from PostgreSQL.
  customerSnapshot,
  customerSnapshots,
  signupSnapshot,
  backfillCandidates,
  reconcileInventory,
  recordExternalRefs,
  removeExternalRef,
  recordIntegrationIssues,
  recordIntegrationRun,
};

export type DataCommands = typeof dataCommands;
export type DataCommandName = keyof DataCommands;
