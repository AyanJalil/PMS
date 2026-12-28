const express = require("express");
const doctorRecordController = require("../controllers/doctorRecordController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);

/**
 * @swagger
 * /doctor-records:
 *   get:
 *     summary: Medicines sold on a doctor's prescriptions in a period, without patient details. Doctors get their own; staff choose doctorId (empty = all doctors).
 *     tags: [Doctor records]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: from, required: true, schema: { type: string, example: "2026-11-01" } }
 *       - { in: query, name: to, required: true, schema: { type: string, example: "2026-11-30" } }
 *       - { in: query, name: doctorId, schema: { type: string } }
 */
router.get("/", allowRoles("admin", "pharmacist", "doctor"), doctorRecordController.get);

module.exports = router;
