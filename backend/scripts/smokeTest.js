// npm run smoke — end-to-end check of the API's business rules.
// Starts throwaway in-memory MongoDB servers (a replica set, so with
// transactions, and a standalone one, without), seeds each, starts the API
// and runs every check over HTTP. Touches no real database.
process.env.TZ = process.env.APP_TZ || "Asia/Karachi";
process.env.JWT_SECRET = process.env.JWT_SECRET || "smoke-test-secret";

const mongoose = require("mongoose");
const { MongoMemoryReplSet, MongoMemoryServer } = require("mongodb-memory-server");
const { connectDb, hasTransactions } = require("../configs/db");
require("../models");
const { createApp } = require("../app");
const { seedDatabase } = require("../data/seed");

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"} ${msg}`);
  if (!cond) failures += 1;
};

async function runChecks(base) {
  const call = async (path, method = "GET", body, token) => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { "x-auth-token": token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...(await res.json()) };
  };
  const login = async (email, password) => (await call("auth/login", "POST", { email, password })).data.token;

  const admin = await login("admin@pharmacy.com", "admin123");
  const doc = await login("doctor@pharmacy.com", "doctor123");
  const doc2 = await login("hina@pharmacy.com", "doctor123");
  ok((await call("auth/login", "POST", { email: "admin@pharmacy.com", password: "x" })).status === 401, "bad password rejected");
  ok((await call("medicines")).status === 401, "no token rejected");

  const dash = (await call("dashboard/summary", "GET", null, admin)).data;
  ok(
    dash.salesCount >= 2 && dash.lowStock.length > 0 && dash.expired.length > 0 && dash.nearExpiry.length > 0 && dash.orderedRequests === 1 && dash.pendingRequests === 0,
    `dashboard: ${dash.salesCount} sales today, ${dash.lowStock.length} low, ${dash.expired.length} expired, ${dash.nearExpiry.length} near expiry, ${dash.orderedRequests} ordered request`,
  );
  ok((await call("dashboard/summary", "GET", null, doc)).status === 403, "doctor blocked from dashboard");
  ok((await call("medicines", "POST", {}, doc)).status === 403, "doctor cannot edit inventory");
  ok((await call("sales", "POST", { items: [] }, doc)).status === 403, "doctor cannot make sales");

  const meds = (await call("medicines?search=paracetamol&field=formula", "GET", null, doc)).data;
  ok(meds.length === 3 && meds.every((m) => m.purchaseCost === 0 && typeof m.id === "string"), "formula search finds 3, costs hidden from doctor");
  const flagyl = (await call("medicines?search=flagyl", "GET", null, admin)).data[0];
  ok(flagyl.expiredQty === 40 && flagyl.availableQty === 199, `expired batch not counted as available (${flagyl.availableQty})`);

  const over = await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 200 }], clientRequestId: "a" }, admin);
  ok(over.status === 409, `cannot sell more than available: ${over.message}`);

  const stock = async (id) => (await call(`medicines/${id}`, "GET", null, admin)).data.availableQty;
  const before = await stock(flagyl.id);
  const s1 = (await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 5 }], clientRequestId: "dup1" }, admin)).data;
  const s2 = (await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 5 }], clientRequestId: "dup1" }, admin)).data;
  const after = await stock(flagyl.id);
  ok(s1.id === s2.id && before - after === 5, "duplicate submit recorded once, stock -5");
  ok(s1.items[0].batches[0].batchNo === "FL2406", "sold from the non-expired batch");
  const inv = (await call(`sales/${s1.id}`, "GET", null, admin)).data;
  ok(inv.costTotal === 12 && inv.profit === 6 && inv.margin === 33.3 && !inv.costEstimated, "invoice cost 12, profit 6, margin 33.3%");
  ok(inv.items[0].company === "Sanofi" && inv.items[0].unitCost === 2.4 && inv.items[0].batches[0].purchaseCost === 2.4, "sale line keeps company and batch cost");
  const day = inv.createdAt.slice(0, 10);
  const bm = (await call(`sales/by-medicine?from=${day}&to=${day}&search=flagyl`, "GET", null, admin)).data;
  const fl = bm.rows.find((r) => r.medicineName === "Flagyl");
  ok(bm.rows.length === 1 && fl.company === "Sanofi" && fl.quantity >= 5 && fl.profit === Math.round((fl.saleTotal - fl.costTotal) * 100) / 100 && bm.totals.quantity === fl.quantity, "medicine sales: one row per medicine with cost and profit");
  ok((await call("sales/by-medicine", "GET", null, doc)).status === 403, "doctor cannot see medicine sales");

  // Two sales racing for the last units: exactly one may succeed.
  const ventolin = (await call("medicines?search=ventolin", "GET", null, admin)).data[0];
  const race = await Promise.all(
    [1, 2].map((n) => call("sales", "POST", { items: [{ medicineId: ventolin.id, quantity: ventolin.availableQty }], clientRequestId: `race${n}` }, admin)),
  );
  ok(race.filter((r) => r.success).length === 1 && (await stock(ventolin.id)) === 0, "concurrent sales cannot oversell");

  const m = (await call(`medicines/${flagyl.id}`, "GET", null, admin)).data;
  await call(`medicines/${flagyl.id}`, "PUT", { ...m, salePrice: 99 }, admin);
  const old = (await call(`sales/${s1.id}`, "GET", null, admin)).data;
  ok(old.items[0].unitPrice === 3.6 && old.grandTotal === 18, "old invoice keeps its price after a price change");
  const mv = (await call(`medicines/${flagyl.id}/movements`, "GET", null, admin)).data;
  ok(mv.some((x) => x.refId === s1.id && x.change === -5), "deduction traceable to its invoice");

  const rec = (await call(`medicines/${flagyl.id}/receive`, "POST", { batchNo: "NEW1", expiryDate: "2030-01-01", quantity: 50 }, admin)).data;
  ok(rec.availableQty === after + 50, "receiving stock increases available");
  ok((await call(`medicines/${flagyl.id}/receive`, "POST", { batchNo: "X", expiryDate: "2020-01-01", quantity: 5 }, admin)).status === 422, "expired batch cannot be received");

  const pat = (await call("patients", "POST", { name: "Test Patient", phone: "0300-0000000" }, doc)).data;
  ok((await call("patients", "POST", { name: "test patient", phone: "03000000000" }, doc)).status === 409, "duplicate patient blocked");
  const doctors = (await call("users/doctors", "GET", null, admin)).data;
  const kamran = doctors.find((d) => d.email === "doctor@pharmacy.com");
  const hina = doctors.find((d) => d.email === "hina@pharmacy.com");
  ok(doctors.length === 2 && !!kamran && !!hina, "staff can list the doctors");
  ok((await call("users/doctors", "GET", null, doc)).status === 403, "doctor cannot list doctors");
  ok((await call("orders", "GET", null, doc)).status === 404, "doctor orders are gone");

  // A sale on Dr. Kamran's prescription, for a named patient.
  const stockBefore = await stock(flagyl.id);
  const rx = await call("sales", "POST", { patientId: pat.id, doctorId: kamran.id, items: [{ medicineId: flagyl.id, quantity: 7 }], clientRequestId: "rx1" }, admin);
  ok(rx.success && rx.data.doctor?.id === kamran.id && rx.data.patient?.id === pat.id, `sale linked to the doctor and patient (${rx.data.invoiceNo})`);
  ok((await stock(flagyl.id)) === stockBefore - 7, "prescription sale deducts stock");
  ok((await call("sales", "POST", { doctorId: pat.id, items: [{ medicineId: flagyl.id, quantity: 1 }] }, admin)).status === 404, "unknown doctor rejected");
  ok((await call(`sales?doctorId=${kamran.id}`, "GET", null, admin)).data.some((x) => x.id === rx.data.id), "general sales list shows it, filterable by doctor");
  ok((await call(`sales/${rx.data.id}`, "GET", null, doc)).status === 403, "doctor cannot open invoices (they show the patient)");

  const t = new Date().toLocaleDateString("en-CA");
  const range = "from=2000-01-01&to=" + t;
  const recK = (await call(`doctor-records?${range}`, "GET", null, doc)).data;
  const flagRow = recK.summary.find((r) => r.medicineId === flagyl.id);
  ok(recK.doctor.id === kamran.id && flagRow?.quantity === 7 && flagRow.formula === "Metronidazole" && flagRow.company === "Sanofi", "doctor record lists the medicine with company and formula");
  ok(!JSON.stringify(recK).includes(pat.name) && !JSON.stringify(recK).includes("Ahmed Raza") && recK.lines.every((l) => l.lineTotal === undefined), "doctor record has no patient names or amounts");
  ok((await call(`doctor-records?${range}&doctorId=${hina.id}`, "GET", null, doc)).data.doctor.id === kamran.id, "a doctor only ever gets their own record");
  const recH = (await call(`doctor-records?${range}&doctorId=${hina.id}`, "GET", null, admin)).data;
  ok(recH.doctor.id === hina.id && !recH.summary.some((r) => r.medicineId === flagyl.id && r.quantity === 7), "staff pick a doctor; records stay separate");
  const recAll = (await call(`doctor-records?${range}`, "GET", null, admin)).data;
  ok(recAll.doctor === null && recAll.salesCount >= recK.salesCount + recH.salesCount - 0 && recAll.lines.every((l) => l.doctor), "all doctors together for staff");
  ok((await call("doctor-records?from=2026-12-10&to=2026-12-01", "GET", null, admin)).status === 422, "bad date range rejected");

  // Purchase requests: staff open a doctor, look at their sales, and save a request.
  const list = (await call("purchase-requests/doctors", "GET", null, admin)).data;
  const lK = list.find((x) => x.doctor.id === kamran.id);
  const lH = list.find((x) => x.doctor.id === hina.id);
  ok(list.length === 2 && lK.lastMonth.units === 78 && lK.openRequests === 1 && lH.openRequests === 0 && lH.lastMonth.units === 46, "doctor list with last month's sales and open requests");
  ok((await call("purchase-requests/doctors", "GET", null, doc)).status === 403, "doctors cannot see the doctor list");
  ok((await call("purchase-orders", "GET", null, admin)).status === 404, "purchase orders are gone");

  const lastMonth = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 15).toLocaleDateString("en-CA").slice(0, 7);
  const lmTo = new Date(new Date().getFullYear(), new Date().getMonth(), 0).toLocaleDateString("en-CA");
  const lmH = (await call(`doctor-records?from=${lastMonth}-01&to=${lmTo}&doctorId=${hina.id}`, "GET", null, admin)).data;
  ok(lmH.summary.length === 3 && new Set(lmH.summary.map((r) => r.medicineId)).size === 3 && lmH.lines.length === 3, "one row per medicine with its total");
  const prBody = {
    doctorId: hina.id,
    from: lmH.from,
    to: lmH.to,
    items: lmH.summary.map((r) => ({ medicineId: r.medicineId, quantity: r.quantity + 5, soldQty: r.quantity })),
    note: "restock",
    clientRequestId: "pr1",
  };
  const pr1 = await call("purchase-requests", "POST", prBody, admin);
  const pr1b = await call("purchase-requests", "POST", prBody, admin);
  ok(pr1.success && pr1.data.status === "pending" && pr1.data.doctor.id === hina.id && pr1b.data.id === pr1.data.id, `purchase request ${pr1.data.requestNo} saved once`);
  ok(pr1.data.items.every((i) => i.quantity === i.soldQty + 5) && pr1.data.period.from === lmH.from, "keeps sold and order quantities and the period");
  ok((await stock(flagyl.id)) === stockBefore - 7, "a purchase request does not change stock");
  ok((await call("purchase-requests", "POST", { ...prBody, clientRequestId: "pr2", items: [{ medicineId: flagyl.id, quantity: 0 }] }, admin)).status === 422, "quantity must be positive");
  ok((await call("purchase-requests", "POST", { ...prBody, clientRequestId: "pr3", doctorId: pat.id }, admin)).status === 404, "unknown doctor rejected");
  ok((await call("purchase-requests", "POST", { ...prBody, clientRequestId: "pr4" }, doc)).status === 403, "doctors cannot create purchase requests");

  const mineList = (await call("purchase-requests", "GET", null, doc)).data;
  ok(mineList.length === 1 && mineList.every((r) => r.doctor.id === kamran.id), "doctor sees only their own requests");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, doc)).status === 403, "doctor cannot open another doctor's request");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, doc2)).success, "the doctor it belongs to can open it");
  ok((await call(`purchase-requests?doctorId=${hina.id}`, "GET", null, admin)).data.length === 1, "staff filter requests by doctor");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received" }, admin)).status === 409, "cannot receive before ordering");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "ordered" }, doc2)).status === 403, "doctors cannot change status");
  await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "ordered" }, admin);
  const got = await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received" }, admin);
  ok(got.data.status === "received" && got.data.history.length === 3, "pending -> ordered -> received, with history");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "cancelled" }, admin)).status === 409, "received request cannot be cancelled");

  const hist = (await call(`patients/${pat.id}/history`, "GET", null, admin)).data;
  ok(hist.sales.length === 1 && hist.sales[0].doctor.id === kamran.id, "patient history shows the sale and its doctor");
  const dash2 = (await call("dashboard/summary", "GET", null, admin)).data;
  ok(dash2.orderedRequests === 1 && dash2.pendingRequests === 0, "dashboard counts open purchase requests");

  // --- Roles and user management ---
  const pharma = await login("pharmacist@pharmacy.com", "pharma123");
  ok((await call("dashboard/summary", "GET", null, pharma)).status === 200, "pharmacist can open the dashboard");
  const pSale = await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "ph1" }, pharma);
  ok(pSale.status === 200 && pSale.data.soldBy?.name === "Sana Pharmacist", "pharmacist can make a sale");
  ok((await call("medicines?search=flagyl", "GET", null, pharma)).data[0].purchaseCost > 0, "pharmacist sees costs");
  ok((await call("users", "GET", null, pharma)).status === 403, "pharmacist cannot open user management");
  ok((await call("users", "GET", null, doc)).status === 403, "doctor cannot open user management");

  const users = (await call("users", "GET", null, admin)).data;
  ok(users.length === 4 && users.every((u) => u.password === undefined), "admin lists users, no password hashes");
  ok((await call("users?role=doctor", "GET", null, admin)).data.length === 2, "filter users by role");
  ok((await call("users", "POST", { name: "X", email: "doctor@pharmacy.com", role: "doctor", password: "secret1" }, admin)).status === 409, "duplicate email rejected");
  ok((await call("users", "POST", { name: "X", email: "x@pharmacy.com", role: "doctor", password: "123" }, admin)).status === 422, "short password rejected");
  ok((await call("users", "POST", { name: "X", email: "x@pharmacy.com", role: "boss", password: "secret1" }, admin)).status === 422, "unknown role rejected");
  const nu = await call("users", "POST", { name: "Dr. New", email: "New@Pharmacy.com", role: "doctor", password: "secret1" }, admin);
  ok(nu.status === 200 && nu.data.email === "new@pharmacy.com" && nu.data.createdBy === "Pharmacy Admin", "admin adds a doctor");
  let newTok = await login("new@pharmacy.com", "secret1");
  ok((await call("purchase-requests", "GET", null, newTok)).status === 200, "new doctor can sign in");

  await call(`users/${nu.data.id}`, "PUT", { name: "Dr. New", email: "new@pharmacy.com", role: "pharmacist" }, admin);
  ok((await call("purchase-requests", "GET", null, newTok)).status === 401, "role change signs the user out");
  newTok = await login("new@pharmacy.com", "secret1");
  ok((await call("sales", "GET", null, newTok)).status === 200, "after role change the user has pharmacist access");

  await call(`users/${nu.data.id}/password`, "PUT", { password: "another1" }, admin);
  ok((await call("sales", "GET", null, newTok)).status === 401, "password reset signs the user out");
  ok((await call("auth/login", "POST", { email: "new@pharmacy.com", password: "secret1" })).status === 401, "old password no longer works");
  newTok = await login("new@pharmacy.com", "another1");

  await call(`users/${nu.data.id}`, "PUT", { name: "Dr. New", email: "new@pharmacy.com", isActive: false }, admin);
  ok((await call("sales", "GET", null, newTok)).status === 401, "disabling signs the user out");
  ok((await call("auth/login", "POST", { email: "new@pharmacy.com", password: "another1" })).status === 403, "disabled user cannot sign in");

  const me = users.find((u) => u.email === "admin@pharmacy.com");
  ok((await call(`users/${me.id}`, "PUT", { name: me.name, email: me.email, isActive: false }, admin)).status === 422, "admin cannot disable themselves");
  ok((await call(`users/${me.id}`, "PUT", { name: me.name, email: me.email, role: "doctor" }, admin)).status === 422, "admin cannot change their own role");

  await call("auth/logout", "POST", {}, doc2);
  ok((await call("purchase-requests", "GET", null, doc2)).status === 401, "token stops working after logout");
}

async function runAgainst(label, server) {
  console.log(`\n=== ${label} ===`);
  await connectDb(server.getUri("pharmacy_smoke"));
  console.log(`transactions: ${hasTransactions()}`);
  await seedDatabase({ reset: true, log: () => {} });
  const http = createApp().listen(0);
  const base = `http://127.0.0.1:${http.address().port}/api/`;
  try {
    await runChecks(base);
  } finally {
    http.close();
    await mongoose.disconnect();
    await server.stop();
  }
}

(async () => {
  await runAgainst("replica set", await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } }));
  await runAgainst("standalone", await MongoMemoryServer.create());
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
