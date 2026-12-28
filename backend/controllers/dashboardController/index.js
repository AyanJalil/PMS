const { format, parseISO, subDays } = require("date-fns");
const Medicine = require("../../models/Medicine");
const Sale = require("../../models/Sale");
const PurchaseRequest = require("../../models/PurchaseRequest");
const { appConfig } = require("../../configs/app.config");
const { invalid, ok, wrapAll } = require("../../helpers/http");
const { dayRange, daysUntil, isExpired, localDay, today } = require("../../helpers/dates");
const { round2, withStock } = require("../../helpers/stock");
const { str } = require("../../helpers/validate");

// GET /dashboard/summary?date=yyyy-MM-dd
exports.summary = async (req, res) => {
  const date = str(req.query.date) || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) invalid("Date is not valid");
  const t = today();
  const weekStart = format(subDays(parseISO(date), 6), "yyyy-MM-dd");
  const [dayStart, dayEnd] = dayRange(date);
  const [rangeStart] = dayRange(weekStart);

  const [medsRaw, weekSales, pendingRequests, orderedRequests] = await Promise.all([
    Medicine.find().lean(),
    Sale.find({ createdAt: { $gte: rangeStart, $lte: dayEnd } }).sort({ createdAt: -1 }).lean(),
    PurchaseRequest.countDocuments({ ...PurchaseRequest.CURRENT, status: "pending" }),
    PurchaseRequest.countDocuments({ ...PurchaseRequest.CURRENT, status: "ordered" }),
  ]);
  const meds = medsRaw.map(withStock);
  const sales = weekSales.filter((s) => s.createdAt >= dayStart);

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

  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const day = format(subDays(parseISO(date), 6 - i), "yyyy-MM-dd");
    const daySales = weekSales.filter((s) => localDay(s.createdAt) === day);
    return { date: day, total: round2(daySales.reduce((s, x) => s + x.grandTotal, 0)), count: daySales.length };
  });

  return ok(res, {
    date,
    salesTotal: round2(sales.reduce((s, x) => s + x.grandTotal, 0)),
    salesCount: sales.length,
    sales,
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
    pendingRequests,
    last7Days,
  });
};

module.exports = wrapAll(exports);
