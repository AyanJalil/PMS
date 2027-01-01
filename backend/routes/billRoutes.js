const express = require("express");
const billController = require("../controllers/billController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);
const STAFF = allowRoles("admin", "pharmacist");

/**
 * @swagger
 * /bills:
 *   get:
 *     summary: "Bills from the bill counter. status: pending (the cash counter's queue, oldest first), paid or cancelled; mine=1 the user's own bills; optional from, to and search (pharmacy staff)"
 *     tags: [Bills]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: status, schema: { type: string, enum: [pending, paid, cancelled] } }
 *       - { in: query, name: mine, schema: { type: string, example: "1" } }
 *       - { in: query, name: from, schema: { type: string } }
 *       - { in: query, name: to, schema: { type: string } }
 *       - { in: query, name: search, schema: { type: string } }
 *   post:
 *     summary: "Make a bill at the bill counter and send it to the cash counter. Body as a sale without payment: patientId, doctorId, items (medicineId, quantity, boxes), discountPercent and clientRequestId. Prices and stock are checked; nothing is deducted until the cash counter pays it with POST /sales and billId. Needs an open bill counter shift (pharmacy staff)"
 *     tags: [Bills]
 *     security: [{ x-auth-token: [] }]
 * /bills/{id}:
 *   get:
 *     summary: One bill (pharmacy staff)
 *     tags: [Bills]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /bills/{id}/cancel:
 *   post:
 *     summary: Cancel a pending bill. By whoever made it, the cash counter or an admin (pharmacy staff)
 *     tags: [Bills]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/", STAFF, billController.list);
router.post("/", STAFF, billController.create);
router.get("/:id", STAFF, billController.get);
router.post("/:id/cancel", STAFF, billController.cancel);

module.exports = router;
