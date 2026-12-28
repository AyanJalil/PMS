const IdempotencyKey = require("../models/IdempotencyKey");

// The frontend sends one clientRequestId per form submission. A second request
// with the same id returns what the first one created instead of creating it
// again (double click, retry after a timeout).

/** Id of the record an earlier request with this key created, if any. */
async function findProcessed(key, userId) {
  if (!key) return null;
  const hit = await IdempotencyKey.findOne({ key, userId }).lean();
  return hit ? hit.refId : null;
}

async function markProcessed(key, userId, kind, refId, session) {
  if (!key) return;
  await IdempotencyKey.create([{ key, userId, kind, refId }], { session });
}

module.exports = { findProcessed, markProcessed };
