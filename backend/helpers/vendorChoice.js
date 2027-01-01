const User = require("../models/User");
const VendorPrice = require("../models/VendorPrice");
const { USER_ROLE } = require("../constants");

// Which vendor gets a medicine on a new purchase request.
//
// A medicine's vendors: the active vendors who supply its company, and any
// active vendor with a price for it. The one picked is, in order:
//   default - the vendor marked default for the medicine
//   lowest  - the vendor with the lowest price
//   company - the first (by name) vendor who supplies the company, no prices known
//   only    - the only active vendor there is
// and none when no vendor fits.

const norm = (s) => String(s ?? "").trim().toLowerCase();

const activeVendors = () => User.find({ role: USER_ROLE.VENDOR, isActive: true }, { name: 1, companies: 1 }).sort({ name: 1 }).lean();

// Options sorted best first: default, then cheapest (unknown prices last), then name.
const byBest = (a, b) =>
  Number(b.isDefault) - Number(a.isDefault) ||
  (a.price ?? Infinity) - (b.price ?? Infinity) ||
  a.name.localeCompare(b.name);

function pick(options, vendors) {
  const best = options[0];
  if (best?.isDefault) return { vendorId: best.vendorId, reason: "default" };
  if (best && best.price != null) return { vendorId: best.vendorId, reason: "lowest" };
  if (best) return { vendorId: best.vendorId, reason: "company" };
  if (vendors.length === 1) return { vendorId: vendors[0]._id.toString(), reason: "only" };
  return { vendorId: null, reason: null };
}

/**
 * medicines: [{ id, company }]  (a new medicine has no id: only its company)
 * Returns one { options, chosen } per medicine, in the same order.
 * options: [{ vendorId, name, price (per unit | null), isDefault, suppliesCompany }]
 */
async function vendorOptions(medicines, vendorsIn) {
  const vendors = vendorsIn ?? (await activeVendors());
  const ids = medicines.map((m) => m.id).filter(Boolean);
  const rows = ids.length ? await VendorPrice.find({ medicineId: { $in: ids }, vendorId: { $in: vendors.map((v) => v._id) } }).lean() : [];
  return medicines.map((m) => {
    const mine = rows.filter((r) => m.id && r.medicineId.toString() === String(m.id));
    const options = vendors
      .map((v) => {
        const row = mine.find((r) => r.vendorId.equals(v._id));
        const suppliesCompany = (v.companies ?? []).some((c) => norm(c) === norm(m.company));
        if (!row && !suppliesCompany) return null;
        return {
          vendorId: v._id.toString(),
          name: v.name,
          price: row?.price ?? null,
          isDefault: !!row?.isDefault,
          suppliesCompany,
        };
      })
      .filter(Boolean)
      .sort(byBest);
    return { options, chosen: pick(options, vendors) };
  });
}

// The vendor's own price for each medicine: from the bill of an order of theirs
// just received (per unit). Keeps whether the vendor is the default.
async function learnPrices(vendorId, lines, by, session) {
  if (!vendorId || !lines.length) return;
  await VendorPrice.bulkWrite(
    lines.map((l) => ({
      updateOne: {
        filter: { vendorId, medicineId: l.medicineId },
        update: { $set: { price: l.price, source: "bill", updatedBy: by } },
        upsert: true,
      },
    })),
    { session },
  );
}

module.exports = { vendorOptions, activeVendors, learnPrices, pick, byBest };
