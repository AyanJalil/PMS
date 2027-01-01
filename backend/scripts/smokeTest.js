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

  // Sales happen inside a shift: the pharmacist starts one, picking morning or evening.
  ok((await call("sales", "POST", { items: [] }, admin)).status === 409, "no sale before a shift is started");
  const shiftTok = await login("pharmacist@pharmacy.com", "pharma123");
  ok((await call("drawer/open", "POST", { openingCash: 0 }, shiftTok)).status === 422, "starting a shift needs morning or evening");
  const sh0 = await call("drawer/open", "POST", { shift: "morning", openingCash: 0 }, shiftTok);
  ok(sh0.success && sh0.data.shift === "morning" && sh0.data.openedBy.name === "Sana Pharmacist", "pharmacist starts the morning shift");
  ok((await call("medicines")).status === 401, "no token rejected");

  const dash = (await call("dashboard/summary", "GET", null, admin)).data;
  ok(
    dash.salesCount >= 2 && dash.lowStock.length > 0 && dash.expired.length > 0 && dash.nearExpiry.length > 0 && dash.orderedRequests === 1 && dash.pendingRequests === 0,
    `dashboard: ${dash.salesCount} sales today, ${dash.lowStock.length} low, ${dash.expired.length} expired, ${dash.nearExpiry.length} near expiry, ${dash.orderedRequests} ordered request`,
  );
  ok((await call("dashboard/summary", "GET", null, doc)).status === 403, "doctor blocked from dashboard");

