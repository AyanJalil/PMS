// Sample data for development: the same medicines, patients and history as
// the frontend's demo mode. Sales go through the real
// createSale code, so stock, invoices and the ledger all agree.
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const { addDays, format, setDate, setHours, setMinutes, subDays, subMonths } = require("date-fns");
const User = require("../models/User");
const Medicine = require("../models/Medicine");
const Patient = require("../models/Patient");
const StockMovement = require("../models/StockMovement");
const { nextSeq, pad } = require("../helpers/counters");
const PurchaseRequest = require("../models/PurchaseRequest");
const VendorPrice = require("../models/VendorPrice");
const { createSale, userRef } = require("../helpers/stock");
const { monthRange } = require("../helpers/doctorRecord");

const USERS = [
  { name: "Pharmacy Admin", email: "admin@pharmacy.com", password: "admin123", role: "admin" },
  { name: "Sana Pharmacist", email: "pharmacist@pharmacy.com", password: "pharma123", role: "pharmacist" },
  { name: "Dr. Kamran Malik", email: "doctor@pharmacy.com", password: "doctor123", role: "doctor" },
  { name: "Dr. Hina Javed", email: "hina@pharmacy.com", password: "doctor123", role: "doctor" },
  { name: "Medi Supplies Co.", email: "vendor@pharmacy.com", password: "vendor123", role: "vendor", companies: ["Abbott", "Getz Pharma", "GSK", "Merck", "Sanofi", "Searle"] },
  { name: "Zenith Distributors", email: "zenith@pharmacy.com", password: "vendor123", role: "vendor", companies: ["Abbott", "GSK", "Hilton Pharma", "Pfizer", "Reckitt"] },
];

// Vendor price lists, per unit: [vendorIndex (0 = Medi, 1 = Zenith), medicineIndex, price, isDefault]
// Both sell GSK and Abbott: Zenith is cheaper on some, and Medi is the
// default for Brufen whatever the price.
const VENDOR_PRICES = [
  [0, 0, 1.6], [1, 0, 1.5],
  [0, 3, 38], [1, 3, 36.5],
  [0, 2, 4.1, true], [1, 2, 3.9],
  [0, 15, 7.5], [1, 15, 7.8],
  [0, 6, 11], [0, 8, 14],
  [1, 12, 4.8], [1, 14, 1.1],
];

// [name, company, formula, strength, form, cost, price, minStock, [[batchNo, expiresInDays, qty]]]
const MEDICINES = [
  ["Panadol", "GSK", "Paracetamol", "500mg", "Tablet", 1.6, 2.5, 200, [["PN2401", 420, 600], ["PN2312", 45, 120]]],
  ["Panadol Extra", "GSK", "Paracetamol + Caffeine", "500mg/65mg", "Tablet", 3.2, 4.5, 100, [["PX2405", 510, 300]]],
  ["Brufen", "Abbott", "Ibuprofen", "400mg", "Tablet", 4.1, 6, 100, [["BR2402", 300, 250]]],
  ["Augmentin", "GSK", "Amoxicillin + Clavulanic Acid", "625mg", "Tablet", 38, 52, 60, [["AG2404", 380, 140]]],
  ["Amoxil", "GSK", "Amoxicillin", "250mg/5ml", "Suspension", 95, 130, 15, [["AM2403", 70, 12]]],
  ["Flagyl", "Sanofi", "Metronidazole", "400mg", "Tablet", 2.4, 3.6, 100, [["FL2310", -12, 40], ["FL2406", 460, 220]]],
  ["Risek", "Getz Pharma", "Omeprazole", "20mg", "Capsule", 11, 16, 80, [["RS2405", 540, 180]]],
  ["Glucophage", "Merck", "Metformin", "500mg", "Tablet", 3.5, 5.2, 150, [["GL2404", 610, 90]]],
  ["Lipiget", "Getz Pharma", "Atorvastatin", "10mg", "Tablet", 14, 21, 60, [["LP2405", 400, 160]]],
  ["Ventolin Inhaler", "GSK", "Salbutamol", "100mcg", "Inhaler", 310, 420, 10, [["VT2402", 260, 18]]],
  ["Calpol", "GSK", "Paracetamol", "120mg/5ml", "Syrup", 85, 115, 20, [["CP2311", 25, 30]]],
  ["Softin", "Hilton Pharma", "Loratadine", "10mg", "Tablet", 9, 13, 50, [["SF2404", 365, 0]]],
  ["Ponstan", "Pfizer", "Mefenamic Acid", "250mg", "Capsule", 4.8, 7, 80, [["PS2403", 330, 210]]],
  ["Septran DS", "GSK", "Sulfamethoxazole + Trimethoprim", "800mg/160mg", "Tablet", 6.5, 9.5, 60, [["SP2402", 15, 70]]],
  ["Disprin", "Reckitt", "Aspirin", "300mg", "Tablet", 1.1, 1.8, 150, [["DS2405", 700, 500]]],
  ["Arinac", "Abbott", "Ibuprofen + Pseudoephedrine", "200mg/30mg", "Tablet", 7.5, 11, 60, [["AR2404", 290, 45]]],
  ["Ceftriaxone", "Searle", "Ceftriaxone Sodium", "1g", "Injection", 210, 290, 20, [["CF2405", 480, 35]]],
  ["Gaviscon", "Reckitt", "Sodium Alginate + Sodium Bicarbonate", "120ml", "Suspension", 230, 310, 10, [["GV2404", 200, 24]]],
];

