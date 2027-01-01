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
 *     summary: "The shift the user works under, with its live figures, or null: their own open shift (counter cash or bill); for an admin the open cash counter. A cash counter has opening cash, sales, refunds, cash in and out and expected cash; a bill counter the bills it sent (pharmacy staff)"
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/history:
 *   get:
 *     summary: Shift records (closings), newest first; optional from and to dates (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/open:
 *   get:
 *     summary: Every open shift, the cash counter and bill counters (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 *   post:
 *     summary: "Start a shift. Body has shift (morning or evening), counter (cash, the default, or bill) and openingCash (cash counter only), the cash already in the drawer. One cash counter at a time and one open shift per pharmacist; any number of bill counters (pharmacy staff)"
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/moves:
 *   post:
 *     summary: Cash put in or taken out of the open drawer. Body has type (in or out), amount, note (needed for out) and clientRequestId. Cash counter or admin only (pharmacy staff)
 *     tags: [Drawer]
 *     security: [{ x-auth-token: [] }]
 * /drawer/close:
 *   post:
 *     summary: "Close the shift. Body has countedCash (cash counter only) and note; the difference from the expected cash is saved. The pharmacist's own shift; an admin closes the cash counter, or any open shift given its id (pharmacy staff)"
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
router.get("/open", STAFF, drawerController.openList);
router.post("/open", STAFF, drawerController.open);
router.post("/moves", STAFF, drawerController.move);
router.post("/close", STAFF, drawerController.close);
router.get("/:id", STAFF, drawerController.get);

module.exports = router;
