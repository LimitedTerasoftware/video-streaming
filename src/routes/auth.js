const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const express = require("express");
const pool = require("../db");
const config = require("../config");
const { asyncHandler } = require("../middleware/errors");
const requireAuth = require("../middleware/auth");

const router = express.Router();

function validateCredentials(email, password) {
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "A valid email is required";
  }
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    return "Password must be between 8 and 72 bytes";
  }
  return null;
}

function createToken(user) {
  return jwt.sign({ email: user.email }, config.jwtSecret, {
    subject: String(user.id),
    expiresIn: config.jwtExpiresIn,
  });
}

router.post(
  "/register",
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    const validationError = validateCredentials(email, password);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (Array.from(normalizedEmail).length > 191) {
      return res.status(400).json({ error: "Email must be at most 191 characters" });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const [result] = await pool.execute(
        "INSERT INTO users (email, password_hash) VALUES (?, ?)",
        [normalizedEmail, passwordHash]
      );
      const user = { id: result.insertId.toString(), email: normalizedEmail };
      return res.status(201).json({
        user,
        token: createToken(user),
        tokenType: "Bearer",
      });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ error: "An account with this email already exists" });
      }
      throw error;
    }
  })
);

router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || typeof password !== "string") {
      return res.status(400).json({ error: "Email and password are required" });
    }

    const [rows] = await pool.execute(
      "SELECT id, email, password_hash FROM users WHERE email = ? LIMIT 1",
      [email.trim().toLowerCase()]
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const publicUser = { id: user.id.toString(), email: user.email };
    return res.json({
      user: publicUser,
      token: createToken(publicUser),
      tokenType: "Bearer",
    });
  })
);

router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.execute(
      "SELECT id, email, created_at FROM users WHERE id = ? LIMIT 1",
      [req.user.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: "User not found" });
    }
    return res.json({
      user: {
        id: rows[0].id.toString(),
        email: rows[0].email,
        createdAt: rows[0].created_at,
      },
    });
  })
);

module.exports = router;
