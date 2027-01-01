const Counter = require("../models/Counter");

const pad = (n, len) => String(n).padStart(len, "0");

/** Next value of a named sequence (invoice, order, request). */
async function nextSeq(name, session) {
  const c = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, session },
  );
  return c.seq;
}

/** The value nextSeq would give now, without taking it (a preview only). */
async function peekSeq(name) {
  const c = await Counter.findById(name).lean();
  return (c?.seq ?? 0) + 1;
}

// Short numbers: the sequences never restart, so no date is needed to keep
// them unique. Older invoices keep their INV-yyMMdd-0000 numbers.
const invoiceNoOf = (seq) => `INV-${pad(seq, 4)}`;
const returnNoOf = (seq) => `RET-${pad(seq, 4)}`;
const billNoOf = (seq) => `BILL-${pad(seq, 4)}`;

module.exports = { nextSeq, peekSeq, pad, invoiceNoOf, returnNoOf, billNoOf };
