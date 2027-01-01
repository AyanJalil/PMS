const express = require("express");
const medicineController = require("../controllers/medicineController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);

/**
 * @swagger
 * /medicines:
 *   get:
 *     summary: List medicines with computed stock. Doctors do not receive costs.
 *     tags: [Medicines]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: field, schema: { type: string, enum: [any, name, company, formula] } }
 *       - { in: query, name: filter, schema: { type: string, enum: [all, available, low, out, near_expiry, expired] } }
 *   post:
 *     summary: Add a medicine, optionally with an opening batch (unit box for a quantity in boxes). packSize (units per box) and packPrice (box sale price, empty for packSize x salePrice) let it be sold by the box (pharmacy staff)
 *     tags: [Medicines]
 *     security: [{ x-auth-token: [] }]
 */
router.get("/", allowRoles("admin", "pharmacist", "doctor"), medicineController.list);
router.post("/", allowRoles("admin", "pharmacist"), medicineController.create);

/**
 * @swagger
 * /medicines/{id}:
 *   get:
 *     summary: One medicine with batches and computed stock
 *     tags: [Medicines]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *   put:
 *     summary: Edit details and prices (pharmacy staff). Price changes only affect new sales.
 *     tags: [Medicines]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/:id", allowRoles("admin", "pharmacist", "doctor"), medicineController.get);
router.put("/:id", allowRoles("admin", "pharmacist"), medicineController.update);

/**
 * @swagger
 * /medicines/{id}/receive:
 *   post:
 *     summary: Receive stock into a batch. unit box - quantity in boxes, purchaseCost per box (pharmacy staff)
 *     tags: [Medicines]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /medicines/{id}/movements:
 *   get:
 *     summary: Stock ledger of a medicine (pharmacy staff)
 *     tags: [Medicines]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.post("/:id/receive", allowRoles("admin", "pharmacist"), medicineController.receive);
router.get("/:id/movements", allowRoles("admin", "pharmacist"), medicineController.movements);

module.exports = router;
