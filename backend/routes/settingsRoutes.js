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
 *     summary: The text printed on the sale bill (shop name, address, phone, licence line, closing lines, showBatch) (pharmacy staff)
 *     tags: [Settings]
 *     security: [{ x-auth-token: [] }]
 *   put:
 *     summary: Change the bill text. Body has name (required), address, phone, licence, footer, footerNote and showBatch (admin)
 *     tags: [Settings]
 *     security: [{ x-auth-token: [] }]
 */
router.get("/receipt", allowRoles("admin", "pharmacist"), settingsController.getReceipt);
router.put("/receipt", allowRoles("admin"), settingsController.updateReceipt);

module.exports = router;