const PATIENTS = [
  ["Ahmed Raza", "0300-1234567", "MR-1001"],
  ["Fatima Khan", "0321-7654321", "MR-1002"],
  ["Usman Ali", "0333-4455667", ""],
  ["Ayesha Siddiqui", "0345-9988776", "MR-1004"],
  ["Bilal Hussain", "0312-3344556", ""],
];

// Sales over the last weeks:
// [daysAgo, hour, patientIndex | null, doctorIndex | null, [[medicineIndex, qty]]]
// doctorIndex 0 = Dr. Kamran Malik, 1 = Dr. Hina Javed (whose prescription it was).
const SALES = [
  [6, 10, 0, null, [[0, 20], [6, 14]]],
  [5, 12, null, null, [[2, 10]]],
  [5, 17, 1, 0, [[3, 14], [10, 1]]],
  [4, 11, 2, 1, [[7, 60]]],
  [3, 15, null, null, [[14, 30], [0, 10]]],
  [2, 9, 3, 0, [[8, 30], [12, 10]]],
  [1, 13, 4, null, [[9, 1], [1, 20]]],
  [1, 18, null, 1, [[5, 21]]],
  [0, 9, 0, 0, [[13, 10], [6, 14]]],
  [0, 10, null, null, [[0, 12]]],
];

// Last month, on fixed days, so each doctor has sales to make a purchase request from:
// [dayOfMonth, hour, patientIndex | null, doctorIndex, [[medicineIndex, qty]]]
const LAST_MONTH_SALES = [
  [4, 11, 1, 0, [[3, 14], [0, 10]]],
  [9, 16, null, 1, [[7, 30]]],
  [15, 10, 3, 0, [[6, 14], [12, 10]]],
  [21, 12, 0, 1, [[2, 10], [13, 6]]],
  [26, 17, 4, 0, [[8, 20], [0, 10]]],
];

const day = (days) => format(addDays(new Date(), days), "yyyy-MM-dd");
const at = (daysAgo, hour) => setMinutes(setHours(subDays(new Date(), daysAgo), hour), 15);
const lastMonthAt = (dayOfMonth, hour) => setMinutes(setHours(setDate(subMonths(new Date(), 1), dayOfMonth), hour), 15);
const lastMonth = format(subMonths(new Date(), 1), "yyyy-MM");

