const express = require("express");
const purchaseRequestController = require("../controllers/purchaseRequestController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);
const STAFF = allowRoles("admin", "pharmacist");

/**
 * @swagger
 * /purchase-requests/doctors:
 *   get:
 *     summary: Active doctors with last month's prescription sales and open requests (pharmacy staff)
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 * /purchase-requests:
 *   get:
 *     summary: Purchase requests. Doctors get only their own.
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: doctorId, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string, enum: [pending, ordered, received, cancelled] } }
 *       - { in: query, name: search, schema: { type: string } }
 *   post:
 *     summary: Create a purchase request from a doctor's sales (pharmacy staff)
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [doctorId, from, to, items]
 *             properties:
 *               doctorId: { type: string }
 *               from: { type: string, example: "2026-11-01" }
 *               to: { type: string, example: "2026-11-30" }
 *               items: { type: array, items: { type: object, properties: { medicineId: { type: string }, quantity: { type: integer }, soldQty: { type: integer } } } }
 *               note: { type: string }
 *               clientRequestId: { type: string }
 * /purchase-requests/{id}:
 *   get:
 *     summary: One purchase request (a doctor can open only their own)
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /purchase-requests/{id}/status:
 *   put:
 *     summary: pending -> ordered -> received, or cancelled (pharmacy staff)
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/doctors", STAFF, purchaseRequestController.doctors);
router.get("/", allowRoles("admin", "pharmacist", "doctor"), purchaseRequestController.list);
router.post("/", STAFF, purchaseRequestController.create);
router.get("/:id", allowRoles("admin", "pharmacist", "doctor"), purchaseRequestController.get);
router.put("/:id/status", STAFF, purchaseRequestController.updateStatus);

module.exports = router;
