// Errors carry an HTTP status and a message the user can read. The error
// middleware turns them into { success: false, message } responses, which is
// what the frontend's call() shows in a toast.
const { serialize } = require("./serialize");

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const notFound = (what) => {
  throw new ApiError(404, `${what} not found`);
};
const invalid = (message) => {
  throw new ApiError(422, message);
};
const conflict = (message) => {
  throw new ApiError(409, message);
};
const forbidden = (message = "You do not have access to this action") => {
  throw new ApiError(403, message);
};

// Every successful response uses the same envelope as the HVAC API.
const ok = (res, data, message) =>
  res.status(200).json({ success: true, message, data: serialize(data) });

// Express 4 does not catch rejected promises: wrap every async controller.
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Wrap every function of a controller module with asyncHandler. */
const wrapAll = (controller) =>
  Object.fromEntries(Object.entries(controller).map(([k, fn]) => [k, asyncHandler(fn)]));

module.exports = { ApiError, notFound, invalid, conflict, forbidden, ok, asyncHandler, wrapAll };
