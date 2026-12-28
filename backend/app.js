// The pharmacy's clock decides what "today" means for sales and expiry:
// set the timezone before anything reads the date. APP_TZ, not TZ, because
// some hosts set TZ=UTC themselves.
require("dotenv").config();
process.env.TZ = process.env.APP_TZ || "Asia/Karachi";

const express = require("express");
const cors = require("cors");
const { appConfig } = require("./configs/app.config");
const { connectDb } = require("./configs/db");
require("./models");

const authRoutes = require("./routes/authRoutes");
const medicineRoutes = require("./routes/medicineRoutes");
const patientRoutes = require("./routes/patientRoutes");
const userRoutes = require("./routes/userRoutes");
const saleRoutes = require("./routes/saleRoutes");
const doctorRecordRoutes = require("./routes/doctorRecordRoutes");
const purchaseRequestRoutes = require("./routes/purchaseRequestRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const { swaggerUi, specs } = require("./swagger");
const { errorHandler, notFoundRoute } = require("./middleware/errorHandler");

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || appConfig.corsOrigins.includes(origin)),
      allowedHeaders: ["content-type", "x-auth-token"],
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/", (req, res) => res.status(200).send("OK"));
  app.get("/health", (req, res) => res.status(200).json({ status: "ok" }));

  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(specs));

  app.use("/api/auth", authRoutes);
  app.use("/api/medicines", medicineRoutes);
  app.use("/api/patients", patientRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/doctor-records", doctorRecordRoutes);
  app.use("/api/purchase-requests", purchaseRequestRoutes);
  app.use("/api/dashboard", dashboardRoutes);

  app.use("/api", notFoundRoute);
  app.use(errorHandler);
  return app;
}

if (require.main === module) {
  connectDb()
    .then(() => {
      createApp().listen(appConfig.port, () => console.log(`Server started on port ${appConfig.port}`));
    })
    .catch((err) => {
      console.error("Could not connect to MongoDB:", err.message);
      process.exit(1);
    });
}

module.exports = { createApp };
