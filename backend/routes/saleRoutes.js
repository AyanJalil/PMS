const express = require("express");
const saleController = require("../controllers/saleController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);

/**
 * @swagger
 * /sales:
 *   get:
 *     summary: Sales / invoices by day or date range (pharmacy staff)
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: date, schema: { type: string, example: "2026-12-23" } }
 *       - { in: query, name: from, schema: { type: string } }
 *       - { in: query, name: to, schema: { type: string } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: doctorId, schema: { type: string } }
 *   post:
 *     summary: Sale. Optional patientId and doctorId (whose prescription it was). Validates stock, deducts it and returns the invoice (pharmacy staff)
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 * /sales/by-medicine:
 *   get:
 *     summary: One row per medicine sold in a period with company, quantity, cost, sale amount, profit and margin (pharmacy staff)
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: from, schema: { type: string, example: "2026-12-01" } }
 *       - { in: query, name: to, schema: { type: string } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: company, schema: { type: string } }
 * /sales/{id}:
 *   get:
 *     summary: One invoice (pharmacy staff)
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/", allowRoles("admin", "pharmacist"), saleController.list);
router.post("/", allowRoles("admin", "pharmacist"), saleController.create);
router.get("/by-medicine", allowRoles("admin", "pharmacist"), saleController.byMedicine);
router.get("/:id", allowRoles("admin", "pharmacist"), saleController.get);

module.exports = router;
