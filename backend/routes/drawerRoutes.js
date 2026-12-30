const express = require("express");
const drawerController = require("../controllers/drawerController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);
const STAFF = allowRoles("admin", "pharmacist");

/**
 * @swagger
 * /drawer:
 *   get:
 *     summary: The open cash drawer with its live balance (opening cash, sales, refunds, cash in and out, expected cash), or null (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/history:
 *   get:
 *     summary: Shift records (closings), newest first; optional from and to dates (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/open:
 *   post:
 *     summary: Start a shift. Body has shift (morning or evening) and openingCash, the cash already in the drawer. Only one shift can be open (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/moves:
 *   post:
 *     summary: Cash put in or taken out of the open drawer. Body has type (in or out), amount, note (needed for out) and clientRequestId (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/close:
 *   post:
 *     summary: Close the shift with the cash counted. Body has countedCash and note; the difference from the expected cash is saved. Only the pharmacist on the shift or an admin (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/{id}:
 *   get:
 *     summary: One drawer session (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/", STAFF, drawerController.current);
router.get("/history", STAFF, drawerController.history);
router.post("/open", STAFF, drawerController.open);
router.post("/moves", STAFF, drawerController.move);
router.post("/close", STAFF, drawerController.close);
router.get("/:id", STAFF, drawerController.get);

module.exports = router;
