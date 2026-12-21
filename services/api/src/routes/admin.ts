import { z } from "zod";
import { actorOf, CARRIERS, dispatchOrder, getDashboard, getOrderDetail, listAudit, listOrders, ORDER_STATUSES } from "../domain/admin";
import { badRequest, notFound } from "../platform/errors";
import { json, parseBody, type Route } from "../platform/http";

const ORDER_NUMBER = /^KX-\d{6,}$/;

const Dispatch = z.object({
  carrier: z.enum(CARRIERS),
  service: z.enum(["standard", "next_day", "click_collect"]).default("standard"),
  trackingRef: z.string().trim().regex(/^[A-Za-z0-9-]{6,40}$/),
});

/**
 * Routes served by the admin API function (ADR 0011), inside the VPC. Every
 * route needs a Cognito token in the "admin" group: API Gateway's JWT
 * authoriser checks the token, the router checks the group.
 */
export const adminRoutes: Route[] = [
  {
    method: "GET",
    path: "/admin/dashboard",
    admin: true,
    handler: async (req) => {
      const days = Number(req.query.get("days") ?? 30);
      if (![7, 30, 90].includes(days)) throw badRequest("days must be 7, 30 or 90");
      return json(await getDashboard(days));
    },
  },
  {
    method: "GET",
    path: "/admin/orders",
    admin: true,
    handler: async (req) => {
      const status = req.query.get("status") || undefined;
      if (status && !(ORDER_STATUSES as readonly string[]).includes(status)) throw badRequest("Unknown status");
      const page = Number(req.query.get("page") ?? 1);
      return json(
        await listOrders({
          q: (req.query.get("q") ?? "").slice(0, 100),
          status: status as (typeof ORDER_STATUSES)[number] | undefined,
          page: Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1,
        }),
      );
    },
  },
  {
    method: "GET",
    path: "/admin/orders/{number}",
    admin: true,
    handler: async (req) => {
      if (!ORDER_NUMBER.test(req.params.number)) throw notFound("Order not found");
      const o = await getOrderDetail(req.params.number);
      if (!o) throw notFound("Order not found");
      return json(o);
    },
  },
  {
    method: "POST",
    path: "/admin/orders/{number}/dispatch",
    admin: true,
    handler: async (req) => {
      if (!ORDER_NUMBER.test(req.params.number)) throw notFound("Order not found");
      const input = parseBody(req, Dispatch, "Choose a carrier and enter a tracking number (6 to 40 letters, digits or dashes)");
      return json(await dispatchOrder(actorOf(req.claims!), req.params.number, input));
    },
  },
  {
    method: "GET",
    path: "/admin/audit",
    admin: true,
    handler: async (req) => json({ entries: await listAudit({ limit: Number(req.query.get("limit") ?? 100) || 100 }) }),
  },
];
