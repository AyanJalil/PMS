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
 *     summary: "Sales / invoices by day or date range; optional search, doctorId, paymentMethod (cash, card, easypaisa, jazzcash or bank) and soldBy (me or a user id). Pharmacists get no costs or profit (pharmacy staff)"
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: date, schema: { type: string, example: "2026-12-23" } }
 *       - { in: query, name: from, schema: { type: string } }
 *       - { in: query, name: to, schema: { type: string } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: doctorId, schema: { type: string } }
 *   post:
 *     summary: "Sale. Optional patientId and doctorId (whose prescription it was), paymentMethod (cash by default; card, easypaisa, jazzcash or bank), cashReceived for cash and paymentRef (transaction no.) for the others. Each item has medicineId, quantity (loose units) and boxes (whole boxes, at the box price). A bill discount is discountPercent or discount (Rs), at most maxDiscountPercent of the bill (Bill Settings, 10% by default); it is spread over the lines. billId pays a pending bill from the bill counter (it becomes this sale; a bill is paid once). Validates stock, deducts it and returns the invoice. Needs the cash counter: a pharmacist on it, or an admin while it is open (pharmacy staff)"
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
 * /sales/next-number:
 *   get:
 *     summary: The invoice number the next sale should get, as a preview for the sale screen (pharmacy staff)
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 * /sales/{id}:
 *   get:
 *     summary: One invoice with its returns (pharmacy staff)
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /sales/{id}/returns:
 *   post:
 *     summary: Customer return against this invoice. Body has items (medicineId, quantity in loose units and boxes for a line sold by the box), an optional reason and clientRequestId. Puts the stock back into the batches sold from and returns the updated invoice (pharmacy staff)
 *     tags: [Sales]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/", allowRoles("admin", "pharmacist"), saleController.list);
router.post("/", allowRoles("admin", "pharmacist"), saleController.create);
router.get("/by-medicine", allowRoles("admin", "pharmacist"), saleController.byMedicine);
router.get("/next-number", allowRoles("admin", "pharmacist"), saleController.nextNumber);
router.get("/:id", allowRoles("admin", "pharmacist"), saleController.get);
router.post("/:id/returns", allowRoles("admin", "pharmacist"), saleController.createReturn);

module.exports = router;
