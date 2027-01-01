const express = require("express");
const vendorController = require("../controllers/vendorController");
const verifyToken = require("../middleware/authMiddleware");
const allowRoles = require("../middleware/roleMiddleware");

const router = express.Router();
router.use(verifyToken, allowRoles("admin"));

/**
 * @swagger
 * /vendors/medicines:
 *   get:
 *     summary: "Medicines with the vendors who supply them, their prices, the default and the vendor a new request picks (admin)"
 *     tags: [Vendors]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: vendorId, schema: { type: string } }
 *       - { in: query, name: company, schema: { type: string } }
 *       - { in: query, name: formula, schema: { type: string } }
 *       - { in: query, name: search, schema: { type: string } }
 * /vendors/options:
 *   get:
 *     summary: "For a new purchase request: each medicine's vendors and the one picked (default, else lowest price) (admin)"
 *     tags: [Vendors]
 *     security: [{ x-auth-token: [] }]
 *     parameters:
 *       - { in: query, name: medicineIds, schema: { type: string }, description: comma separated }
 *       - { in: query, name: companies, schema: { type: string }, description: "comma separated, for new medicines" }
 * /vendors/{id}/companies:
 *   put:
 *     summary: "The companies (GSK, Abbott...) whose medicines a vendor supplies (admin)"
 *     tags: [Vendors]
 *     security: [{ x-auth-token: [] }]
 * /vendors/{id}/prices:
 *   put:
 *     summary: "A vendor's price per unit for medicines; null clears it (admin)"
 *     tags: [Vendors]
 *     security: [{ x-auth-token: [] }]
 * /vendors/{id}/default:
 *   put:
 *     summary: "Make a vendor the default for a medicine, or not (admin)"
 *     tags: [Vendors]
 *     security: [{ x-auth-token: [] }]
 */
router.get("/medicines", vendorController.medicines);
router.get("/options", vendorController.options);
router.put("/:id/companies", vendorController.setCompanies);
router.put("/:id/prices", vendorController.setPrices);
router.put("/:id/default", vendorController.setDefault);

module.exports = router;
