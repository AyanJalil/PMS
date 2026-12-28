// npm run demo:add  -> add sample history to a database that is already in use.
//
// Unlike `npm run seed`, this deletes nothing. It saves a JSON backup of every
// collection to .backups/, then adds a few medicines and patients, restocks
// what the sample sales will use, records sales for last month and the start
// of this month (most on a doctor's prescription) plus a few today, and makes
// purchase requests from the doctors' sales. It runs once per database; if a
// run stops after the sales, the next one only adds the purchase requests.
require("dotenv").config();
process.env.TZ = process.env.APP_TZ || "Asia/Karachi";

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { addDays, endOfMonth, format, setHours, setMinutes, startOfMonth, subMonths } = require("date-fns");
const { connectDb } = require("../configs/db");
require("../models");
const Counter = require("../models/Counter");
const Medicine = require("../models/Medicine");
const Patient = require("../models/Patient");
const PurchaseRequest = require("../models/PurchaseRequest");
const Sale = require("../models/Sale");
const StockMovement = require("../models/StockMovement");
const User = require("../models/User");
const { nextSeq, pad } = require("../helpers/counters");
const { addToBatch, createSale, userRef } = require("../helpers/stock");

const MARKER = "demoData";

// [name, company, formula, strength, form, cost, price, minStock]
const NEW_MEDICINES = [
  ["Nexum", "Getz Pharma", "Esomeprazole", "40mg", "Capsule", 18, 26, 60],
  ["Ciproxin", "Bayer", "Ciprofloxacin", "500mg", "Tablet", 22, 32, 50],
  ["Telfast", "Sanofi", "Fexofenadine", "120mg", "Tablet", 15, 22, 40],
  ["Surbex Z", "Abbott", "Multivitamin + Zinc", "", "Tablet", 12, 17, 60],
  ["Rigix", "Pharmevo", "Cetirizine", "10mg", "Tablet", 4, 6, 80],
];

const NEW_PATIENTS = [
  ["Hamza Tariq", "0301-2223344", "MR-1006"],
  ["Sadia Noor", "0322-5566778", ""],
  ["Imran Qureshi", "0335-1112233", "MR-1008"],
  ["Zainab Malik", "0346-7788990", ""],
  ["Ali Haider", "0313-4567890", "MR-1010"],
];

// Small fixed-seed generator, so every database gets the same history.
let seed = 20261128;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

const LOOSE = ["Tablet", "Capsule"];
const qtyFor = (m) => (LOOSE.includes(m.dosageForm) ? pick([10, 10, 14, 20, 20, 30]) : between(1, 3));

async function backup() {
  const dir = path.join(__dirname, "..", ".backups", format(new Date(), "yyyyMMdd-HHmmss"));
  fs.mkdirSync(dir, { recursive: true });
  const { EJSON } = mongoose.mongo.BSON;
  for (const c of await mongoose.connection.db.listCollections().toArray()) {
    const docs = await mongoose.connection.db.collection(c.name).find().toArray();
    fs.writeFileSync(path.join(dir, `${c.name}.json`), EJSON.stringify(docs, null, 1, { relaxed: false }));
  }
  return dir;
}

async function main() {
  if (await Counter.exists({ _id: MARKER })) {
    console.log("Demo data was already added to this database. Nothing to do.");
    return;
  }
  const staff = (await User.find({ role: { $in: ["pharmacist", "admin"] }, isActive: true }).lean());
  const doctors = await User.find({ role: "doctor", isActive: true }).sort({ name: 1 }).lean();
  if (!staff.length || !doctors.length) throw new Error("Needs at least one active staff user and one active doctor.");

  const dir = await backup();
  console.log(`Backup saved to ${dir}`);

  const now = new Date();
  const lmStart = startOfMonth(subMonths(now, 1));
  const batchNo = `DM${format(addDays(lmStart, -3), "yyMM")}`;
  const salesDone = await Medicine.exists({ "batches.batchNo": batchNo });
  const made = salesDone ? 0 : await addSales({ staff, doctors, now, lmStart, batchNo });
  if (salesDone) console.log("Sample sales were added by an earlier run; adding the purchase requests only.");
  const requests = await addRequests({ staff, doctors, now, lmStart });

  await Counter.create({ _id: MARKER, seq: 1 });
  console.log(`Added ${made} sales and ${requests.length} purchase requests:`);
  for (const x of requests) console.log(`  ${x}`);
  console.log(`Stock movements: ${await StockMovement.countDocuments()} in all. Nothing was deleted.`);
}

