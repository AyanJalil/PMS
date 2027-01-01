const express = require("express");
const purchaseRequestController = require("../controllers/purchaseRequestController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);
// Purchase requests are the admin's job; doctors read their own.
const STAFF = allowRoles("admin");

/**
 * @swagger
 * /purchase-requests/doctors:
 *   get:
 *     summary: Active doctors with last month's prescription sales and open requests (pharmacy staff)
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 * /purchase-requests:
 *   get:
 *     summary: Purchase requests. Doctors get only their own; vendors only those ordered from them, without doctor or sales details.
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: doctorId, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string, enum: [pending, approved, ordered, accepted, dispatched, received, cancelled] } }
 *       - { in: query, name: source, schema: { type: string, enum: [staff, doctor] } }
 *       - { in: query, name: payment, schema: { type: string, enum: [pending, paid] } }
 *       - { in: query, name: search, schema: { type: string } }
 *   post:
 *     summary: Create a purchase request from a doctor's sales (doctorId, from, to), or, without doctorId, an order by hand sent straight to a vendor (vendorId; an item may be newMedicine with name, company, formula, strength, dosageForm, packSize and quantity, added to the inventory when received). An item with unit box is ordered in boxes of the medicine's pack size. Admin; a doctor can create one only in their own name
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
 *               items: { type: array, items: { type: object, properties: { medicineId: { type: string }, quantity: { type: integer }, unit: { type: string, enum: [unit, box] }, soldQty: { type: integer } } } }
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
 *     summary: Vendor order pending -> ordered (vendorId, admin) -> accepted (vendor) -> dispatched (vendor; bill [{ medicineId, unitPrice }], unitPrice per box on a line ordered by the box, or [{ medicineId, rejected true, reason optional }] for a medicine they cannot supply, at least one kept) -> received (admin; paid true or the payment stays pending; the bill prices become the purchase cost, per unit, prices [{ medicineId, salePrice, packPrice }] and updateStock optional; stock [{ medicineId, expiryDate, batchNo optional, quantity optional, in boxes on a box line }] for every bill line puts it into the inventory), or cancelled. Doctor request pending -> approved -> received, or cancelled (admin only)
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /purchase-requests/{id}/payment:
 *   put:
 *     summary: Mark a received vendor order's bill paid (admin). Body paid true
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /purchase-requests/{id}/stock:
 *   post:
 *     summary: Add a vendor order received before stock was added on receiving to the inventory, once (admin). Body stock [{ medicineId, expiryDate, batchNo optional, quantity optional }]
 *     tags: [Purchase requests]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/doctors", STAFF, purchaseRequestController.doctors);
router.get("/", allowRoles("admin", "doctor", "vendor"), purchaseRequestController.list);
// Doctors may request too, only in their own name.
router.post("/", allowRoles("admin", "doctor"), purchaseRequestController.create);
/**
 * @swagger
 * /purchase-requests/split:
 *   post:
 *     summary: "One request per vendor: each line has its own vendorId (admin). With doctorId: pending requests from the doctor's sales; without: orders sent to each vendor."
 *     tags: [Purchase Requests]
 *     security: [{ x-auth-token: [] }]
 */
router.post("/split", allowRoles("admin"), purchaseRequestController.createSplit);
router.get("/:id", allowRoles("admin", "doctor", "vendor"), purchaseRequestController.get);
// A vendor may only accept, then dispatch, an order sent to them.
router.put("/:id/status", allowRoles("admin", "vendor"), purchaseRequestController.updateStatus);
router.put("/:id/payment", STAFF, purchaseRequestController.markPaid);
router.post("/:id/stock", STAFF, purchaseRequestController.addStock);

module.exports = router;
