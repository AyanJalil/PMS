const { ApiError } = require("../helpers/http");

const fail = (res, status, message) => res.status(status).json({ success: false, message, data: null });

// Every error becomes { success: false, message }. Unexpected errors are
// logged and get a generic message: no stack traces reach the client.
function errorHandler(err, req, res, _next) {
  if (err instanceof ApiError) return fail(res, err.status, err.message);
  if (err?.type === "entity.parse.failed") return fail(res, 400, "The request body is not valid JSON.");
  if (err?.type === "entity.too.large") return fail(res, 413, "The request is too large.");
  if (err?.name === "ValidationError" || err?.name === "CastError")
    return fail(res, 422, "Some of the submitted values are not valid.");
  if (err?.code === 11000) return fail(res, 409, "This record already exists.");
  console.error(err);
  return fail(res, 500, "Something went wrong on the server. Please try again.");
}

function notFoundRoute(req, res) {
  fail(res, 404, "Endpoint not found.");
}

module.exports = { errorHandler, notFoundRoute };
