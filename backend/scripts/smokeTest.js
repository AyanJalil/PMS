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
  ok(r1.data.netTotal === Math.round((rs.grandTotal - r1.data.returnedTotal) * 100) / 100 && r1.data.profit === Math.round((r1.data.netTotal - (r1.data.costTotal - r1.data.returnedCost)) * 100) / 100, "invoice profit counts only what was kept");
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

  ok(users.length === 5 && users.every((u) => u.password === undefined), "admin lists users, no password hashes");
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
