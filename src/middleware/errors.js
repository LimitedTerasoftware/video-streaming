function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function notFound(req, res) {
  return res.status(404).json({ error: "Route not found" });
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error.status && error.status < 500) {
    return res.status(error.status).json({ error: error.message });
  }

  console.error("Unhandled API error", error);
  return res.status(500).json({ error: "Internal server error" });
}

module.exports = { asyncHandler, notFound, errorHandler };
