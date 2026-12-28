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

module.exports = { nextSeq, pad };