async function seedDatabase({ reset = false, log = console.log } = {}) {
  if (reset) {
    await mongoose.connection.db.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  } else if (await User.exists({})) {
    throw new Error("The database already has data. Run with --reset to wipe it and seed again.");
  }

  const users = [];
  for (const u of USERS) users.push(await User.create({ ...u, password: await bcrypt.hash(u.password, 10) }));
  // Day-to-day pharmacy work in the sample history is done by the pharmacist.
  const [, pharmacist, doctor, doctor2, vendor, vendor2] = users;
  const doctors = [doctor, doctor2];
  const by = { _id: pharmacist._id, name: pharmacist.name };
  const receivedAt = subDays(new Date(), 30);

  const medicines = [];
  for (const [name, company, formula, strength, dosageForm, cost, price, minStock, batches] of MEDICINES) {
    const m = await Medicine.create({
      name,
      company,
      formula,
      strength,
      dosageForm,
      purchaseCost: cost,
      salePrice: price,
      minStock,
      key: Medicine.keyFor(name, company, strength),
      batches: batches.map(([batchNo, days, quantity]) => ({
        batchNo,
        expiryDate: day(days),
        quantity,
        purchaseCost: cost,
        receivedAt,
      })),
      priceHistory: [{ changedAt: receivedAt, changedBy: pharmacist.name, purchaseCost: cost, salePrice: price }],
    });
    await StockMovement.insertMany(
      m.batches.map((b) => ({ at: receivedAt, medicineId: m._id, batchNo: b.batchNo, change: b.quantity, reason: "opening", by })),
    );
    medicines.push(m);
  }

  const patients = [];
  for (const [i, [name, phone, identifier]] of PATIENTS.entries())
    patients.push(
      await Patient.create({ name, phone, phoneDigits: phone.replace(/\D/g, ""), identifier, createdAt: subDays(new Date(), 20 - i) }),
    );

  const sales = [];
  for (const [dayOfMonth, hour, p, d, items] of LAST_MONTH_SALES)
    sales.push(await createSale({
      patientId: p === null ? null : patients[p]._id,
      doctorId: doctors[d]._id,
      items: items.map(([i, quantity]) => ({ medicineId: medicines[i]._id.toString(), quantity })),
      by,
      at: lastMonthAt(dayOfMonth, hour),
    }));
  for (const [daysAgo, hour, p, d, items] of SALES)
    sales.push(await createSale({
      patientId: p === null ? null : patients[p]._id,
      doctorId: d === null ? null : doctors[d]._id,
      items: items.map(([i, quantity]) => ({ medicineId: medicines[i]._id.toString(), quantity })),
      by,
      at: at(daysAgo, hour),
    }));

  // A purchase request made from Dr. Kamran's sales last month, already ordered.
  // Dr. Hina has none yet.
  const qty = new Map();
  for (const [, , , d, items] of LAST_MONTH_SALES)
    if (d === 0) for (const [i, q] of items) qty.set(i, (qty.get(i) ?? 0) + q);
  const poItems = [...qty].map(([i, quantity]) => ({
    medicineId: medicines[i]._id,
    medicineName: medicines[i].name,
    company: medicines[i].company,
    formula: medicines[i].formula,
    strength: medicines[i].strength,
    dosageForm: medicines[i].dosageForm,
    soldQty: quantity,
    quantity,
  }));
  poItems.sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));
  const { from: lmFrom, to: lmTo } = monthRange(lastMonth);
  await PurchaseRequest.create({
    requestNo: `PR-${pad(await nextSeq("purchaseRequest"), 4)}`,
    source: "staff",
    createdAt: at(2, 17),
    doctor: userRef(doctor),
    period: { from: lmFrom, to: lmTo },
    items: poItems,
    note: "Restock after last month",
    status: "ordered",
    vendor: userRef(vendor),
    // The old bill sent with it: each line at the medicine's purchase cost.
    orderBill: {
      items: poItems.map((l) => {
        const unitPrice = medicines.find((m) => m._id.equals(l.medicineId)).purchaseCost;
        return { medicineId: l.medicineId, medicineName: l.medicineName, quantity: l.quantity, unitPrice, amount: Math.round(unitPrice * l.quantity * 100) / 100 };
      }),
      total: Math.round(poItems.reduce((s, l) => s + medicines.find((m) => m._id.equals(l.medicineId)).purchaseCost * l.quantity, 0) * 100) / 100,
      at: at(1, 10),
      by,
    },
    createdBy: by,
    history: [
      { status: "pending", at: at(2, 17), by },
      { status: "ordered", at: at(1, 10), by },
    ],
  });

  const vendorsList = [vendor, vendor2];
  await VendorPrice.insertMany(
    VENDOR_PRICES.map(([v, i, price, isDefault]) => ({ vendorId: vendorsList[v]._id, medicineId: medicines[i]._id, price, isDefault: !!isDefault, updatedBy: by })),
  );

  log(`Seeded ${users.length} users, ${medicines.length} medicines, ${patients.length} patients, ${sales.length} sales (${LAST_MONTH_SALES.length} last month on doctors' prescriptions), 1 purchase request.`);
  log("Sign in: admin@pharmacy.com / admin123 (admin), pharmacist@pharmacy.com / pharma123 (pharmacist), doctor@pharmacy.com / doctor123 (doctor), vendor@pharmacy.com / vendor123 and zenith@pharmacy.com / vendor123 (vendors)");
}

module.exports = { seedDatabase };
