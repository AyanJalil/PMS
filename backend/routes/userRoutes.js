const express = require("express");
const userController = require("../controllers/userController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken);

/**
 * @swagger
 * /users/doctors:
 *   get:
 *     summary: Active doctors, to pick on a sale or a doctor record (pharmacy staff)
 *     tags: [Users]
 *     security: [{ x-auth-token: [] }]
 */
router.get("/doctors", allowRoles("admin", "pharmacist"), userController.doctors);

// Everything else is user management, for admins only.
router.use(allowRoles("admin"));

/**
 * @swagger
 * /users:
 *   get:
 *     summary: List user accounts (admin)
 *     tags: [Users]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: role, schema: { type: string, enum: [all, admin, pharmacist, doctor] } }
 *   post:
 *     summary: Add a doctor, pharmacist or admin (admin)
 *     tags: [Users]
 *     security: [{ x-auth-token: [] }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, role, password]
 *             properties:
 *               name: { type: string }
 *               email: { type: string }
 *               role: { type: string, enum: [admin, pharmacist, doctor] }
 *               password: { type: string, minLength: 6 }
 * /users/{id}:
 *   put:
 *     summary: Edit name, email, role or enable/disable an account (admin). Changing role or disabling signs the user out.
 *     tags: [Users]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 * /users/{id}/password:
 *   put:
 *     summary: Set a new password for a user (admin). Signs them out on other devices.
 *     tags: [Users]
 *     security: [{ x-auth-token: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 */
router.get("/", userController.list);
router.post("/", userController.create);
router.put("/:id", userController.update);
router.put("/:id/password", userController.resetPassword);

module.exports = router;
