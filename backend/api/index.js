// Entry point on Vercel: every request comes here (see vercel.json). The
// database connection is opened once per instance and reused.
const { createApp } = require("../app");
const { connectDb } = require("../configs/db");

const app = createApp();
let ready = null;

module.exports = async (req, res) => {
  try {
    ready = ready ?? connectDb();
    await ready;
  } catch (err) {
    ready = null;
    console.error("Could not connect to MongoDB:", err.message);
    return res.status(503).json({ success: false, message: "Database is not reachable. Try again shortly." });
  }
  return app(req, res);
};