{
  const DQ = (u) => call(u, "GET", null, admin);
  const td = new Date(); const ymd = (d) => d.toISOString().slice(0, 10);
  const loc = (n) => { const d = new Date(td); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const t0 = loc(0);
  const d1 = (await DQ(`dashboard/summary?from=${t0}&to=${t0}`)).data;
  const wk = (await DQ(`dashboard/summary?from=${loc(6)}&to=${t0}`)).data;
  const q3 = (await DQ(`dashboard/summary?from=${loc(90)}&to=${t0}`)).data;
  const yr = (await DQ(`dashboard/summary?from=${loc(400)}&to=${t0}`)).data;
  const swapped = (await DQ(`dashboard/summary?from=${t0}&to=${loc(6)}`)).data;
  ok(d1.days === 1 && d1.trendUnit === 'day' && d1.trend.length === 7 && d1.last7Days.length === 7, 'dashboard: one day keeps the 7-day chart');
  ok(wk.days === 7 && wk.salesCount >= d1.salesCount && wk.trend.length === 7 && Math.abs(wk.trend.reduce((s, x) => s + x.total, 0) - (wk.salesTotal - wk.returnsTotal)) < 0.02, 'dashboard: last week totals match its chart');
  ok(q3.days === 91 && q3.trendUnit === 'week' && q3.trend.length === 13 && q3.trend[12].to === t0 && q3.salesCount >= wk.salesCount, 'dashboard: 3 months by week');
  ok(yr.trendUnit === 'month' && yr.trend.length >= 13 && yr.trend[yr.trend.length - 1].to === t0, 'dashboard: long range by month, ends today');
  ok(swapped.from === loc(6) && swapped.to === t0, 'dashboard: from/to swapped back');
  ok((await call(`dashboard/summary?from=${loc(800)}&to=${t0}`, "GET", null, admin)).status === 422, 'dashboard: more than two years rejected');
  ok((await call('dashboard/summary?from=bad', "GET", null, admin)).status === 422, 'dashboard: bad date rejected');
}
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
  const nextNo = (await call("sales/next-number", "GET", null, admin)).data.invoiceNo;
  const s1 = (await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 5 }], clientRequestId: "dup1" }, admin)).data;
  ok(/^INV-\d{4}$/.test(s1.invoiceNo) && s1.invoiceNo === nextNo, `short invoice number, as previewed (${s1.invoiceNo})`);
  ok((await call("sales/next-number", "GET", null, doc)).status === 403, "doctor cannot see the next invoice number");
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
  // A doctor can request too, but only in their own name (doctorId in the body is ignored).
  const prDoc = await call("purchase-requests", "POST", { ...prBody, clientRequestId: "pr4" }, doc);
  ok(prDoc.success && prDoc.data.doctor.id === kamran.id && prDoc.data.createdBy.name === kamran.name && prDoc.data.status === "pending", "doctor creates a purchase request in their own name");
  ok((await call(`purchase-requests/${prDoc.data.id}/status`, "PUT", { status: "cancelled" }, doc)).status === 403, "doctor cannot change the status of their own request");

  const mineList = (await call("purchase-requests", "GET", null, doc)).data;
  ok(mineList.length === 2 && mineList.every((r) => r.doctor.id === kamran.id), "doctor sees only their own requests");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, doc)).status === 403, "doctor cannot open another doctor's request");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, doc2)).success, "the doctor it belongs to can open it");
  ok((await call(`purchase-requests?doctorId=${hina.id}`, "GET", null, admin)).data.length === 1, "staff filter requests by doctor");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received" }, admin)).status === 409, "cannot receive before ordering");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "ordered" }, doc2)).status === 403, "doctors cannot change status");
  // Ordering sends it to one vendor; the vendor sees only their orders, without doctor or sales details.
  const vendorTok = await login("vendor@pharmacy.com", "vendor123");
  const vendorUser = (await call("users?role=vendor", "GET", null, admin)).data[0];
  ok(vendorUser && vendorUser.name === "Medi Supplies Co.", "vendor account exists");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "ordered" }, admin)).status === 422, "ordering needs a vendor");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "ordered", vendorId: hina.id }, admin)).status === 404, "a doctor is not a vendor");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, vendorTok)).status === 403, "vendor cannot open a request not sent to them");
  const ord = await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "ordered", vendorId: vendorUser.id }, admin);
  ok(ord.success && ord.data.vendor.name === "Medi Supplies Co.", "admin orders it from the vendor");
  const vList = (await call("purchase-requests", "GET", null, vendorTok)).data;
  ok(vList.length === 2 && vList.every((r) => r.vendor.id === vendorUser.id && r.doctor === undefined && r.period === undefined && r.items.every((l) => l.soldQty === undefined)), "vendor lists only their orders, no doctor or sales details");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received" }, vendorTok)).status === 403, "vendor cannot mark received");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "dispatched" }, doc2)).status === 403, "doctor cannot mark dispatched");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "accepted" }, admin)).status === 403, "only the vendor accepts an order");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "dispatched", bill: [] }, vendorTok)).status === 409, "vendor must accept before dispatching");
  const acc = await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "accepted" }, vendorTok);
  ok(acc.success && acc.data.status === "accepted" && acc.data.doctor === undefined, "vendor accepts the order");
  const vOne = (await call(`purchase-requests/${pr1.data.id}`, "GET", null, vendorTok)).data;
  ok(vOne.items.every((l) => typeof l.lastPrice === "number"), "vendor sees the last price paid as a starting point");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received" }, admin)).status === 409, "cannot receive before the vendor dispatches");
  const billIn = pr1.data.items.map((l, i) => ({ medicineId: l.medicineId, unitPrice: 10 + i }));
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "dispatched", bill: billIn.slice(1) }, vendorTok)).status === 422, "bill needs a price for every medicine");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "dispatched", bill: billIn.map((l, i) => (i ? l : { ...l, unitPrice: 0 })) }, vendorTok)).status === 422, "bill price must be more than 0");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "dispatched", bill: [...billIn, { medicineId: pat.id, unitPrice: 1 }] }, vendorTok)).status === 422, "bill line not on the order rejected");
  const disp = await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "dispatched", bill: billIn }, vendorTok);
  const billTotal = pr1.data.items.reduce((s, l, i) => s + l.quantity * (10 + i), 0);
  ok(disp.success && disp.data.status === "dispatched" && disp.data.bill.total === billTotal && disp.data.bill.items.length === pr1.data.items.length, `vendor dispatches with a bill of Rs ${billTotal}`);
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "dispatched", bill: billIn }, vendorTok)).status === 409, "cannot dispatch twice");
  ok((await call(`purchase-requests?vendorId=${vendorUser.id}`, "GET", null, admin)).data.length === 2, "admin filters requests by vendor");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, doc2)).data.bill === undefined, "doctor does not see the vendor's bill");
  ok(ord.data.orderBill?.items.length === pr1.data.items.length && ord.data.orderBill.items.every((l) => l.unitPrice > 0) && (await call(`purchase-requests/${pr1.data.id}`, "GET", null, doc2)).data.orderBill === undefined, "old bill written when a doctor's request is ordered; the doctor does not see it");
  // Receiving: the bill's prices become the purchase cost; payment paid or pending.
  const rxMed = pr1.data.items[0].medicineId;
  const medBefore = (await call(`medicines/${rxMed}`, "GET", null, admin)).data;
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: [{ medicineId: flagyl.id === rxMed ? pat.id : flagyl.id, salePrice: 1 }] }, admin)).status >= 404, "price for a medicine not on the request rejected");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: [{ medicineId: rxMed, salePrice: -1 }] }, admin)).status === 422, "negative price rejected");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, admin)).data.status === "dispatched", "rejected prices change nothing");
  const newSale = medBefore.salePrice + 2;
  // Every medicine whose cost changed on the bill needs a new sale price.
  const lineMeds = await Promise.all(pr1.data.items.map(async (l) => (await call(`medicines/${l.medicineId}`, "GET", null, admin)).data));
  const salesIn = lineMeds.map((m, i) => ({ medicineId: m.id, salePrice: i === 0 ? newSale : m.salePrice + 1 }));
  const noSale = await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: salesIn.slice(1), paid: false }, admin);
  ok(noSale.status === 422 && noSale.message.includes(medBefore.name), `cost changed without a new sale price rejected (${noSale.message})`);
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: [{ ...salesIn[0], salePrice: medBefore.salePrice }, ...salesIn.slice(1)], paid: false }, admin)).status === 422, "the old sale price is not a new one");
  // Receiving puts the lines into the stock: each needs an expiry date.
  const prices1 = [{ ...salesIn[0], purchaseCost: 999 }, ...salesIn.slice(1)];
  const stockIn = pr1.data.items.map((l, i) => ({ medicineId: l.medicineId, expiryDate: "2030-06-30", ...(i === 0 ? { batchNo: "VB-1" } : {}) }));
  const noStock = await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: prices1, paid: false }, admin);
  ok(noStock.status === 422 && noStock.message.includes("expiry"), `receiving needs the expiry dates (${noStock.message})`);
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: prices1, stock: stockIn.slice(1), paid: false }, admin)).status === 422, "every bill line needs its expiry date");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: prices1, stock: stockIn.map((x, i) => (i ? x : { ...x, expiryDate: "2020-01-01" })), paid: false }, admin)).status === 422, "an expired batch cannot be received");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, admin)).data.status === "dispatched", "rejected stock changes nothing");
  const qtyBefore = Object.fromEntries(lineMeds.map((m) => [m.id, m.availableQty]));
  const stockUnits = medBefore.batches.filter((b) => b.quantity > 0).reduce((n, b) => n + b.quantity, 0);
  const got = await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "received", prices: prices1, stock: stockIn, updateStock: true, paid: false }, admin);
  const medAfter = (await call(`medicines/${rxMed}`, "GET", null, admin)).data;
  const after1 = await Promise.all(pr1.data.items.map(async (l) => (await call(`medicines/${l.medicineId}`, "GET", null, admin)).data));
  ok(got.success && after1.every((m, i) => m.availableQty === qtyBefore[m.id] + pr1.data.items[i].quantity), `received quantities are added to the stock (${got.message})`);
  ok(medAfter.batches.some((b) => b.batchNo === "VB-1" && b.expiryDate === "2030-06-30" && b.quantity === pr1.data.items[0].quantity && b.purchaseCost === 10) && after1[1].batches.some((b) => b.batchNo === got.data.requestNo), "each line becomes a batch at the bill price; the batch number defaults to the order number");
  ok(got.data.stockReceived.length === pr1.data.items.length && (await call(`medicines/${rxMed}/movements`, "GET", null, admin)).data[0].refNo === got.data.requestNo, "the order keeps what went into the stock; the ledger points at it");
  ok((await call(`purchase-requests/${pr1.data.id}/stock`, "POST", { stock: stockIn }, admin)).status === 409, "an order cannot be added to the stock twice");
  ok(medAfter.purchaseCost === 10 && medAfter.salePrice === newSale && medAfter.priceHistory.at(-1).salePrice === newSale, "receiving sets the bill price as purchase cost and the new sale price");
  ok(medAfter.batches.filter((b) => b.quantity > 0).every((b) => b.purchaseCost === 10) && got.data.priceUpdates[0].stockUpdated === stockUnits && got.data.priceUpdates[0].oldSalePrice === medBefore.salePrice, "stock on the shelf takes the new cost; change kept on the request");
  ok(got.data.status === "received" && got.data.history.length === 5 && got.data.payment.status === "pending" && got.data.source === "staff", "pending -> ordered -> accepted -> dispatched -> received, payment pending");
  ok((await call(`purchase-requests?source=staff&payment=pending`, "GET", null, admin)).data.some((r) => r.id === pr1.data.id), "admin lists vendor orders with payment pending");
  ok((await call(`purchase-requests/${pr1.data.id}/payment`, "PUT", { paid: true }, vendorTok)).status === 403, "vendor cannot mark the bill paid");
  const paid = await call(`purchase-requests/${pr1.data.id}/payment`, "PUT", { paid: true }, admin);
  ok(paid.success && paid.data.payment.status === "paid" && paid.data.payment.paidBy.name, "admin marks the bill paid later");
  ok((await call(`purchase-requests/${pr1.data.id}/payment`, "PUT", { paid: true }, admin)).status === 409, "bill cannot be paid twice");
  ok((await call(`purchase-requests/${pr1.data.id}`, "GET", null, vendorTok)).data.payment.status === "paid", "vendor sees the bill was paid");
  ok((await call(`purchase-requests/${pr1.data.id}/status`, "PUT", { status: "cancelled" }, admin)).status === 409, "received request cannot be cancelled");
  // The admin's own order: picked medicines plus a new one, straight to the vendor.
  const flNow = (await call(`medicines/${flagyl.id}`, "GET", null, admin)).data;
  const newMed = { name: "Zyrtec", company: "GSK", formula: "Cetirizine", strength: "10mg", dosageForm: "Tablet" };
  const mBody = { vendorId: vendorUser.id, items: [{ medicineId: flagyl.id, quantity: 30 }, { newMedicine: newMed, quantity: 50 }], note: "by hand", clientRequestId: "man1" };
  ok((await call("purchase-requests", "POST", { ...mBody, vendorId: undefined, clientRequestId: "man0" }, admin)).status === 422, "an order by hand needs a vendor");
  ok((await call("purchase-requests", "POST", { ...mBody, items: [{ newMedicine: { name: flNow.name, company: flNow.company, formula: "x", strength: flNow.strength }, quantity: 1 }], clientRequestId: "man2" }, admin)).status === 409, "a 'new' medicine already in the inventory is rejected");
  ok((await call("purchase-requests", "POST", { ...mBody, items: [{ newMedicine: { ...newMed, formula: "" }, quantity: 5 }], clientRequestId: "man3" }, admin)).status === 422, "a new medicine needs its formula");
  ok((await call("purchase-requests", "POST", { ...mBody, clientRequestId: "man4" }, doc)).data?.vendor === undefined, "a doctor cannot make an order by hand (it becomes their own request)");
  const man = await call("purchase-requests", "POST", mBody, admin);
  const manAgain = await call("purchase-requests", "POST", mBody, admin);
  const newLine = man.data?.items.find((l) => l.newMedicine);
  ok(man.success && man.data.status === "ordered" && man.data.vendor.id === vendorUser.id && !man.data.doctor && man.data.source === "staff" && manAgain.data.id === man.data.id, `admin sends an order by hand straight to the vendor (${man.message})`);
  ok(newLine && newLine.medicineName === "Zyrtec" && (await call(`medicines/${newLine.medicineId}`, "GET", null, admin)).status === 404, "the new medicine is not in the inventory yet");
  ok((await call("purchase-requests?source=staff", "GET", null, admin)).data.some((r) => r.id === man.data.id) && !(await call("purchase-requests", "GET", null, doc)).data.some((r) => r.id === man.data.id), "it shows with vendor orders, never to doctors");
  const MP = `purchase-requests/${man.data.id}/status`;
  ok((await call(MP, "PUT", { status: "accepted" }, vendorTok)).success, "vendor accepts the order by hand");
  const manV = (await call(`purchase-requests/${man.data.id}`, "GET", null, vendorTok)).data;
  ok(manV.items.find((l) => l.newMedicine).lastPrice === 0, "a new medicine has no last price");
  ok((await call(MP, "PUT", { status: "dispatched", bill: [{ medicineId: flagyl.id, unitPrice: flNow.purchaseCost }, { medicineId: newLine.medicineId, unitPrice: 8 }] }, vendorTok)).success, "vendor bills it");
  const noNew = await call(MP, "PUT", { status: "received", prices: [], paid: true }, admin);
  ok(noNew.status === 422 && noNew.message.includes("Zyrtec"), `a new medicine needs a sale price when received (${noNew.message})`);
  const manStock = [{ medicineId: flagyl.id, expiryDate: "2031-01-31" }, { medicineId: newLine.medicineId, expiryDate: "2031-01-31", quantity: 45 }];
  const manGot = await call(MP, "PUT", { status: "received", prices: [{ medicineId: newLine.medicineId, salePrice: 12 }], stock: manStock, paid: true }, admin);
  const zyr = (await call(`medicines/${newLine.medicineId}`, "GET", null, admin)).data;
  ok(manGot.success && manGot.data.payment.status === "paid" && manGot.data.priceUpdates.some((p) => p.added && p.salePrice === 12), "received: the new medicine is added, noted on the order");
  ok(zyr && zyr.name === "Zyrtec" && zyr.purchaseCost === 8 && zyr.salePrice === 12 && zyr.formula === "Cetirizine" && zyr.availableQty === 45, "new medicine in the inventory with the bill cost, its sale price and the quantity received (45 of 50)");
  ok((await call(`medicines/${flagyl.id}`, "GET", null, admin)).data.salePrice === flNow.salePrice, "a medicine whose cost did not change keeps its sale price");
  // An order received before receiving added stock can be added once later.
  await mongoose.connection.db.collection("purchaserequests").updateOne({ requestNo: manGot.data.requestNo }, { $unset: { stockReceived: "", stockReceivedAt: "" } });
  const zyrQ = zyr.availableQty;
  ok((await call(`purchase-requests/${man.data.id}/stock`, "POST", { stock: manStock }, vendorTok)).status === 403, "a vendor cannot add an order to the stock");
  ok((await call(`purchase-requests/${prDoc.data.id}/stock`, "POST", { stock: manStock }, admin)).status === 409, "a doctor's request has no stock to add");
  const late = await call(`purchase-requests/${man.data.id}/stock`, "POST", { stock: manStock }, admin);
  ok(late.success && late.data.stockReceived.length === 2 && (await call(`medicines/${newLine.medicineId}`, "GET", null, admin)).data.availableQty === zyrQ + 45, `an older received order is added to the stock later (${late.message})`);
  ok((await call(`purchase-requests/${man.data.id}/stock`, "POST", { stock: manStock }, admin)).status === 409, "and only once");

  const hist = (await call(`patients/${pat.id}/history`, "GET", null, admin)).data;
  ok(hist.sales.length === 1 && hist.sales[0].doctor.id === kamran.id, "patient history shows the sale and its doctor");
  const dash2 = (await call("dashboard/summary", "GET", null, admin)).data;
  ok(dash2.orderedRequests === 1 && dash2.pendingRequests === 1, "dashboard counts open purchase requests (the doctor's own one is pending)");
  // A doctor's own request stays with the admin: approve, then receive; no vendor or bill.
  ok((await call("purchase-requests?source=doctor", "GET", null, admin)).data.every((r) => r.source === "doctor") && (await call("purchase-requests?source=doctor", "GET", null, admin)).data.some((r) => r.id === prDoc.data.id), "admin lists doctors' requests apart from vendor orders");
  ok(!(await call("purchase-requests?source=staff", "GET", null, admin)).data.some((r) => r.id === prDoc.data.id), "vendor orders leave out doctors' requests");
  ok((await call(`purchase-requests/${prDoc.data.id}/status`, "PUT", { status: "ordered", vendorId: vendorUser.id }, admin)).status === 409, "a doctor's request cannot be sent to a vendor");
  ok((await call(`purchase-requests/${prDoc.data.id}/status`, "PUT", { status: "approved" }, doc)).status === 403, "doctor cannot approve their own request");
  const appr = await call(`purchase-requests/${prDoc.data.id}/status`, "PUT", { status: "approved" }, admin);
  ok(appr.success && appr.data.status === "approved", "admin approves the doctor's request");
  const recD = await call(`purchase-requests/${prDoc.data.id}/status`, "PUT", { status: "received", paid: true }, admin);
  ok(recD.success && recD.data.status === "received" && !recD.data.payment && !recD.data.bill, "doctor's request received without bill or payment");
  ok((await call(`purchase-requests/${prDoc.data.id}/payment`, "PUT", { paid: true }, admin)).status === 409, "a doctor's request has no bill to pay");

  // --- Roles and user management ---
  const pharma = await login("pharmacist@pharmacy.com", "pharma123");
  ok((await call("dashboard/summary", "GET", null, pharma)).status === 200, "pharmacist can open the dashboard");
  const pSale = await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "ph1" }, pharma);
  ok(pSale.status === 200 && pSale.data.soldBy?.name === "Sana Pharmacist", "pharmacist can make a sale");
  ok((await call("medicines?search=flagyl", "GET", null, pharma)).data[0].purchaseCost > 0, "pharmacist sees costs");
  ok((await call("users", "GET", null, pharma)).status === 403, "pharmacist cannot open user management");
  ok((await call("purchase-requests/doctors", "GET", null, pharma)).status === 403, "pharmacist cannot open purchase requests");
  ok((await call("purchase-requests", "GET", null, pharma)).status === 403, "pharmacist cannot list purchase requests");
  ok((await call("doctor-records?doctorId=" + kamran.id, "GET", null, pharma)).status === 403, "pharmacist cannot open doctor sales");
  ok((await call("users", "GET", null, doc)).status === 403, "doctor cannot open user management");

  // --- Returns ---
  const recBefore = (await call(`doctor-records?${range}`, "GET", null, doc)).data;
  const flBefore = recBefore.summary.find((r) => r.medicineId === flagyl.id).quantity;
  const rs = (await call("sales", "POST", { doctorId: kamran.id, items: [{ medicineId: flagyl.id, quantity: 4 }], clientRequestId: "rs1" }, pharma)).data;
  const beforeRet = await stock(flagyl.id);
  const r1 = await call(`sales/${rs.id}/returns`, "POST", { items: [{ medicineId: flagyl.id, quantity: 3 }], reason: "Not needed", clientRequestId: "ret1" }, pharma);
  const r1b = await call(`sales/${rs.id}/returns`, "POST", { items: [{ medicineId: flagyl.id, quantity: 3 }], clientRequestId: "ret1" }, pharma);
  ok(r1.success && r1.data.returns.length === 1 && /^RET-\d{4}$/.test(r1.data.returns[0].returnNo), `return saved (${r1.message})`);
  ok(r1b.success && r1b.data.returns.length === 1 && (await stock(flagyl.id)) === beforeRet + 3, "duplicate return submit recorded once, stock +3");
  const line = r1.data.items[0];
  ok(line.returnedQty === 3 && r1.data.returnedTotal === Math.round(3 * line.unitPrice * 100) / 100 && r1.data.returns[0].refund === r1.data.returnedTotal, "refund is the price on the invoice");
  const r1a = (await call(`sales/${rs.id}`, "GET", null, admin)).data;
  ok(r1a.netTotal === Math.round((rs.grandTotal - r1a.returnedTotal) * 100) / 100 && r1a.profit === Math.round((r1a.netTotal - (r1a.costTotal - r1a.returnedCost)) * 100) / 100, "invoice profit counts only what was kept");
  // A pharmacist sees what was sold and paid, never the cost or profit.
  const noCost = (x) => x.profit === undefined && x.costTotal === undefined && x.returnedCost === undefined && x.items.every((l) => l.unitCost === undefined && l.costTotal === undefined && l.profit === undefined && (l.batches ?? []).every((b) => b.purchaseCost === undefined)) && x.returns.every((r) => r.cost === undefined && r.items.every((i) => i.cost === undefined));
  ok(noCost(r1.data) && noCost((await call(`sales/${rs.id}`, "GET", null, pharma)).data) && r1.data.netTotal === r1a.netTotal, "pharmacist: invoices and returns without cost or profit");
  ok(r1a.costTotal > 0 && r1a.items[0].unitCost > 0, "admin still gets cost and profit");
  // My Sales: soldBy=me is the signed-in user's own sales.
  const mine = (await call("sales?soldBy=me", "GET", null, pharma)).data;
  const everyone = (await call("sales", "GET", null, admin)).data;
  const pharmaId = (await call("auth/me", "GET", null, pharma)).data.id;
  ok(mine.length > 0 && mine.every((x) => x.soldBy.id === pharmaId) && mine.length === everyone.filter((x) => x.soldBy.id === pharmaId).length && mine.every(noCost), `pharmacist: My Sales lists only their own sales (${mine.length} of ${everyone.length})`);
  ok((await call("sales?soldBy=me", "GET", null, admin)).data.every((x) => x.soldBy.id !== pharmaId), "soldBy=me is whoever asks");
  ok((await call("sales?soldBy=nope", "GET", null, admin)).status === 422, "soldBy must be me or a user id");
  ok((await call(`sales/${rs.id}/returns`, "POST", { items: [{ medicineId: flagyl.id, quantity: 2 }], clientRequestId: "ret2" }, pharma)).status === 409, "cannot return more than is left on the invoice");
  ok((await call(`sales/${rs.id}/returns`, "POST", { items: [{ medicineId: ventolin.id, quantity: 1 }], clientRequestId: "ret3" }, pharma)).status === 422, "medicine not on the invoice rejected");
  ok((await call(`sales/${rs.id}/returns`, "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "ret4" }, doc)).status === 403, "doctor cannot record returns");
  const retMv = (await call(`medicines/${flagyl.id}/movements`, "GET", null, admin)).data;
  ok(retMv.some((x) => x.reason === "return" && x.change === 3 && x.refNo === r1.data.returns[0].returnNo), "returned stock traceable to the return");
  const recAfter = (await call(`doctor-records?${range}`, "GET", null, doc)).data;
  ok(recAfter.summary.find((r) => r.medicineId === flagyl.id).quantity === flBefore + 1, "doctor record counts the sale net of the return");
  const bmR = (await call(`sales/by-medicine?from=${t}&to=${t}&search=flagyl`, "GET", null, admin)).data;
  const bmAll = (await call(`sales?from=${t}&to=${t}`, "GET", null, admin)).data;
  const keptToday = bmAll.reduce((n, x) => n + x.items.filter((l) => l.medicineId === flagyl.id).reduce((k, l) => k + l.quantity - l.returnedQty, 0), 0);
  ok(bmR.rows[0].quantity === keptToday, "medicine sales count units net of returns");
  const dashR = (await call("dashboard/summary", "GET", null, admin)).data;
  ok(dashR.returnsCount >= 1 && dashR.returnsTotal >= r1.data.returnedTotal, `dashboard shows today's refunds (${dashR.returnsTotal})`);
  // Two returns racing for the last unit: exactly one may succeed.
  const raceR = await Promise.all(
    [1, 2].map((n) => call(`sales/${rs.id}/returns`, "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: `rr${n}` }, pharma)),
  );
  const full = (await call(`sales/${rs.id}`, "GET", null, admin)).data;
  ok(raceR.filter((r) => r.success).length === 1 && full.items[0].returnedQty === 4 && full.netTotal === 0, "concurrent returns cannot give back more than was sold");
  ok((await call(`sales/${rs.id}/returns`, "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "ret5" }, pharma)).status === 409, "fully returned line cannot be returned again");

  // --- Closing the shift, then the cash drawer of the next one ---
  const cur = (await call("drawer", "GET", null, pharma)).data;
  const closing = await call("drawer/close", "POST", { countedCash: cur.summary.expectedCash }, pharma);
  ok(closing.success && closing.data.status === "closed" && closing.data.difference === 0 && closing.data.shift === "morning", "pharmacist closes the morning shift (cash matches)");
  ok((await call("drawer", "GET", null, pharma)).data === null && (await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }] }, pharma)).status === 409, "after the closing, no sale until the next shift starts");
  ok((await call("drawer/moves", "POST", { type: "in", amount: 10, clientRequestId: "dm0" }, pharma)).status === 409, "cash moves need an open drawer");
  ok((await call("drawer/open", "POST", { shift: "evening", openingCash: -5 }, pharma)).status === 422, "negative opening cash rejected");
  ok((await call("drawer", "GET", null, doc)).status === 403, "doctor cannot see the drawer");
  const opens = await Promise.all([1, 2].map(() => call("drawer/open", "POST", { shift: "evening", openingCash: 1000 }, pharma)));
  ok(opens.filter((r) => r.success).length === 1, "only one drawer can be open");
  const flStock = await stock(flagyl.id);
  ok((await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], cashReceived: 1, clientRequestId: "cash0" }, pharma)).status === 422 && (await stock(flagyl.id)) === flStock, "cash less than the total rejected, stock unchanged");
  const cs = (await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 2 }], cashReceived: 500, clientRequestId: "cash1" }, pharma)).data;
  ok(cs.payment.cash === 500 && cs.payment.change === Math.round((500 - cs.grandTotal) * 100) / 100, `sale keeps cash and change (${cs.payment.change})`);
  ok(cs.payment.method === "cash", "sale is cash by default");
  ok((await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], paymentMethod: "cheque", clientRequestId: "pm0" }, pharma)).status === 422, "unknown payment method rejected");
  const jz = (await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 3 }], paymentMethod: "jazzcash", paymentRef: " TX123 ", cashReceived: 1, clientRequestId: "pm1" }, pharma)).data;
  ok(jz.payment.method === "jazzcash" && jz.payment.reference === "TX123" && jz.payment.cash === undefined, "JazzCash sale keeps its transaction no., no cash or change");
  const byJz = (await call(`sales?from=2000-01-01&to=2100-01-01&paymentMethod=jazzcash`, "GET", null, admin)).data;
  const byCash = (await call(`sales?from=2000-01-01&to=2100-01-01&paymentMethod=cash`, "GET", null, admin)).data;
  ok(byJz.length === 1 && byJz[0].id === jz.id && byCash.some((x) => x.id === cs.id) && !byCash.some((x) => x.id === jz.id) && byCash.length > 2, "sales list filters by payment method (older sales count as cash)");
  const cr = (await call(`sales/${cs.id}/returns`, "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "cashret" }, pharma)).data;
  const refund = cr.returns[0].refund;
  ok((await call("drawer/moves", "POST", { type: "out", amount: 50, clientRequestId: "dm1" }, pharma)).status === 422, "cash out needs a reason");
  ok((await call("drawer/moves", "POST", { type: "out", amount: 999999, note: "x", clientRequestId: "dm2" }, pharma)).status === 409, "cannot take out more than is in the drawer");
  await call("drawer/moves", "POST", { type: "out", amount: 100, note: "Tea and milk", clientRequestId: "dm3" }, pharma);
  await call("drawer/moves", "POST", { type: "out", amount: 100, note: "Tea and milk", clientRequestId: "dm3" }, pharma);
  await call("drawer/moves", "POST", { type: "in", amount: 50, note: "Change float", clientRequestId: "dm4" }, pharma);
  const dw = (await call("drawer", "GET", null, admin)).data;
  ok(dw.summary.salesCount === 2 && dw.summary.salesTotal === Math.round((cs.grandTotal + jz.grandTotal) * 100) / 100 && dw.summary.cashSalesTotal === cs.grandTotal && dw.summary.byMethod.jazzcash === jz.grandTotal && dw.summary.refundsTotal === refund, "drawer counts the sales (cash and JazzCash) and refunds since it opened");
  ok(dw.summary.cashOut === 100 && dw.summary.cashIn === 50 && dw.summary.expectedCash === Math.round((1000 + cs.grandTotal - refund + 50 - 100) * 100) / 100, `expected cash = opening + cash sales only - refunds + in - out (${dw.summary.expectedCash})`);
  const closed = (await call("drawer/close", "POST", { countedCash: dw.summary.expectedCash - 10, note: "Short 10" }, pharma)).data;
  ok(closed.status === "closed" && closed.difference === -10 && closed.summary.expectedCash === dw.summary.expectedCash, "closing saves the count and the difference (short 10)");
  ok((await call("drawer", "GET", null, pharma)).data === null && (await call("drawer/close", "POST", { countedCash: 0 }, pharma)).status === 409, "closed drawer cannot be closed again");
  ok((await call("drawer/history", "GET", null, admin)).data[0].id === closed.id, "drawer history lists the session");

  const users = (await call("users", "GET", null, admin)).data;

  ok(users.length === 6 && users.every((u) => u.password === undefined), "admin lists users, no password hashes");
  ok((await call("users?role=doctor", "GET", null, admin)).data.length === 2, "filter users by role");
  // Vendors list: each vendor with their orders, matching the purchase requests.
  const vendorsList = await call("users/vendors", "GET", null, admin);
  const vRow = vendorsList.data.find((v) => v.id === vendorUser.id);
  const vPrs = (await call(`purchase-requests?vendorId=${vendorUser.id}`, "GET", null, admin)).data.filter((p) => p.status !== "cancelled");
  const vGot = vPrs.filter((p) => p.status === "received");
  const r2 = (n) => Math.round(n * 100) / 100;
  ok(vendorsList.status === 200 && vendorsList.data.every((v) => v.role === "vendor" && v.password === undefined), "vendors list has only vendors, no password hashes");
  ok(vRow && vRow.orders === vPrs.length && vRow.received === vGot.length && vRow.open === vPrs.filter((p) => ["ordered", "accepted", "dispatched"].includes(p.status)).length, `vendor order counts match their orders (${vRow?.orders})`);
  ok(vRow && vRow.billed === r2(vGot.reduce((t, p) => t + (p.bill?.total ?? 0), 0)) && vRow.unpaid === r2(vGot.filter((p) => p.payment?.status !== "paid").reduce((t, p) => t + (p.bill?.total ?? 0), 0)), `vendor billed and unpaid match (${vRow?.billed} / ${vRow?.unpaid})`);
  ok((await call("users/vendors?search=zzzz", "GET", null, admin)).data.length === 0, "vendors search");
  ok((await call("users/vendors", "GET", null, pharma)).status === 403, "pharmacist cannot list vendors");
  ok((await call("users", "POST", { name: "X", email: "doctor@pharmacy.com", role: "doctor", password: "secret1" }, admin)).status === 409, "duplicate email rejected");
  ok((await call("users", "POST", { name: "X", email: "x@pharmacy.com", role: "doctor", password: "123" }, admin)).status === 422, "short password rejected");
  ok((await call("users", "POST", { name: "X", email: "x@pharmacy.com", role: "boss", password: "secret1" }, admin)).status === 422, "unknown role rejected");
  const nu = await call("users", "POST", { name: "Dr. New", email: "New@Pharmacy.com", role: "doctor", password: "secret1" }, admin);
  ok(nu.status === 200 && nu.data.email === "new@pharmacy.com" && nu.data.createdBy === "Pharmacy Admin", "admin adds a doctor");
  let newTok = await login("new@pharmacy.com", "secret1");
  ok((await call("purchase-requests", "GET", null, newTok)).status === 200, "new doctor can sign in");

  ok((await call(`users/${nu.data.id}`, "PUT", { name: "Dr. New", email: "new@pharmacy.com", role: "pharmacist" }, admin)).status === 422, "a user's role cannot be changed");
  ok((await call(`users/${nu.data.id}`, "PUT", { name: "Dr. New", email: "other@pharmacy.com" }, admin)).status === 422, "a user's email cannot be changed");
  const renamed = await call(`users/${nu.data.id}`, "PUT", { name: "Dr. Renamed", email: "NEW@pharmacy.com", role: "doctor" }, admin);
  ok(renamed.success && renamed.data.name === "Dr. Renamed" && renamed.data.role === "doctor" && renamed.data.email === "new@pharmacy.com", "the name can still be changed (same email and role sent back)");
  ok((await call("purchase-requests", "GET", null, newTok)).status === 200, "renaming does not sign the user out");

  await call(`users/${nu.data.id}/password`, "PUT", { password: "another1" }, admin);
  ok((await call("sales", "GET", null, newTok)).status === 401, "password reset signs the user out");
  ok((await call("auth/login", "POST", { email: "new@pharmacy.com", password: "secret1" })).status === 401, "old password no longer works");
  newTok = await login("new@pharmacy.com", "another1");

  await call(`users/${nu.data.id}`, "PUT", { name: "Dr. New", email: "new@pharmacy.com", isActive: false }, admin);
  ok((await call("sales", "GET", null, newTok)).status === 401, "disabling signs the user out");
  ok((await call("auth/login", "POST", { email: "new@pharmacy.com", password: "another1" })).status === 403, "disabled user cannot sign in");

  const me = users.find((u) => u.email === "admin@pharmacy.com");
  ok((await call(`users/${me.id}`, "PUT", { name: me.name, email: me.email, isActive: false }, admin)).status === 422, "admin cannot disable themselves");
  ok((await call(`users/${me.id}`, "PUT", { name: me.name, email: me.email, role: "doctor" }, admin)).status === 422, "admin cannot change their own role either");

  // --- Another pharmacist cannot work, or start a shift, until the open one is closed ---
  await call("drawer/open", "POST", { shift: "evening", openingCash: 500 }, pharma);
  await call("users", "POST", { name: "Ali Pharmacist", email: "ali@pharmacy.com", role: "pharmacist", password: "secret1" }, admin);
  const ali = await login("ali@pharmacy.com", "secret1");
  const blocked = await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "ali1" }, ali);
  ok(blocked.status === 409 && blocked.message.includes("Sana Pharmacist"), `other pharmacist cannot sell in someone else's shift: ${blocked.message}`);
  ok((await call("drawer/open", "POST", { shift: "morning", openingCash: 0 }, ali)).status === 409, "next shift cannot start before the open one is closed");
  ok((await call("drawer/close", "POST", { countedCash: 0 }, ali)).status === 409, "only the pharmacist on the shift (or an admin) closes it");
  const byAdmin = await call("drawer/close", "POST", { countedCash: 500 }, admin);
  ok(byAdmin.success && byAdmin.data.closedBy.name === "Pharmacy Admin", "admin can close a shift left open");
  ok((await call("drawer/open", "POST", { shift: "morning", openingCash: 500 }, ali)).success, "the next pharmacist starts their shift after the closing");
  ok((await call("drawer/history?from=2000-01-01&to=2100-01-01", "GET", null, admin)).data.filter((x) => x.status === "closed").length === 3, "every closing is kept as a shift record");

  // --- Bill counter and cash counter: bills wait for the cash counter, which takes the payment ---
  {
    const sana = pharma;
    const stockOf = async (id) => (await call(`medicines/${id}`, "GET", null, admin)).data.availableQty;
    const bsh = await call("drawer/open", "POST", { shift: "morning", counter: "bill", openingCash: 900 }, sana);
    ok(bsh.success && bsh.data.counter === "bill" && bsh.data.openingCash === 0, "counters: a bill counter opens next to the cash counter, with no drawer");
    ok((await call("drawer/open", "POST", { shift: "morning", counter: "bill" }, sana)).status === 409, "counters: one open shift per pharmacist");
    ok((await call("drawer/open", "POST", { shift: "morning", counter: "till" }, sana)).status === 422, "counters: unknown counter rejected");
    ok((await call("drawer", "GET", null, sana)).data?.id === bsh.data.id && (await call("drawer", "GET", null, ali)).data?.counter === "cash", "counters: each pharmacist gets their own shift");
    ok((await call("drawer/open", "GET", null, admin)).data.length === 2, "counters: the open list has the cash and the bill counter");
    const sold = await call("sales", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "bc-sale" }, sana);
    ok(sold.status === 409 && sold.message.includes("bill counter"), `counters: the bill counter cannot take payment: ${sold.message}`);
    ok((await call("drawer/moves", "POST", { type: "in", amount: 10, clientRequestId: "bc-dm" }, sana)).status === 409, "counters: the bill counter has no cash in / out");
    ok((await call("sales/" + "x/returns", "POST", { items: [] }, sana)).status === 409, "counters: the bill counter takes no returns");
    ok((await call("bills", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "ali-bill" }, ali)).status === 409, "counters: the cash counter does not send bills");
    ok((await call("bills", "POST", { items: [], clientRequestId: "bc0" }, sana)).status === 422, "bills: an empty bill rejected");
    ok((await call("bills", "POST", { items: [{ medicineId: flagyl.id, quantity: 99999 }], clientRequestId: "bc1" }, sana)).status === 409, "bills: stock is checked");
    ok((await call("bills", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], discountPercent: 50, clientRequestId: "bc2" }, sana)).status === 422, "bills: the discount limit holds");
    const before = await stockOf(flagyl.id);
    const body = { doctorId: (await call("users/doctors", "GET", null, admin)).data[0].id, items: [{ medicineId: flagyl.id, quantity: 2 }], discountPercent: 5, clientRequestId: "bc3" };
    const b1 = await call("bills", "POST", body, sana);
    const again = await call("bills", "POST", body, sana);
    ok(b1.success && /^BILL-\d{4}$/.test(b1.data.billNo) && b1.data.status === "pending" && b1.data.createdBy.name === "Sana Pharmacist" && b1.data.total === Math.round(b1.data.subTotal * 95) / 100 && again.data.id === b1.data.id, `bills: ${b1.data?.billNo} sent for ${b1.data?.total}, once`);
    ok((await stockOf(flagyl.id)) === before, "bills: a pending bill takes no stock");
    ok((await call("bills", "GET", null, doc)).status === 403, "bills: doctors cannot see bills");
    const queue = (await call("bills?status=pending", "GET", null, ali)).data;
    ok(queue.some((b) => b.id === b1.data.id), "bills: the cash counter sees the pending bill");
    const pay = await call("sales", "POST", { billId: b1.data.id, doctorId: body.doctorId, items: body.items, discountPercent: 5, paymentMethod: "cash", clientRequestId: "bc-pay1" }, ali);
    ok(pay.success && pay.data.bill?.billNo === b1.data.billNo && pay.data.bill.by.name === "Sana Pharmacist" && pay.data.soldBy.name === "Ali Pharmacist" && pay.data.grandTotal === b1.data.total, `bills: the cash counter pays it: ${pay.message}`);
    ok((await stockOf(flagyl.id)) === before - 2, "bills: paying takes the stock");
    const paid = (await call(`bills/${b1.data.id}`, "GET", null, ali)).data;
    ok(paid.status === "paid" && paid.invoiceNo === pay.data.invoiceNo && paid.paidBy.name === "Ali Pharmacist", "bills: the bill is paid, with its invoice");
    ok(!(await call("bills?status=pending", "GET", null, ali)).data.some((b) => b.id === b1.data.id), "bills: a paid bill leaves the queue");
    const twice = await call("sales", "POST", { billId: b1.data.id, items: body.items, clientRequestId: "bc-pay2" }, ali);
    ok(twice.status === 409 && twice.message.includes("already paid"), "bills: a bill is paid once");
    ok((await call("sales?soldBy=me", "GET", null, sana)).data.some((s) => s.id === pay.data.id) && (await call("sales?soldBy=me", "GET", null, ali)).data.some((s) => s.id === pay.data.id), "bills: the sale is in My Sales of both the biller and the cashier");
    const b2 = (await call("bills", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "bc4" }, sana)).data;
    const b3 = (await call("bills", "POST", { items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "bc5" }, sana)).data;
    ok((await call(`bills/${b2.id}/cancel`, "POST", {}, doc)).status === 403, "bills: doctors cannot cancel");
    const cx = await call(`bills/${b2.id}/cancel`, "POST", {}, sana);
    ok(cx.success && cx.data.status === "cancelled" && (await call(`bills/${b2.id}/cancel`, "POST", {}, ali)).status === 409, "bills: the biller cancels a pending bill, once");
    ok((await call("sales", "POST", { billId: b2.id, items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "bc-pay3" }, ali)).status === 409, "bills: a cancelled bill cannot be paid");
    const mine = (await call("bills?mine=1", "GET", null, sana)).data;
    ok(mine.length === 3 && mine[0].id === b3.id, "bills: the bill counter lists its own bills, newest first");
    const bs = (await call("drawer", "GET", null, sana)).data.summary;
    ok(bs.billsCount === 3 && bs.billsPaid === 1 && bs.billsCancelled === 1 && bs.billsPending === 1 && bs.billsTotal === Math.round((b1.data.total + b3.total) * 100) / 100, "counters: the bill counter shift counts its bills");
    const bclose = await call("drawer/close", "POST", { note: "End" }, sana);
    ok(bclose.success && bclose.data.counter === "bill" && bclose.data.countedCash === undefined && bclose.data.summary.billsPending === 1, "counters: a bill counter closes without counting cash");
    const late = await call("sales", "POST", { billId: b3.id, items: [{ medicineId: flagyl.id, quantity: 1 }], clientRequestId: "bc-pay4" }, ali);
    ok(late.success && late.data.bill.billNo === b3.billNo, "bills: a bill stays payable after its bill counter closed");
    const again2 = (await call("drawer/open", "POST", { shift: "evening", counter: "bill" }, sana)).data;
    const byId = await call("drawer/close", "POST", { id: again2.id }, admin);
    ok(byId.success && byId.data.id === again2.id && byId.data.closedBy.name === "Pharmacy Admin" && (await call("drawer", "GET", null, ali)).data?.status === "open", "counters: an admin closes a bill counter by id; the cash counter stays open");
  }

  // --- Boxes: a medicine with a box size is sold, returned, ordered and received by the box ---
  {
    const base = { name: "Boxtab", company: "BoxCo", formula: "Boxamol", strength: "500mg", dosageForm: "Tablet", purchaseCost: 4, salePrice: 5, minStock: 0 };
    ok((await call("medicines", "POST", { ...base, packSize: 1 }, admin)).status === 422, "box: units per box of 1 rejected");
    ok((await call("medicines", "POST", { ...base, packSize: 10, packPrice: 0 }, admin)).status === 422, "box: box price of 0 rejected");
    const bx = await call("medicines", "POST", { ...base, packSize: 10, openingBatch: { batchNo: "BX1", expiryDate: "2031-03-31", quantity: 3, unit: "box" } }, admin);
    ok(bx.success && bx.data.packSize === 10 && bx.data.packPrice === null && bx.data.boxPrice === 50 && bx.data.availableQty === 30, "box: opening stock of 3 boxes is 30 units; box price defaults to 10 x 5");
    const B = bx.data.id;
    const up = await call(`medicines/${B}`, "PUT", { ...base, packSize: 10, packPrice: 45 }, admin);
    ok(up.success && up.data.boxPrice === 45 && up.data.priceHistory.at(-1).packPrice === 45, "box: admin sets a box price of 45");
    const rcv = await call(`medicines/${B}/receive`, "POST", { batchNo: "BX2", expiryDate: "2031-06-30", quantity: 2, unit: "box", purchaseCost: 40 }, admin);
    ok(rcv.success && rcv.data.availableQty === 50 && rcv.data.batches.find((b) => b.batchNo === "BX2").purchaseCost === 4, "box: 2 boxes received at 40 a box = 20 units at 4");
    ok((await call(`medicines/${flagyl.id}/receive`, "POST", { batchNo: "BXF", expiryDate: "2031-06-30", quantity: 2, unit: "box" }, admin)).status === 422, "box: a medicine without a box size cannot be received by the box");
    ok((await call("sales", "POST", { items: [{ medicineId: flagyl.id, boxes: 1 }], clientRequestId: "bx0" }, admin)).status === 422, "box: a medicine without a box size cannot be sold by the box");
    const tooMany = await call("sales", "POST", { items: [{ medicineId: B, boxes: 6 }], clientRequestId: "bx1" }, admin);
    ok(tooMany.status === 409 && tooMany.message.includes("5 box"), `box: cannot sell more boxes than in stock (${tooMany.message})`);
    ok((await call("sales", "POST", { items: [{ medicineId: B, boxes: 0, quantity: 0 }], clientRequestId: "bx2" }, admin)).status === 422, "box: a line needs boxes or units");
    const bs = await call("sales", "POST", { items: [{ medicineId: B, boxes: 2, quantity: 3 }], clientRequestId: "bx3" }, admin);
    const bl = bs.data?.items?.[0];
    ok(bs.success && bl.quantity === 23 && bl.boxes === 2 && bl.packSize === 10 && bl.boxPrice === 45 && bl.lineTotal === 105 && bs.data.grandTotal === 105, "box: 2 boxes + 3 tablets = 23 units, 2 x 45 + 3 x 5 = 105");
    ok((await stock(B)) === 27, "box: stock goes down by 23 units");
    const BR = `sales/${bs.data.id}/returns`;
    ok((await call(BR, "POST", { items: [{ medicineId: B, boxes: 3 }], clientRequestId: "bxr0" }, admin)).status === 409, "box: cannot return more boxes than sold");
    ok((await call(BR, "POST", { items: [{ medicineId: B, quantity: 4 }], clientRequestId: "bxr1" }, admin)).status === 409, "box: loose units returned are limited to the loose units sold");
    const br1 = await call(BR, "POST", { items: [{ medicineId: B, boxes: 1, quantity: 1 }], clientRequestId: "bxr2" }, admin);
    ok(br1.success && br1.data.returns[0].refund === 50 && br1.data.returns[0].items[0].boxes === 1 && br1.data.items[0].returnedBoxes === 1 && (await stock(B)) === 38, "box: 1 box + 1 tablet back refunds 45 + 5, stock +11");
    const br2 = await call(BR, "POST", { items: [{ medicineId: B, boxes: 1, quantity: 2 }], clientRequestId: "bxr3" }, admin);
    ok(br2.success && br2.data.returns[1].refund === 55 && br2.data.netTotal === 0, "box: the rest refunds what is left of the line");
    // Ordering by the box: the vendor bills per box, the stock gets units at box price / box size.
    const newBox = { name: "Boxnew", company: "BoxCo", formula: "Newamol", strength: "1g", dosageForm: "Tablet", packSize: 20 };
    ok((await call("purchase-requests", "POST", { vendorId: vendorUser.id, items: [{ medicineId: flagyl.id, quantity: 1, unit: "box" }], clientRequestId: "bxo0" }, admin)).status === 422, "box: a medicine without a box size cannot be ordered by the box");
    const bo = await call("purchase-requests", "POST", { vendorId: vendorUser.id, items: [{ medicineId: B, quantity: 5, unit: "box" }, { newMedicine: newBox, quantity: 2, unit: "box" }, { medicineId: flagyl.id, quantity: 10 }], clientRequestId: "bxo1" }, admin);
    const boNew = bo.data?.items.find((l) => l.newMedicine);
    ok(bo.success && bo.data.items.find((l) => l.medicineId === B).packSize === 10 && boNew.packSize === 20 && boNew.newPackSize === 20 && !bo.data.items.find((l) => l.medicineId === flagyl.id).packSize, "box: order lines keep the box size they were ordered in");
    const BP = `purchase-requests/${bo.data.id}/status`;
    await call(BP, "PUT", { status: "accepted" }, vendorTok);
    const boV = (await call(`purchase-requests/${bo.data.id}`, "GET", null, vendorTok)).data;
    ok(boV.items.find((l) => l.medicineId === B).lastPrice === 40, "box: the vendor's last price is per box (10 x 4)");
    // Old bill: written when the order was sent, at the inventory's cost.
    const flCost = (await call(`medicines/${flagyl.id}`, "GET", null, admin)).data.purchaseCost;
    const ob = bo.data.orderBill;
    const obB = ob?.items.find((l) => l.medicineId === B);
    ok(ob && obB.unitPrice === 40 && obB.amount === 200 && obB.packSize === 10 && ob.items.find((l) => l.medicineId === boNew.medicineId).unitPrice === null && ob.total === Math.round((200 + 10 * flCost) * 100) / 100, "old bill: every line at the inventory cost (a box at 10 x 4), a new medicine unpriced");
    ok(boV.orderBill?.total === ob.total, "old bill: the vendor gets it with the order");
    const stillOld = (await call(`medicines/${B}`, "GET", null, admin)).data;
    await call(`medicines/${B}`, "PUT", { ...base, packSize: 10, packPrice: 45, purchaseCost: 4.5 }, admin);
    ok((await call(`purchase-requests/${bo.data.id}`, "GET", null, admin)).data.orderBill.items.find((l) => l.medicineId === B).unitPrice === 40 && (await call(`purchase-requests/${bo.data.id}`, "GET", null, vendorTok)).data.items.find((l) => l.medicineId === B).lastPrice === 40, "old bill: a later cost change does not change the bill already sent");
    await call(`medicines/${B}`, "PUT", { ...base, packSize: 10, packPrice: 45, purchaseCost: stillOld.purchaseCost }, admin);
    const flC = (await call(`medicines/${flagyl.id}`, "GET", null, admin)).data.purchaseCost;
    const bd = await call(BP, "PUT", { status: "dispatched", bill: [{ medicineId: B, unitPrice: 50 }, { medicineId: boNew.medicineId, unitPrice: 60 }, { medicineId: flagyl.id, unitPrice: flC }] }, vendorTok);
    ok(bd.success && bd.data.bill.total === Math.round((5 * 50 + 2 * 60 + 10 * flC) * 100) / 100 && bd.data.bill.items.find((l) => l.medicineId === B).packSize === 10, "box: the bill is per box");
    const bStock = [{ medicineId: B, expiryDate: "2031-09-30" }, { medicineId: boNew.medicineId, expiryDate: "2031-09-30", quantity: 1 }, { medicineId: flagyl.id, quantity: 0 }];
    const noSaleB = await call(BP, "PUT", { status: "received", prices: [{ medicineId: boNew.medicineId, salePrice: 4 }], stock: bStock, paid: true }, admin);
    ok(noSaleB.status === 422 && noSaleB.message.includes("Boxtab"), "box: a box price of 50 for 10 is a new cost of 5 a unit, so it needs a new sale price");
    const q0 = await stock(B);
    const bg = await call(BP, "PUT", { status: "received", prices: [{ medicineId: B, salePrice: 6, packPrice: 55 }, { medicineId: boNew.medicineId, salePrice: 4, packPrice: 70 }], stock: bStock, paid: true }, admin);
    const bAfter = (await call(`medicines/${B}`, "GET", null, admin)).data;
    const nAfter = (await call(`medicines/${boNew.medicineId}`, "GET", null, admin)).data;
    ok(bg.success && bAfter.availableQty === q0 + 50 && bAfter.batches.find((b) => b.batchNo === bo.data.requestNo).purchaseCost === 5, `box: 5 boxes received = 50 units at 5 (${bg.message})`);
    ok(bAfter.purchaseCost === 5 && bAfter.salePrice === 6 && bAfter.boxPrice === 55 && bg.data.priceUpdates.find((p) => p.medicineId === B).oldPackPrice === 45, "box: receiving updates the unit cost, the sale price and the box price");
    ok(nAfter.packSize === 20 && nAfter.boxPrice === 70 && nAfter.availableQty === 20 && nAfter.purchaseCost === 3, "box: the new medicine joins with its box size, box price and 1 box (20 units at 3)");
    const sr = bg.data.stockReceived.find((x) => x.medicineId === B);
    ok(sr.boxes === 5 && sr.packSize === 10 && sr.quantity === 50 && bg.data.stockReceived.length === 2, "box: the order keeps the boxes received");
    const nb = await call("purchase-requests", "POST", { vendorId: vendorUser.id, items: [{ newMedicine: { ...newBox, name: "Boxless" }, quantity: 1, unit: "box" }].map((x) => ({ ...x, newMedicine: { ...x.newMedicine, packSize: "" } })), clientRequestId: "bxo2" }, admin);
    ok(nb.status === 422, "box: a new medicine needs a box size to be ordered by the box");

    // --- Discount on the bill: at most maxDiscountPercent (10% by default), spread over the lines ---
    const N = nAfter.id;
    const dItems = [{ medicineId: B, boxes: 2, quantity: 5 }, { medicineId: N, quantity: 10 }]; // 2 x 55 + 5 x 6 = 140, 10 x 4 = 40
    const rcBefore = (await call("settings/receipt", "GET", null, shiftTok)).data;
    const setLimit = (v) => call("settings/receipt", "PUT", { ...rcBefore, maxDiscountPercent: v }, admin);
    ok(rcBefore.maxDiscountPercent === 10, "discount: the limit is 10% by default");
    ok((await call("sales", "POST", { items: dItems, discountPercent: 10.5, clientRequestId: "dc0" }, admin)).status === 422, "discount: more than 10% rejected");
    const dOver = await call("sales", "POST", { items: dItems, discount: 18.01, clientRequestId: "dc1" }, admin);
    ok(dOver.status === 422 && dOver.message.includes("18.00"), `discount: an amount above 10% of the bill rejected (${dOver.message})`);
    ok((await call("sales", "POST", { items: dItems, discount: -1, clientRequestId: "dc2" }, admin)).status === 422, "discount: a negative discount rejected");
    const ds = await call("sales", "POST", { items: dItems, discountPercent: 10, cashReceived: 162, clientRequestId: "dc3" }, admin);
    const dB = ds.data?.items.find((l) => l.medicineId === B);
    const dN = ds.data?.items.find((l) => l.medicineId === N);
    ok(ds.success && ds.data.subTotal === 180 && ds.data.discount === 18 && ds.data.discountPercent === 10 && ds.data.grandTotal === 162 && ds.data.payment.change === 0, "discount: 10% of 180 = 18 off, the customer pays 162");
    ok(dB.grossTotal === 140 && dB.discount === 14 && dB.lineTotal === 126 && dN.grossTotal === 40 && dN.discount === 4 && dN.lineTotal === 36, "discount: spread over the lines by their totals");
    const DR = `sales/${ds.data.id}/returns`;
    const dr1 = await call(DR, "POST", { items: [{ medicineId: N, quantity: 5 }, { medicineId: B, boxes: 1 }], clientRequestId: "dcr1" }, admin);
    ok(dr1.success && dr1.data.returns[0].items.find((r) => r.medicineId === N).amount === 18 && dr1.data.returns[0].items.find((r) => r.medicineId === B).amount === 49.5, "discount: a part return refunds the discounted price (5 x 4 less 10% = 18, a box 55 less 10% = 49.5)");
    const dr2 = await call(DR, "POST", { items: [{ medicineId: N, quantity: 5 }, { medicineId: B, boxes: 1, quantity: 5 }], clientRequestId: "dcr2" }, admin);
    ok(dr2.success && dr2.data.returns[1].refund === 94.5 && dr2.data.netTotal === 0, "discount: returning the rest refunds exactly what was paid");
    const da = await call("sales", "POST", { items: [{ medicineId: B, boxes: 1 }], discount: 5.5, clientRequestId: "dc4" }, admin);
    ok(da.success && da.data.discount === 5.5 && da.data.discountPercent === undefined && da.data.grandTotal === 49.5, "discount: an amount in Rs up to 10% (5.5 on 55)");
    const d0 = await call("sales", "POST", { items: [{ medicineId: B, quantity: 1 }], discount: 0, clientRequestId: "dc5" }, admin);
    ok(d0.success && d0.data.discount === undefined && d0.data.items[0].grossTotal === undefined && d0.data.grandTotal === 6, "discount: 0 saves a plain sale");
    ok((await setLimit(101)).status === 422, "discount: a limit above 100% rejected");
    ok((await setLimit(20)).data.maxDiscountPercent === 20, "discount: admin raises the limit to 20%");
    ok((await call("sales", "POST", { items: [{ medicineId: B, quantity: 10 }], discountPercent: 15, clientRequestId: "dc6" }, admin)).data?.grandTotal === 51, "discount: 15% allowed under a 20% limit");
    const keep = await call("settings/receipt", "PUT", { ...rcBefore, maxDiscountPercent: undefined }, admin);
    ok(keep.data.maxDiscountPercent === 20, "discount: saving the bill text without the limit keeps it");
    await setLimit(10);
  }

  // Bill text: admin edits it, pharmacists read it to print, doctors neither.
  const rc0 = (await call("settings/receipt", "GET", null, shiftTok)).data;
  ok(rc0.name === "Pharmacy" && rc0.showBatch === true && rc0.footer.length > 0, "bill text has defaults");
  ok((await call("settings/receipt", "PUT", { name: "X" }, shiftTok)).status === 403, "pharmacist cannot change the bill text");
  ok((await call("settings/receipt", "GET", null, doc)).status === 403, "doctor cannot read the bill text");
  ok((await call("settings/receipt", "PUT", { name: "  " }, admin)).status === 422, "shop name is required");
  ok((await call("settings/receipt", "PUT", { name: "A".repeat(41) }, admin)).status === 422, "too long shop name rejected");
  const rc1 = await call("settings/receipt", "PUT", { name: " Shifa Pharmacy ", phone: "0300-1234567", footer: "", showBatch: false }, admin);
  const rc2 = (await call("settings/receipt", "GET", null, shiftTok)).data;
  ok(rc1.success && rc2.name === "Shifa Pharmacy" && rc2.phone === "0300-1234567" && rc2.footer === "" && rc2.showBatch === false && rc2.updatedBy.name, "admin saves the bill text, pharmacist sees it");

  // Logo: a small picture saved as a data URL; kept when left out, "" removes it.
  const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  ok(rc2.logo === "", "logo: none by default");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: "data:text/html;base64,PGI+" }, admin)).status === 422, "logo: only a PNG, JPEG or WebP picture");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: "data:image/png;base64," + "A".repeat(310 * 1024) }, admin)).status === 422, "logo: too large rejected");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: LOGO }, shiftTok)).status === 403, "logo: pharmacist cannot change it");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: LOGO }, admin)).data?.logo === LOGO && (await call("settings/receipt", "GET", null, shiftTok)).data.logo === LOGO, "logo: admin saves it, pharmacist gets it to print");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: undefined, phone: "0300-7654321" }, admin)).data.logo === LOGO, "logo: kept when left out");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: "" }, admin)).data.logo === "", "logo: \"\" removes it");

  // Layout: rows of fields (two small ones side by side) and the table's columns.
  ok(rc2.layout.rows[2].join() === "invoiceNo,date" && rc2.layout.columns.join() === "sn,item,qty,price,amount", "layout: the default rows and columns");
  const lay = await call("settings/receipt", "PUT", { ...rc2, logo: undefined, layout: { rows: [["shop"], ["date", "invoiceNo"], ["time"], ["items"], ["totals"]], columns: ["item", "qty", "amount"] } }, admin);
  ok(lay.success && lay.data.layout.rows[1].join() === "date,invoiceNo" && lay.data.layout.rows.length === 5 && lay.data.layout.columns.join() === "item,qty,amount", "layout: Date before Bill No, some fields and columns left off");
  ok((await call("settings/receipt", "GET", null, shiftTok)).data.layout.rows[1][0] === "date", "layout: the pharmacist prints with it");
  const fixd = (await call("settings/receipt", "PUT", { ...rc2, logo: undefined, layout: { rows: [["shop", "date"], ["date"], ["bogus"], ["time", "cashier", "doctor"]], columns: ["qty"] } }, admin)).data.layout;
  ok(JSON.stringify(fixd.rows) === JSON.stringify([["shop"], ["date"], ["time", "cashier"], ["doctor"], ["items"], ["totals"]]) && fixd.columns.join() === "item,qty,amount", "layout: wide blocks alone, two a row, repeats and unknowns dropped, items, totals, Item and Amt always kept");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: undefined, layout: "x" }, admin)).status === 422, "layout: not a layout rejected");
  ok((await call("settings/receipt", "PUT", { ...rc2, logo: undefined, layout: undefined, phone: "1" }, admin)).data.layout.rows[0][0] === "shop", "layout: kept when left out");

  // Vendors: companies, price lists, the default, and requests split by vendor.
  {
    const allMeds = (await call("medicines", "GET", null, admin)).data;
    const med = (name) => allMeds.find((m) => m.name === name);
    const vlist = (await call("users/vendors", "GET", null, admin)).data;
    const medi = vlist.find((v) => v.name === "Medi Supplies Co.");
    const zen = vlist.find((v) => v.name === "Zenith Distributors");
    ok(medi.companies.includes("GSK") && zen.companies.includes("Pfizer"), "vendors: each lists the companies they supply");
    const vm = async (q = "") => (await call(`vendors/medicines${q}`, "GET", null, admin)).data;
    const rowOf = (rows, name) => rows.find((r) => r.medicine.name === name);
    let rows = await vm();
    ok(rowOf(rows, "Panadol").chosen.vendorId === zen.id && rowOf(rows, "Panadol").chosen.reason === "lowest" && rowOf(rows, "Panadol").lowest === 1.5, "vendors: the lowest price wins (Panadol: Zenith 1.5 over Medi 1.6)");
    ok(rowOf(rows, "Brufen").chosen.vendorId === medi.id && rowOf(rows, "Brufen").chosen.reason === "default", "vendors: the default wins over a lower price (Brufen: Medi)");
    ok(rowOf(rows, "Softin").chosen.vendorId === zen.id && rowOf(rows, "Softin").chosen.reason === "company" && rowOf(rows, "Softin").options.length === 1, "vendors: with no price, the vendor who supplies the company (Softin: Zenith)");
    ok(rowOf(rows, "Ventolin Inhaler").options.length === 2 && rowOf(rows, "Ventolin Inhaler").chosen.vendorId === medi.id, "vendors: two vendors of GSK with no price: the first by name");
    ok((await vm(`?vendorId=${zen.id}`)).every((r) => r.options.some((o) => o.vendorId === zen.id)) && !rowOf(await vm(`?vendorId=${zen.id}`), "Risek"), "vendors: one vendor's medicines only");
    ok((await vm("?company=Abbott")).length === 2 && (await vm("?formula=Paracetamol")).length === 2 && rowOf(await vm("?search=panad"), "Panadol Extra"), "vendors: by company, formula or search");
    // Prices and the default.
    ok((await call(`vendors/${zen.id}/prices`, "PUT", { prices: [{ medicineId: med("Ventolin Inhaler").id, price: 0 }] }, admin)).status === 422, "vendors: a price must be more than 0");
    ok((await call(`vendors/${zen.id}/prices`, "PUT", { prices: [{ medicineId: med("Ventolin Inhaler").id, price: 300 }] }, admin)).success && rowOf(await vm(), "Ventolin Inhaler").chosen.vendorId === zen.id, "vendors: a price entered makes that vendor the cheapest");
    await call(`vendors/${zen.id}/prices`, "PUT", { prices: [{ medicineId: med("Ventolin Inhaler").id, price: null }] }, admin);
    ok(rowOf(await vm(), "Ventolin Inhaler").options.every((o) => o.price === null), "vendors: null clears a price");
    ok((await call(`vendors/${medi.id}/default`, "PUT", { medicineId: med("Panadol").id, isDefault: true }, admin)).success && rowOf(await vm(), "Panadol").chosen.vendorId === medi.id, "vendors: marking a default picks it");
    await call(`vendors/${zen.id}/default`, "PUT", { medicineId: med("Panadol").id, isDefault: true }, admin);
    rows = await vm();
    ok(rowOf(rows, "Panadol").options.filter((o) => o.isDefault).length === 1 && rowOf(rows, "Panadol").chosen.vendorId === zen.id, "vendors: one default per medicine");
    await call(`vendors/${zen.id}/default`, "PUT", { medicineId: med("Panadol").id, isDefault: false }, admin);
    ok(rowOf(await vm(), "Panadol").chosen.reason === "lowest", "vendors: unmarking goes back to the lowest price");
    const co = await call(`vendors/${zen.id}/companies`, "PUT", { companies: ["Pfizer", " pfizer ", "Searle", ""] }, admin);
    ok(co.success && co.data.companies.join() === "Pfizer,Searle", "vendors: companies saved, repeats and blanks dropped");
    ok(rowOf(await vm(), "Ceftriaxone").options.length === 2 && !rowOf(await vm(), "Softin").options.length, "vendors: the companies decide who supplies what");
    await call(`vendors/${zen.id}/companies`, "PUT", { companies: zen.companies }, admin);
    ok((await call("vendors/medicines", "GET", null, pharma)).status === 403 && (await call(`vendors/${zen.id}/companies`, "PUT", { companies: [] }, doc)).status === 403, "vendors: admin only");
    const opt = (await call(`vendors/options?medicineIds=${med("Panadol").id},${med("Brufen").id}&companies=Pfizer,Nobody`, "GET", null, admin)).data;
    ok(opt.medicines[med("Panadol").id].chosen.vendorId === zen.id && opt.medicines[med("Brufen").id].chosen.vendorId === medi.id && opt.companies.Pfizer.chosen.vendorId === zen.id && opt.companies.Nobody.chosen.vendorId === null && opt.vendors.length === 2, "vendors: options for a new request, new medicines by company");

    // From a doctor's sales: one pending request per vendor; a line with no vendor makes its own.
    const drId = (await call("users/doctors", "GET", null, admin)).data[0].id;
    const splitBody = {
      doctorId: drId, from: "2026-01-01", to: "2026-01-31", note: "split",
      items: [
        { medicineId: med("Panadol").id, quantity: 10, vendorId: zen.id },
        { medicineId: med("Brufen").id, quantity: 5, vendorId: medi.id },
        { medicineId: med("Disprin").id, quantity: 7, vendorId: zen.id },
        { medicineId: med("Calpol").id, quantity: 2 },
      ],
      clientRequestId: "split-1",
    };
    const sp = await call("purchase-requests/split", "POST", splitBody, admin);
    ok(sp.success && sp.data.length === 3 && sp.data.every((p) => p.status === "pending" && p.doctor), `split: 3 pending requests (${sp.message})`);
    const zReq = sp.data.find((p) => p.plannedVendor?.name === zen.name);
    ok(zReq.items.length === 2 && sp.data.find((p) => p.plannedVendor?.name === medi.name).items.length === 1 && sp.data.find((p) => !p.plannedVendor).items[0].medicineName === "Calpol", "split: each vendor gets its medicines, the rest on one without a vendor");
    const sp2 = await call("purchase-requests/split", "POST", splitBody, admin);
    ok(sp2.data.map((p) => p.id).join() === sp.data.map((p) => p.id).join(), "split: a retry returns the same requests");
    ok((await call("purchase-requests/split", "POST", { ...splitBody, clientRequestId: "split-2", items: [splitBody.items[0], { ...splitBody.items[0], vendorId: medi.id }] }, admin)).status === 422, "split: the same medicine cannot go to two vendors");
    const sent = await call(`purchase-requests/${zReq.id}/status`, "PUT", { status: "ordered" }, admin);
    ok(sent.success && sent.data.vendor.name === zen.name, "split: sending it goes to its planned vendor");
    ok((await call(`purchase-requests/${zReq.id}`, "GET", null, doc)).status !== 200 || (await call(`purchase-requests/${zReq.id}`, "GET", null, doc)).data.plannedVendor === undefined, "split: a doctor does not see the planned vendor");
    // By hand: an order straight to each vendor.
    const man = await call("purchase-requests/split", "POST", {
      items: [
        { medicineId: med("Ponstan").id, quantity: 3, vendorId: zen.id },
        { newMedicine: { name: "Zyrtec", company: "GSK", formula: "Cetirizine" }, quantity: 4, vendorId: medi.id },
      ],
      clientRequestId: "split-3",
    }, admin);
    ok(man.success && man.data.length === 2 && man.data.every((p) => p.status === "ordered" && p.orderBill) && man.data.map((p) => p.vendor.name).sort().join() === [medi.name, zen.name].sort().join(), `split: by hand, one order sent to each vendor (${man.message})`);
    ok((await call("purchase-requests/split", "POST", { items: [{ medicineId: med("Ponstan").id, quantity: 3 }] }, admin)).status === 422, "split: by hand every medicine needs a vendor");
    ok((await call("purchase-requests/split", "POST", splitBody, doc)).status === 403, "split: admin only");
    // Receiving an order: the vendor's bill becomes their price.
    const zTok = await login("zenith@pharmacy.com", "vendor123");
    const zo = man.data.find((p) => p.vendor.name === zen.name);
    await call(`purchase-requests/${zo.id}/status`, "PUT", { status: "accepted" }, zTok);
    await call(`purchase-requests/${zo.id}/status`, "PUT", { status: "dispatched", bill: [{ medicineId: med("Ponstan").id, unitPrice: 4.5 }] }, zTok);
    const zr = await call(`purchase-requests/${zo.id}/status`, "PUT", { status: "received", prices: [{ medicineId: med("Ponstan").id, salePrice: 7.5 }], stock: [{ medicineId: med("Ponstan").id, expiryDate: "2030-01-31" }], paid: true }, admin);
    const ponstan = rowOf(await vm(), "Ponstan").options.find((o) => o.vendorId === zen.id);
    ok(zr.success && ponstan.price === 4.5, `receiving: the bill's price becomes the vendor's price (${ponstan.price})`);

    // A vendor can reject medicines they cannot supply: left off the bill and not received.
    {
      const ro = await call("purchase-requests", "POST", {
        vendorId: zen.id,
        items: [{ medicineId: med("Ponstan").id, quantity: 2 }, { medicineId: med("Panadol").id, quantity: 3 }, { newMedicine: { name: "Claritek", company: "Abbott", formula: "Clarithromycin" }, quantity: 4 }],
        clientRequestId: "reject-1",
      }, admin);
      const RP = `purchase-requests/${ro.data.id}/status`;
      const newId = ro.data.items.find((l) => l.newMedicine).medicineId;
      await call(RP, "PUT", { status: "accepted" }, zTok);
      const pon = { medicineId: med("Ponstan").id, unitPrice: 4.5 };
      ok((await call(RP, "PUT", { status: "dispatched", bill: ro.data.items.map((l) => ({ medicineId: l.medicineId, rejected: true })) }, zTok)).status === 422, "reject: at least one medicine stays on the bill");
      ok((await call(RP, "PUT", { status: "dispatched", bill: [pon, { medicineId: med("Panadol").id, rejected: true, reason: "x".repeat(121) }, { medicineId: newId, rejected: true }] }, zTok)).status === 422, "reject: the reason is at most 120 characters");
      const rd = await call(RP, "PUT", { status: "dispatched", bill: [pon, { medicineId: med("Panadol").id, rejected: true, reason: " Out of stock " }, { medicineId: newId, rejected: true }] }, zTok);
      ok(rd.success && rd.data.bill.items.length === 1 && rd.data.bill.total === 9 && rd.data.bill.rejected.length === 2 && rd.data.bill.rejected.find((x) => x.medicineName === med("Panadol").name).reason === "Out of stock" && rd.data.bill.rejected.find((x) => x.medicineName === "Claritek").reason === "" && rd.message.includes("2 medicine(s) rejected"), `reject: two lines rejected, only the rest billed (${rd.message})`);
      const rdash = (await call("dashboard/summary", "GET", null, admin)).data.rejected;
      const zv = rdash?.vendors.find((v) => v.vendorName === zen.name);
      ok(zv && zv.items === 2 && zv.orders === 1 && rdash.items.some((x) => x.requestNo === ro.data.requestNo && x.medicineName === med("Panadol").name && x.reason === "Out of stock"), "reject: the admin dashboard lists what each vendor rejected");
      ok((await call("dashboard/summary", "GET", null, pharma)).data.rejected === undefined, "reject: not on a pharmacist's dashboard");
      const rr = await call(RP, "PUT", { status: "received", stock: [{ medicineId: med("Ponstan").id, expiryDate: "2030-01-31" }], paid: true }, admin);
      ok(rr.success && rr.data.stockReceived.length === 1 && (await call(`medicines/${newId}`, "GET", null, admin)).status === 404, `reject: received without the rejected lines, the new one is not added (${rr.message})`);
    }

    // A new vendor can be given its companies when it is added.
    const nv = await call("users", "POST", { name: "New Pharma Traders", email: "newpharma@pharmacy.com", role: "vendor", password: "secret1", companies: ["Searle", " searle ", "Abbott", ""] }, admin);
    ok(nv.success && nv.data.companies.join() === "Abbott,Searle", "vendors: a new vendor is added with its companies, repeats and blanks dropped");
    ok((await call("users", "POST", { name: "Bad Vendor", email: "badvendor@pharmacy.com", role: "vendor", password: "secret1", companies: "GSK" }, admin)).status === 422, "vendors: companies of a new vendor must be a list");
    const np = await call("users", "POST", { name: "Plain Pharmacist", email: "plainph@pharmacy.com", role: "pharmacist", password: "secret1", companies: ["GSK"] }, admin);
    ok(np.success && np.data.companies === undefined, "vendors: companies are kept only for vendors");
    await call(`users/${nv.data.id}`, "PUT", { name: nv.data.name, email: nv.data.email, isActive: false }, admin);
    await call(`users/${np.data.id}`, "PUT", { name: np.data.name, email: np.data.email, isActive: false }, admin);
  }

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
