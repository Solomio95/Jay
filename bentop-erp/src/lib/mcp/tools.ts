import { z } from "zod";
import type { OrderStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  buildSalesOrderWhere,
  buildSalesReportData,
  resolveSalesReportPeriod,
  salesReportOrderInclude,
  type SalesReportOrder,
} from "@/lib/reports/sales";
import { locationFilter, type AgentScope } from "./scope";

/**
 * Read-only ERP tools an AI app (ChatGPT) can call. Every tool works inside the
 * caller's AgentScope, so the app only sees what that person can see in the ERP.
 * None of these tools change data.
 */

export class ToolError extends Error {}

export type ToolContext = { scope: AgentScope; now: Date };

type ToolDef<S extends z.ZodObject> = {
  name: string;
  title: string;
  description: string;
  input: S;
  handler: (args: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
};

function defineTool<S extends z.ZodObject>(def: ToolDef<S>) {
  return def as unknown as ToolDef<z.ZodObject>;
}

// ─── Shared helpers ─────────────────────────────────────────────

const MALAYSIA_OFFSET = "+08:00";
const dateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const locationArg = z
  .string()
  .min(1)
  .max(100)
  .describe("Location name (or part of it) or location id. Leave out for all locations you can see.");

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => Number(v ?? 0);

/** Dates are Malaysian calendar days: "from" starts at 00:00 MYT, "to" ends at 23:59:59 MYT. */
export function malaysiaDayStart(date: string) {
  return new Date(`${date}T00:00:00.000${MALAYSIA_OFFSET}`);
}
export function malaysiaDayEnd(date: string) {
  return new Date(`${date}T23:59:59.999${MALAYSIA_OFFSET}`);
}

async function visibleLocations(scope: AgentScope) {
  const filter = locationFilter(scope);
  return prisma.location.findMany({
    where: { isActive: true, ...(filter ? { id: filter } : {}) },
    select: { id: true, name: true, type: true },
    orderBy: { name: "asc" },
  });
}

/** Turns a location name or id into the ids the caller may see, or explains why not. */
async function resolveLocation(scope: AgentScope, value: string | undefined): Promise<string[] | null> {
  if (!value) return null;
  const locations = await visibleLocations(scope);
  const exact = locations.find((l) => l.id === value || l.name.toLowerCase() === value.toLowerCase());
  if (exact) return [exact.id];
  const partial = locations.filter((l) => l.name.toLowerCase().includes(value.toLowerCase()));
  if (partial.length === 1) return [partial[0].id];
  if (partial.length > 1) {
    throw new ToolError(`"${value}" matches several locations: ${partial.map((l) => l.name).join(", ")}. Be more specific.`);
  }
  throw new ToolError(
    `No location you can see matches "${value}". Your locations: ${locations.map((l) => l.name).join(", ") || "none"}.`
  );
}

function requireSales(scope: AgentScope) {
  if (!scope.canSeeSales) throw new ToolError("Your ERP role can't view sales or orders.");
}

// ─── Tools ──────────────────────────────────────────────────────

const listLocations = defineTool({
  name: "list_locations",
  title: "List locations",
  description: "Lists the warehouses, stores and consignment locations you can see. Use it to find location names.",
  input: z.object({}),
  handler: async (_args, { scope }) => {
    const locations = await visibleLocations(scope);
    return { locations: locations.map((l) => ({ id: l.id, name: l.name, type: l.type })) };
  },
});

const searchStock = defineTool({
  name: "search_stock",
  title: "Search stock",
  description:
    "Finds products and shows stock on hand, reserved and available per location. Search by parent SKU (e.g. 10122MNS), " +
    "child SKU (e.g. 10122MNS-01-32), part of a SKU, product name or barcode. Child SKU = parent SKU - colour code - size.",
  input: z.object({
    query: z.string().min(1).max(100).describe("SKU, parent SKU, product name or barcode"),
    location: locationArg.optional(),
    include_empty_locations: z
      .boolean()
      .optional()
      .describe("Also list locations where the item has no stock. Default false."),
    limit: z.number().int().min(1).max(100).optional().describe("Maximum SKUs to return. Default 30."),
  }),
  handler: async (args, { scope }) => {
    const limit = args.limit ?? 30;
    const requested = await resolveLocation(scope, args.location);
    const q = args.query.trim();

    const variants = await prisma.productVariant.findMany({
      where: {
        isActive: true,
        product: { isActive: true },
        OR: [
          { sku: { contains: q, mode: "insensitive" } },
          { barcode: q },
          { product: { skuPrefix: { contains: q, mode: "insensitive" } } },
          { product: { name: { contains: q, mode: "insensitive" } } },
        ],
      },
      select: {
        id: true,
        sku: true,
        color: true,
        size: true,
        sellingPriceMyr: true,
        product: { select: { id: true, name: true, skuPrefix: true } },
      },
      orderBy: { sku: "asc" },
      take: limit + 1,
    });

    const truncated = variants.length > limit;
    const shown = variants.slice(0, limit);
    const locFilter = locationFilter(scope, requested);

    const levels = shown.length
      ? await prisma.stockLevel.findMany({
          where: {
            productVariantId: { in: shown.map((v) => v.id) },
            batchId: null,
            ...(locFilter ? { locationId: locFilter } : {}),
          },
          select: {
            productVariantId: true,
            quantityOnHand: true,
            quantityReserved: true,
            reorderPoint: true,
            location: { select: { id: true, name: true } },
          },
        })
      : [];

    const byVariant = new Map<string, Map<string, { location: string; on_hand: number; reserved: number; reorder_point: number }>>();
    for (const l of levels) {
      const locs = byVariant.get(l.productVariantId) ?? new Map();
      const entry = locs.get(l.location.id) ?? { location: l.location.name, on_hand: 0, reserved: 0, reorder_point: 0 };
      entry.on_hand += l.quantityOnHand;
      entry.reserved += l.quantityReserved;
      entry.reorder_point = Math.max(entry.reorder_point, l.reorderPoint);
      locs.set(l.location.id, entry);
      byVariant.set(l.productVariantId, locs);
    }

    const products = new Map<
      string,
      { parent_sku: string; name: string; on_hand: number; available: number; skus: unknown[] }
    >();
    for (const v of shown) {
      const locs = [...(byVariant.get(v.id)?.values() ?? [])].map((l) => ({ ...l, available: l.on_hand - l.reserved }));
      const onHand = locs.reduce((s, l) => s + l.on_hand, 0);
      const reserved = locs.reduce((s, l) => s + l.reserved, 0);
      const product = products.get(v.product.id) ?? {
        parent_sku: v.product.skuPrefix,
        name: v.product.name,
        on_hand: 0,
        available: 0,
        skus: [],
      };
      product.on_hand += onHand;
      product.available += onHand - reserved;
      product.skus.push({
        sku: v.sku,
        colour: v.color,
        size: v.size,
        price_myr: round2(num(v.sellingPriceMyr)),
        on_hand: onHand,
        reserved,
        available: onHand - reserved,
        locations: args.include_empty_locations ? locs : locs.filter((l) => l.on_hand !== 0 || l.reserved !== 0),
      });
      products.set(v.product.id, product);
    }

    return {
      query: q,
      skus_found: shown.length,
      truncated,
      note: truncated ? `Showing the first ${limit} SKUs. Search more precisely to see the rest.` : undefined,
      products: [...products.values()],
    };
  },
});

const lowStock = defineTool({
  name: "low_stock",
  title: "Low stock",
  description:
    "Lists SKUs at or below their reorder point (available = on hand - reserved), worst first, with suggested reorder quantity. " +
    "Only SKUs that have a reorder point set are checked.",
  input: z.object({
    location: locationArg.optional(),
    limit: z.number().int().min(1).max(200).optional().describe("Maximum rows. Default 50."),
  }),
  handler: async (args, { scope }) => {
    const requested = await resolveLocation(scope, args.location);
    const locFilter = locationFilter(scope, requested);
    const rows = await prisma.stockLevel.findMany({
      where: {
        batchId: null,
        reorderPoint: { gt: 0 },
        ...(locFilter ? { locationId: locFilter } : {}),
        productVariant: { isActive: true, product: { isActive: true } },
        location: { isActive: true },
      },
      select: {
        quantityOnHand: true,
        quantityReserved: true,
        reorderPoint: true,
        reorderQuantity: true,
        location: { select: { name: true } },
        productVariant: { select: { sku: true, color: true, size: true, product: { select: { name: true, skuPrefix: true } } } },
      },
    });

    const low = rows
      .map((r) => ({
        sku: r.productVariant.sku,
        parent_sku: r.productVariant.product.skuPrefix,
        product: r.productVariant.product.name,
        colour: r.productVariant.color,
        size: r.productVariant.size,
        location: r.location.name,
        on_hand: r.quantityOnHand,
        reserved: r.quantityReserved,
        available: r.quantityOnHand - r.quantityReserved,
        reorder_point: r.reorderPoint,
        suggested_reorder_qty: r.reorderQuantity || null,
        status: r.quantityOnHand - r.quantityReserved <= 0 ? "OUT_OF_STOCK" : "LOW",
      }))
      .filter((r) => r.available <= r.reorder_point)
      .sort((a, b) => a.available - a.reorder_point - (b.available - b.reorder_point) || a.sku.localeCompare(b.sku));

    const limit = args.limit ?? 50;
    return {
      total_low: low.length,
      out_of_stock: low.filter((r) => r.status === "OUT_OF_STOCK").length,
      truncated: low.length > limit,
      items: low.slice(0, limit),
    };
  },
});

const salesSummary = defineTool({
  name: "sales_summary",
  title: "Sales summary",
  description:
    "Sales totals for a period in MYR: revenue, returns, net revenue, orders, units, plus breakdowns by day, channel, " +
    "location and top products. Cancelled orders are excluded. Dates are Malaysian calendar days.",
  input: z.object({
    from: dateArg.optional().describe("First day, YYYY-MM-DD"),
    to: dateArg.optional().describe("Last day, YYYY-MM-DD (default today)"),
    days: z.number().int().min(1).max(366).optional().describe("Last N days when 'from' is not given. Default 30."),
    location: locationArg.optional(),
    product: z.string().min(1).max(100).optional().describe("Only orders containing this SKU, parent SKU or product name"),
  }),
  handler: async (args, { scope, now }) => {
    requireSales(scope);
    const requested = await resolveLocation(scope, args.location);
    const period = resolveSalesReportPeriod(
      {
        days: args.days,
        from: args.from ? malaysiaDayStart(args.from).toISOString() : null,
        to: args.to ? malaysiaDayEnd(args.to).toISOString() : null,
      },
      now
    );
    if (period.since > period.until) throw new ToolError("'from' must be on or before 'to'.");

    const where: Prisma.OrderWhereInput = buildSalesOrderWhere({ search: args.product }, period.since, period.until);
    const locFilter = locationFilter(scope, requested);
    if (locFilter) where.locationId = locFilter;

    const orders = await prisma.order.findMany({ where, include: salesReportOrderInclude });
    const data = buildSalesReportData({ orders: orders as unknown as SalesReportOrder[], period });

    const s = data.summary;
    return {
      period: { from: data.period.since, to: data.period.until },
      currency: "MYR",
      summary: {
        revenue: round2(s.totalRevenueMyr),
        returns: round2(s.totalReturnsMyr),
        net_revenue: round2(s.netRevenueMyr),
        discounts: round2(s.totalDiscountMyr),
        orders: s.totalOrders,
        units: s.totalUnits,
        average_order_value: round2(s.avgOrderValue),
        ...(scope.canSeeCost
          ? { cost: round2(s.totalCostMyr), gross_profit: round2(s.grossProfit), gross_margin_pct: round2(s.grossMarginPct) }
          : {}),
      },
      by_day: data.byDay.map((d) => ({ date: d.date, net: round2(d.net), orders: d.orders, units: d.units })),
      by_channel: data.byChannel.map((c) => ({ channel: c.name, net: round2(c.net), orders: c.orders, units: c.units })),
      by_location: data.byLocation.map((l) => ({ location: l.name, net: round2(l.net), orders: l.orders, units: l.units })),
      top_products: data.byProduct.map((p) => ({
        product: p.name,
        revenue: round2(p.revenue),
        units: p.units,
        ...(scope.canSeeCost ? { margin_pct: round2(p.margin) } : {}),
      })),
      top_customers: data.topCustomers.map((c) => ({ customer: c.name, net: round2(c.revenue), orders: c.orders })),
      note: "Days in by_day are UTC dates, matching the ERP's Reports page.",
    };
  },
});

const ORDER_STATUSES = ["DRAFT", "CONFIRMED", "PROCESSING", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"] as const;

function orderLocationWhere(scope: AgentScope, requested: string[] | null): Prisma.OrderWhereInput {
  const filter = locationFilter(scope, requested);
  return filter ? { locationId: filter } : {};
}

const findOrders = defineTool({
  name: "find_orders",
  title: "Find orders",
  description:
    "Searches sales orders by order number or customer name, status and date. Newest first. Use get_order for full details.",
  input: z.object({
    query: z.string().min(1).max(100).optional().describe("Order number (or part) or customer name"),
    status: z.enum(ORDER_STATUSES).optional(),
    from: dateArg.optional(),
    to: dateArg.optional(),
    location: locationArg.optional(),
    limit: z.number().int().min(1).max(50).optional().describe("Default 20"),
  }),
  handler: async (args, { scope }) => {
    requireSales(scope);
    const requested = await resolveLocation(scope, args.location);
    const where: Prisma.OrderWhereInput = { ...orderLocationWhere(scope, requested) };
    if (args.status) where.status = args.status as OrderStatus;
    if (args.from || args.to) {
      where.createdAt = {
        ...(args.from ? { gte: malaysiaDayStart(args.from) } : {}),
        ...(args.to ? { lte: malaysiaDayEnd(args.to) } : {}),
      };
    }
    if (args.query) {
      where.OR = [
        { orderNumber: { contains: args.query, mode: "insensitive" } },
        { customer: { name: { contains: args.query, mode: "insensitive" } } },
        { customer: { companyName: { contains: args.query, mode: "insensitive" } } },
      ];
    }
    const limit = args.limit ?? 20;
    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          orderNumber: true,
          createdAt: true,
          status: true,
          paymentStatus: true,
          currency: true,
          totalAmount: true,
          exchangeRateToMyr: true,
          customer: { select: { name: true } },
          salesChannel: { select: { name: true } },
          location: { select: { name: true } },
          items: { select: { quantity: true } },
        },
      }),
      prisma.order.count({ where }),
    ]);
    return {
      total_matching: total,
      orders: orders.map((o) => ({
        order_number: o.orderNumber,
        date: o.createdAt.toISOString(),
        status: o.status,
        payment_status: o.paymentStatus,
        customer: o.customer?.name ?? "Walk-in",
        channel: o.salesChannel?.name ?? "Direct",
        location: o.location?.name ?? null,
        currency: o.currency,
        total: round2(num(o.totalAmount)),
        total_myr: round2(num(o.totalAmount) * (o.currency === "MYR" ? 1 : num(o.exchangeRateToMyr))),
        units: o.items.reduce((s, i) => s + i.quantity, 0),
      })),
    };
  },
});

