const { addDays, addMonths, differenceInCalendarDays, format, parseISO, startOfMonth, subDays } = require("date-fns");
const Medicine = require("../../models/Medicine");
const Sale = require("../../models/Sale");
const PurchaseRequest = require("../../models/PurchaseRequest");
const { appConfig } = require("../../configs/app.config");
const { invalid, ok, wrapAll } = require("../../helpers/http");
const { dayRange, daysUntil, isExpired, localDay, today } = require("../../helpers/dates");
const { round2, withStock } = require("../../helpers/stock");
const { str } = require("../../helpers/validate");
const { USER_ROLE } = require("../../constants");

/**
 * Medicines vendors rejected on the bills they sent in the period, newest
 * first, and how many each vendor rejected (most first). Admin only.
 */
async function rejectedOf(periodStart, periodEnd) {
  const orders = await PurchaseRequest.find(
    { ...PurchaseRequest.CURRENT, "bill.rejected.0": { $exists: true }, "bill.at": { $gte: periodStart, $lte: periodEnd } },
    { requestNo: 1, vendor: 1, "bill.rejected": 1, "bill.at": 1 },
  )
    .sort({ "bill.at": -1 })
    .lean();
  const items = orders.flatMap((o) =>
    o.bill.rejected.map((r) => ({
      requestId: o._id.toString(),
      requestNo: o.requestNo,
      vendorId: o.vendor?._id?.toString() ?? null,
      vendorName: o.vendor?.name ?? "Vendor",
      medicineId: r.medicineId?.toString() ?? null,
      medicineName: r.medicineName,
      company: r.company ?? "",
      quantity: r.quantity,
      ...(r.packSize > 1 ? { packSize: r.packSize } : {}),
      reason: r.reason ?? "",
      at: o.bill.at,
    })),
  );
  const byVendor = new Map();
  for (const o of orders) {
    const key = o.vendor?._id?.toString() ?? "";
    const v = byVendor.get(key) ?? { vendorId: key || null, vendorName: o.vendor?.name ?? "Vendor", items: 0, orders: 0 };
    v.items += o.bill.rejected.length;
    v.orders += 1;
    byVendor.set(key, v);
  }
  const vendors = [...byVendor.values()].sort((a, b) => b.items - a.items || a.vendorName.localeCompare(b.vendorName));
  return { total: items.length, vendors, items };
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 731; // two years
const SALES_LIST_LIMIT = 200;

/**
 * Chart buckets for the period: days up to a month, weeks up to 6 months, then months.
 * A single-day period still shows the 7 days ending on it.
 */
const buckets = (from, to) => {
  const days = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
  if (days === 1) from = format(subDays(parseISO(to), 6), "yyyy-MM-dd");
  const span = days === 1 ? 7 : days;
  const unit = span <= 31 ? "day" : span <= 186 ? "week" : "month";
  const out = [];
  let cur = parseISO(from);
  const last = parseISO(to);
  while (cur <= last) {
    let next = unit === "day" ? addDays(cur, 1) : unit === "week" ? addDays(cur, 7) : startOfMonth(addMonths(cur, 1));
    const endDay = format(subDays(next > last ? addDays(last, 1) : next, 1), "yyyy-MM-dd");
    out.push({ date: format(cur, "yyyy-MM-dd"), to: endDay });
    cur = next;
  }
  return { unit, list: out, from };
};

// GET /dashboard/summary?from=yyyy-MM-dd&to=yyyy-MM-dd  (or ?date= for one day)
exports.summary = async (req, res) => {
  const date = str(req.query.date);
  let from = str(req.query.from) || date || today();
  let to = str(req.query.to) || date || from;
  if (!YMD.test(from) || !YMD.test(to)) invalid("Date is not valid");
  if (from > to) [from, to] = [to, from];
  const days = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
  if (days > MAX_DAYS) invalid("Pick a period of at most two years");
  const t = today();
  const chart = buckets(from, to);
  const [periodStart, periodEnd] = dayRange(from, to);
  const [rangeStart] = dayRange(chart.from);

  const [medsRaw, rangeSales, pendingRequests, orderedRequests, returnedSales] = await Promise.all([
    Medicine.find().lean(),
    Sale.find({ createdAt: { $gte: rangeStart, $lte: periodEnd } }).sort({ createdAt: -1 }).lean(),
    PurchaseRequest.countDocuments({ ...PurchaseRequest.CURRENT, status: "pending" }),
    PurchaseRequest.countDocuments({ ...PurchaseRequest.CURRENT, status: { $in: ["approved", "ordered", "accepted", "dispatched"] } }),
    Sale.find({ "returns.at": { $gte: rangeStart, $lte: periodEnd } }, { returns: 1 }).lean(),
  ]);
  const rejected = req.user.role === USER_ROLE.ADMIN ? await rejectedOf(periodStart, periodEnd) : undefined;
  // Refunds are counted on the day they were given, whatever day the sale was.
  const refunds = returnedSales
    .flatMap((s) => s.returns)
    .filter((r) => r.at >= rangeStart && r.at <= periodEnd);
  const periodRefunds = refunds.filter((r) => r.at >= periodStart);
  const meds = medsRaw.map(withStock);
  const sales = rangeSales.filter((s) => s.createdAt >= periodStart);

  const expired = [];
  const nearExpiry = [];
  for (const m of meds) {
    for (const b of m.batches) {
      if (b.quantity <= 0) continue;
      const daysLeft = daysUntil(b.expiryDate, t);
      const alert = {
        medicineId: m._id,
        medicineName: [m.name, m.strength].filter(Boolean).join(" "),
        company: m.company,
        batchNo: b.batchNo,
        expiryDate: b.expiryDate,
        quantity: b.quantity,
        daysLeft,
      };
      if (isExpired(b.expiryDate)) expired.push(alert);
      else if (daysLeft <= appConfig.nearExpiryDays) nearExpiry.push(alert);
    }
  }

  const inBucket = (d, k) => { const day = localDay(d); return day >= k.date && day <= k.to; };
  const trend = chart.list.map((k) => {
    const kSales = rangeSales.filter((s) => inBucket(s.createdAt, k));
    const refunded = refunds.filter((r) => inBucket(r.at, k)).reduce((s, r) => s + r.refund, 0);
    return {
      date: k.date,
      to: k.to,
      total: round2(kSales.reduce((s, x) => s + x.grandTotal, 0) - refunded),
      count: kSales.length,
    };
  });

  return ok(res, {
    date: to,
    from,
    to,
    days,
    salesTotal: round2(sales.reduce((s, x) => s + x.grandTotal, 0)),
    salesCount: sales.length,
    // Refunds given in the period; net takings are salesTotal - returnsTotal.
    returnsTotal: round2(periodRefunds.reduce((s, r) => s + r.refund, 0)),
    returnsCount: periodRefunds.length,
    // The newest sales only, for a long period; salesCount is the full count.
    sales: sales.slice(0, SALES_LIST_LIMIT),
    salesLimited: sales.length > SALES_LIST_LIMIT,
    totalMedicines: meds.length,
    inStockMedicines: meds.filter((m) => m.availableQty > 0).length,
    outOfStockMedicines: meds.filter((m) => m.availableQty === 0).length,
    totalUnits: meds.reduce((s, m) => s + m.availableQty, 0),
    stockValue: round2(
      meds.reduce(
        (s, m) =>
          s +
          m.batches
            .filter((b) => b.quantity > 0 && !isExpired(b.expiryDate))
            .reduce((x, b) => x + b.quantity * b.purchaseCost, 0),
        0,
      ),
    ),
    lowStock: meds.filter((m) => m.isLowStock).sort((a, b) => a.availableQty - b.availableQty),
    expired: expired.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    nearExpiry: nearExpiry.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    orderedRequests, // ordered, waiting for delivery
    // Admin only: medicines vendors rejected on their bills in the period.
    ...(rejected ? { rejected } : {}),
    pendingRequests,
    trend,
    trendUnit: chart.unit,
    last7Days: chart.unit === "day" ? trend.slice(-7) : [], // kept for older clients
  });
};

module.exports = wrapAll(exports);
