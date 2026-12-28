const express = require("express");
const patientController = require("../controllers/patientController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);

/**
 * @swagger
 * /patients:
 *   get:
 *     summary: Search patients by name, phone or ID
 *     tags: [Patients]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: query, name: search, schema: { type: string } }]
 *   post:
 *     summary: Create a patient (pharmacy staff or doctor)
 *     tags: [Patients]
 *     security: [{ x-auth-token: [] }]
 * /patients/{id}:
 *   put:
 *     summary: Edit a patient (pharmacy staff)
 *     tags: [Patients]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /patients/{id}/history:
 *   get:
 *     summary: Patient-wise sales and doctor orders (pharmacy staff)
 *     tags: [Patients]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/", allowRoles("admin", "pharmacist", "doctor"), patientController.list);
router.post("/", allowRoles("admin", "pharmacist", "doctor"), patientController.create);
router.put("/:id", allowRoles("admin", "pharmacist"), patientController.update);
router.get("/:id/history", allowRoles("admin", "pharmacist"), patientController.history);

module.exports = router;
