const USER_ROLE = {
  ADMIN: "admin", // runs the pharmacy and manages user accounts
  PHARMACIST: "pharmacist", // runs the pharmacy (stock, sales, orders)
  DOCTOR: "doctor",
};

// Roles that work on the pharmacy side (inventory, sales, dispensing).
const STAFF_ROLES = [USER_ROLE.ADMIN, USER_ROLE.PHARMACIST];

const DOSAGE_FORMS = [
  "Tablet",
  "Capsule",
  "Syrup",
  "Suspension",
  "Injection",
  "Drops",
  "Cream",
  "Ointment",
  "Inhaler",
  "Sachet",
  "Other",
];

// A purchase request: what the pharmacy will buy, made from a doctor's sales.
// pending -> ordered -> received, or cancelled before it is received.
const PURCHASE_REQUEST_STATUS = ["pending", "ordered", "received", "cancelled"];


module.exports = { USER_ROLE, STAFF_ROLES, DOSAGE_FORMS, PURCHASE_REQUEST_STATUS };