async function addSales({ staff, doctors, now, lmStart, batchNo }) {
  // Medicines and patients that are not there yet.
  let addedMeds = 0;
  for (const [name, company, formula, strength, dosageForm, cost, price, minStock] of NEW_MEDICINES) {
    const key = Medicine.keyFor(name, company, strength);
    if (await Medicine.exists({ key })) continue;
    await Medicine.create({
      name, company, formula, strength, dosageForm, purchaseCost: cost, salePrice: price, minStock, key,
      batches: [],
      priceHistory: [{ changedAt: subMonths(new Date(), 2), changedBy: staff[0].name, purchaseCost: cost, salePrice: price }],
    });
    addedMeds += 1;
  }
  let addedPatients = 0;
  for (const [name, phone, identifier] of NEW_PATIENTS) {
    const phoneDigits = phone.replace(/\D/g, "");
    if (await Patient.exists({ phoneDigits })) continue;
    await Patient.create({ name, phone, phoneDigits, identifier, createdAt: subMonths(new Date(), 1) });
    addedPatients += 1;
  }

  const meds = await Medicine.find().lean();
  const patients = await Patient.find().lean();

  console.log(`Added ${addedMeds} medicines and ${addedPatients} patients.`);

  // Plan the sales: last month, the 1st-15th of this month, and today.
  const days = [];
  for (let d = lmStart; d <= endOfMonth(lmStart); d = addDays(d, 1)) days.push({ d, n: between(1, 2) });
  for (let i = 0; i < 15 && i < now.getDate() - 1; i++) days.push({ d: addDays(startOfMonth(now), i), n: between(0, 2) });
  days.push({ d: now, n: 4, today: true });

  const plan = [];
  for (const { d, n, today } of days) {
    const hours = Array.from({ length: n }, () => (today ? between(9, Math.max(9, now.getHours() - 1)) : between(9, 20))).sort((a, b) => a - b);
    for (const h of hours) {
      const lines = new Map();
      for (let k = between(1, 3); k > 0; k--) {
        const m = pick(meds);
        lines.set(m._id.toString(), qtyFor(m));
      }
      const withDoctor = rand() < 0.65;
      plan.push({
        at: setMinutes(setHours(d, h), between(0, 59)),
        doctor: withDoctor ? pick(doctors) : null,
        patient: rand() < 0.5 ? pick(patients) : null,
        by: pick(staff),
        items: [...lines].map(([medicineId, quantity]) => ({ medicineId, quantity })),
      });
    }
  }

  // Restock exactly what the plan sells, received before it starts, so stock
  // ends where it is now and the sample sales never run short.
  const need = new Map();
  for (const s of plan) for (const it of s.items) need.set(it.medicineId, (need.get(it.medicineId) ?? 0) + it.quantity);
  const receivedAt = addDays(lmStart, -3);
  const expiry = format(addDays(now, 420), "yyyy-MM-dd");
  for (const [id, quantity] of need) {
    const m = await Medicine.findById(id);
    const mv = addToBatch(m, { batchNo, expiryDate: expiry, quantity, purchaseCost: m.purchaseCost }, staff[0], "receipt");
    m.batches[m.batches.length - 1].receivedAt = receivedAt;
    mv.at = receivedAt;
    mv.note = "Sample stock for demo sales";
    await m.save();
    await mv.save();
  }

  let made = 0;
  for (const s of plan) {
    await createSale({
      patientId: s.patient?._id ?? null,
      doctorId: s.doctor?._id ?? null,
      items: s.items,
      by: s.by,
      at: s.at,
    });
    made += 1;
  }
  return made;
}

// Request numbers carry on after the highest one in use.
async function syncRequestCounter() {
  const nos = await PurchaseRequest.find({}, { requestNo: 1 }).lean();
  const max = Math.max(0, ...nos.map((p) => Number(/^PR-(\d+)$/.exec(p.requestNo ?? "")?.[1] ?? 0)));
  await Counter.updateOne({ _id: "purchaseRequest" }, { $max: { seq: max } }, { upsert: true });
}

async function addRequests({ staff, doctors, now, lmStart }) {
  await syncRequestCounter();

  // Purchase requests from the doctors' sales last month and this month so far.
  const requests = [];
  const ranges = [
    { from: lmStart, to: endOfMonth(lmStart) },
    { from: startOfMonth(now), to: addDays(startOfMonth(now), 14) },
  ];
  const statuses = [["received", "pending"], ["ordered"]];
  for (const [ri, range] of ranges.entries())
    for (const [di, doctor] of doctors.entries()) {
      const status = statuses[ri][di];
      if (!status) continue;
      const sales = await Sale.find({ "doctor._id": doctor._id, createdAt: { $gte: range.from, $lte: setHours(range.to, 23) } }).lean();
      const rows = new Map();
      for (const sale of sales)
        for (const l of sale.items) {
          const r = rows.get(l.medicineId.toString()) ?? { ...l, soldQty: 0 };
          r.soldQty += l.quantity;
          rows.set(l.medicineId.toString(), r);
        }
      if (!rows.size) continue;
      const items = [...rows.values()]
        .map((r) => ({
          medicineId: r.medicineId, medicineName: r.medicineName, company: r.company, formula: r.formula,
          strength: r.strength, dosageForm: r.dosageForm, soldQty: r.soldQty,
          quantity: Math.ceil(r.soldQty / 10) * 10,
        }))
        .sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));
      const createdAt = addDays(range.to, 1);
      const by = userRef(staff[0]);
      const history = [{ status: "pending", at: createdAt, by }];
      if (status !== "pending") history.push({ status: "ordered", at: addDays(createdAt, 1), by });
      if (status === "received") history.push({ status: "received", at: addDays(createdAt, 4), by });
      const pr = await PurchaseRequest.create({
        requestNo: `PR-${pad(await nextSeq("purchaseRequest"), 4)}`,
        createdAt,
        doctor: userRef(doctor),
        period: { from: format(range.from, "yyyy-MM-dd"), to: format(range.to, "yyyy-MM-dd") },
        items,
        note: "Sample request",
        status,
        createdBy: by,
        history,
      });
      requests.push(`${pr.requestNo} ${doctor.name} (${status})`);
    }
  return requests;
}

(async () => {
  await connectDb();
  await main();
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
