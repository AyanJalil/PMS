const express = require("express");
const authController = require("../controllers/authController");
const verifyToken = require("../middleware/authMiddleware");

const router = express.Router();

/**
 * @swagger
 * /auth/login:
 *   post:
 *     summary: Sign in; returns a token for the x-auth-token header and the user (with role)
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email: { type: string }
 *               password: { type: string }
 *     responses:
 *       200: { description: Login successful }
 *       401: { description: Invalid email or password }
 */
router.post("/login", authController.login);

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: End the current session
 *     tags: [Auth]
 *     security: [{ x-auth-token: [] }]
 */
router.post("/logout", verifyToken, authController.logout);

/**
 * @swagger
 * /auth/me:
 *   get:
 *     summary: The signed-in user
 *     tags: [Auth]
 *     security: [{ x-auth-token: [] }]
 */
router.get("/me", verifyToken, authController.me);

module.exports = router;
