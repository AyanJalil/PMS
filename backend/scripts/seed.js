// npm run seed            -> seed an empty database
// npm run seed -- --reset -> wipe the database first (development only!)
require("dotenv").config();
process.env.TZ = process.env.APP_TZ || "Asia/Karachi";

const mongoose = require("mongoose");
const { connectDb } = require("../configs/db");
require("../models");
const { seedDatabase } = require("../data/seed");

(async () => {
  await connectDb();
  await seedDatabase({ reset: process.argv.includes("--reset") });
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
