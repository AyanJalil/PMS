const express = require("express");
const dashboardController = require("../controllers/dashboardController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();

/**
 * @swagger
 * /dashboard/summary:
 *   get:
 *     summary: Daily sales, stock summary, low stock and expiry alerts (pharmacy staff)
 *     tags: [Dashboard]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: query, name: date, schema: { type: string } }]
 */
router.get("/summary", verifyToken, allowRoles("admin", "pharmacist"), dashboardController.summary);

module.exports = router;
