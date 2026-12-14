const jwt = require("jsonwebtoken");
const config = require("../config");

function requireAuth(req, res, next) {
  const authorization = req.get("authorization");
  const match = authorization && authorization.match(/^Bearer ([^\s]+)$/i);

  if (!match) {
    return res.status(401).json({ error: "A bearer token is required" });
  }

  try {
    const payload = jwt.verify(match[1], config.jwtSecret);
    if (!payload || typeof payload !== "object" || typeof payload.sub !== "string") {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
    req.user = { id: payload.sub };
    return next();
  } catch (error) {
    if (error.name === "TokenExpiredError" || error.name === "JsonWebTokenError") {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
    return next(error);
  }
}

module.exports = requireAuth;
