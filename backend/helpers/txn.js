const mongoose = require("mongoose");
const { hasTransactions } = require("../configs/db");

/**
 * Run fn(session) inside a transaction when the server supports them; on a
 * standalone mongod fn(undefined) runs directly and the code inside undoes
 * its own partial work on failure.
 */
async function runTxn(fn) {
  if (!hasTransactions()) return fn(undefined);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = { runTxn };
