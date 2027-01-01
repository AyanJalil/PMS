const express = require("express");
const dashboardController = require("../controllers/dashboardController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();

/**
 * @swagger
 * /dashboard/summary:
 *   get:
 *     summary: Sales for a period (from..to, or one date), stock summary, low stock and expiry alerts (pharmacy staff); for an admin also the medicines vendors rejected on their bills in the period (rejected)
 *     tags: [Dashboard]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: query, name: from, schema: { type: string } }, { in: query, name: to, schema: { type: string } }, { in: query, name: date, schema: { type: string } }]
 */
router.get("/summary", verifyToken, allowRoles("admin", "pharmacist"), dashboardController.summary);

module.exports = router;
