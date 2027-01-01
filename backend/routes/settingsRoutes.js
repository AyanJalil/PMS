const express = require("express");
const settingsController = require("../controllers/settingsController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);

/**
 * @swagger
 * /settings/receipt:
 *   get:
 *     summary: The printed sale bill (logo, shop name, address, phone, licence line, closing lines, showBatch) and maxDiscountPercent, the highest POS discount (pharmacy staff)
 *     tags: [Settings]
 *     security: [{ x-auth-token: [] }]
 *   put:
 *     summary: "Change the bill text. Body has name (required), address, phone, licence, footer, footerNote, showBatch, logo (PNG/JPEG/WebP data URL up to 300 KB, \"\" removes it, kept when left out), layout ({ rows: [[field, field?]], columns }: fields logo, shop, invoiceNo, date, cashier, time, patient, doctor, items, totals, returns, footer; columns sn, item, qty, price, amount; kept when left out) and maxDiscountPercent (0-100, kept when left out) (admin)"
 *     tags: [Settings]
 *     security: [{ x-auth-token: [] }]
 */
router.get("/receipt", allowRoles("admin", "pharmacist"), settingsController.getReceipt);
router.put("/receipt", allowRoles("admin"), settingsController.updateReceipt);

module.exports = router;