const getOrder = defineTool({
  name: "get_order",
  title: "Get order",
  description: "Full details of one sales order: items, amounts, payment, and status history.",
  input: z.object({ order_number: z.string().min(1).max(50) }),
  handler: async (args, { scope }) => {
    requireSales(scope);
    const order = await prisma.order.findFirst({
      where: { orderNumber: { equals: args.order_number.trim(), mode: "insensitive" }, ...orderLocationWhere(scope, null) },
      select: {
        orderNumber: true,
        createdAt: true,
        status: true,
        paymentStatus: true,
        paymentMethod: true,
        currency: true,
        exchangeRateToMyr: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        shippingAmount: true,
        totalAmount: true,
        notes: true,
        customer: { select: { name: true, companyName: true, customerType: true } },
        salesChannel: { select: { name: true } },
        location: { select: { name: true } },
        createdBy: { select: { name: true } },
        items: {
          select: {
            quantity: true,
            unitPrice: true,
            discountAmount: true,
            totalPrice: true,
            costAtTimeOfSale: true,
            productVariant: { select: { sku: true, color: true, size: true, product: { select: { name: true } } } },
          },
        },
        statusHistory: {
          orderBy: { createdAt: "asc" },
          select: { fromStatus: true, toStatus: true, reason: true, createdAt: true, changedBy: { select: { name: true } } },
        },
      },
    });
    if (!order) throw new ToolError(`No order ${args.order_number} found that you can see.`);

    return {
      order_number: order.orderNumber,
      date: order.createdAt.toISOString(),
      status: order.status,
      payment_status: order.paymentStatus,
      payment_method: order.paymentMethod,
      customer: order.customer
        ? { name: order.customer.name, company: order.customer.companyName, type: order.customer.customerType }
        : { name: "Walk-in" },
      channel: order.salesChannel?.name ?? "Direct",
      location: order.location?.name ?? null,
      created_by: order.createdBy.name,
      currency: order.currency,
      exchange_rate_to_myr: order.currency === "MYR" ? 1 : num(order.exchangeRateToMyr),
      subtotal: round2(num(order.subtotal)),
      discount: round2(num(order.discountAmount)),
      tax: round2(num(order.taxAmount)),
      shipping: round2(num(order.shippingAmount)),
      total: round2(num(order.totalAmount)),
      notes: order.notes,
      items: order.items.map((i) => ({
        sku: i.productVariant.sku,
        product: i.productVariant.product.name,
        colour: i.productVariant.color,
        size: i.productVariant.size,
        quantity: i.quantity,
        unit_price: round2(num(i.unitPrice)),
        discount: round2(num(i.discountAmount)),
        total: round2(num(i.totalPrice)),
        ...(scope.canSeeCost ? { unit_cost_myr: round2(num(i.costAtTimeOfSale)) } : {}),
      })),
      status_history: order.statusHistory.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        at: h.createdAt.toISOString(),
        by: h.changedBy.name,
        reason: h.reason,
      })),
    };
  },
});

