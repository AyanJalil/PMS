// All environment settings in one place. Read once at start-up.
const list = (v, fallback) =>
  (v || fallback)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const appConfig = {
  port: Number(process.env.PORT || 3000),
  mongoUri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/pharmacy?replicaSet=rs0",
  jwtSecret: process.env.JWT_SECRET,
  sessionHours: Number(process.env.SESSION_HOURS || 12),
  corsOrigins: list(process.env.CORS_ORIGINS, "http://localhost:5173"),
  nearExpiryDays: Number(process.env.NEAR_EXPIRY_DAYS || 90),
};

if (!appConfig.jwtSecret || appConfig.jwtSecret === "change-me") {
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET must be set in production");
  }
  console.warn("JWT_SECRET is not set: using an insecure development secret.");
  appConfig.jwtSecret = appConfig.jwtSecret || "dev-only-secret";
}

module.exports = { appConfig };
