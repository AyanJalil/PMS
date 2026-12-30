const USER_ROLE = {
  ADMIN: "admin", // runs the pharmacy and manages user accounts
  PHARMACIST: "pharmacist", // runs the pharmacy (stock, sales, orders)
  DOCTOR: "doctor",
  VENDOR: "vendor", // supplier: sees the orders sent to them and marks them dispatched
};

// Roles that work on the pharmacy side (inventory, sales, dispensing).
const STAFF_ROLES = [USER_ROLE.ADMIN, USER_ROLE.PHARMACIST];

// Work shifts: the pharmacist picks one when starting a shift at the POS.
const SHIFTS = ["morning", "evening"];

// How a customer paid. Only cash goes into the drawer.
const PAYMENT_METHODS = ["cash", "card", "easypaisa", "jazzcash", "bank"];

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
// pending -> ordered (sent to a vendor) -> dispatched (by the vendor) -> received,
// or cancelled before it is received.
// Vendor orders (made by the admin): pending -> ordered (sent to a vendor) ->
// accepted (vendor) -> dispatched (vendor, with a bill) -> received.
// Doctor requests (made by a doctor): pending -> approved -> received.
const PURCHASE_REQUEST_STATUS = ["pending", "approved", "ordered", "accepted", "dispatched", "received", "cancelled"];
const PURCHASE_REQUEST_SOURCES = ["staff", "doctor"];
const VENDOR_PAYMENT_STATUS = ["pending", "paid"];


module.exports = { USER_ROLE, STAFF_ROLES, SHIFTS, PAYMENT_METHODS, DOSAGE_FORMS, PURCHASE_REQUEST_STATUS, PURCHASE_REQUEST_SOURCES, VENDOR_PAYMENT_STATUS };