const consignmentBalances = defineTool({
  name: "consignment_balances",
  title: "Consignment balances",
  description:
    "For each consignment partner: units still at the partner (shipped - sold - returned on open shipments) and their retail " +
    "value, plus unpaid invoice balances and how much is overdue. Amounts in MYR.",
  input: z.object({
    partner: z.string().min(1).max(100).optional().describe("Partner name (or part of it). Leave out for all partners."),
  }),
  handler: async (args, { scope, now }) => {
    if (!scope.canSeeConsignment) throw new ToolError("Your ERP role can't view consignment balances.");
    const partnerName = args.partner?.trim();
    const nameFilter = partnerName ? { contains: partnerName, mode: "insensitive" as const } : undefined;

    const [shipments, invoices] = await Promise.all([
      prisma.consignmentShipment.findMany({
        where: { status: { in: ["SHIPPED", "PARTIAL_SETTLED"] }, ...(nameFilter ? { partnerName: nameFilter } : {}) },
        select: {
          partnerId: true,
          partnerName: true,
          toLocation: { select: { name: true } },
          items: { select: { quantityShipped: true, quantitySold: true, quantityReturned: true, unitPrice: true } },
        },
      }),
      prisma.consignmentInvoice.findMany({
        where: {
          status: { in: ["ISSUED", "PARTIAL_PAID"] },
          ...(nameFilter ? { OR: [{ partner: { name: nameFilter } }, { billToName: nameFilter }] } : {}),
        },
        select: {
          invoiceNumber: true,
          partnerId: true,
          netAmount: true,
          dueDate: true,
          partner: { select: { name: true, locations: { select: { name: true } } } },
          payments: { select: { amount: true } },
        },
      }),
    ]);

    type Row = {
      partner: string;
      location: string | null;
      open_shipments: number;
      units_at_partner: number;
      retail_value_at_partner: number;
      unpaid_invoices: number;
      outstanding: number;
      overdue: number;
      oldest_due_date: string | null;
    };
    const rows = new Map<string, Row>();
    // A partner (chain) can have many counters; "location" names the counter, or says how many.
    const counters = new Map<string, Set<string>>();
    const row = (key: string, partner: string, locations: string[]) => {
      const names = counters.get(key) ?? new Set<string>();
      for (const n of locations) names.add(n);
      counters.set(key, names);
      const location = names.size === 0 ? null : names.size === 1 ? [...names][0] : `${names.size} counters`;
      const r = rows.get(key) ?? {
        partner,
        location,
        open_shipments: 0,
        units_at_partner: 0,
        retail_value_at_partner: 0,
        unpaid_invoices: 0,
        outstanding: 0,
        overdue: 0,
        oldest_due_date: null,
      };
      r.location = location;
      rows.set(key, r);
      return r;
    };

    for (const s of shipments) {
      const r = row(s.partnerId ?? `name:${s.partnerName}`, s.partnerName, [s.toLocation.name]);
      r.open_shipments += 1;
      for (const i of s.items) {
        const remaining = Math.max(0, i.quantityShipped - i.quantitySold - i.quantityReturned);
        r.units_at_partner += remaining;
        r.retail_value_at_partner += remaining * num(i.unitPrice);
      }
    }
    for (const inv of invoices) {
      const r = row(inv.partnerId, inv.partner.name, inv.partner.locations.map((l) => l.name));
      const paid = inv.payments.reduce((s, p) => s + num(p.amount), 0);
      const balance = Math.max(0, num(inv.netAmount) - paid);
      if (balance <= 0) continue;
      r.unpaid_invoices += 1;
      r.outstanding += balance;
      if (inv.dueDate && inv.dueDate < now) r.overdue += balance;
      const due = inv.dueDate?.toISOString().slice(0, 10) ?? null;
      if (due && (!r.oldest_due_date || due < r.oldest_due_date)) r.oldest_due_date = due;
    }

    const partners = [...rows.values()]
      .map((r) => ({
        ...r,
        retail_value_at_partner: round2(r.retail_value_at_partner),
        outstanding: round2(r.outstanding),
        overdue: round2(r.overdue),
      }))
      .sort((a, b) => b.outstanding - a.outstanding || b.units_at_partner - a.units_at_partner);

    return {
      currency: "MYR",
      totals: {
        units_at_partners: partners.reduce((s, p) => s + p.units_at_partner, 0),
        retail_value_at_partners: round2(partners.reduce((s, p) => s + p.retail_value_at_partner, 0)),
        outstanding: round2(partners.reduce((s, p) => s + p.outstanding, 0)),
        overdue: round2(partners.reduce((s, p) => s + p.overdue, 0)),
      },
      partners,
    };
  },
});

export const ERP_TOOLS = [listLocations, searchStock, lowStock, salesSummary, findOrders, getOrder, consignmentBalances];

export function toolListing() {
  return ERP_TOOLS.map((t) => {
    const schema = z.toJSONSchema(t.input) as Record<string, unknown>;
    delete schema.$schema;
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: schema,
      annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    };
  });
}

export function findTool(name: string) {
  return ERP_TOOLS.find((t) => t.name === name);
}
