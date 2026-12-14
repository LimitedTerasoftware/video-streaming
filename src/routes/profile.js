const express = require("express");
const pool = require("../db");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");

const router = express.Router();
router.use(requireAuth);

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT display_name, bio, avatar_url, category, created_at, updated_at
       FROM creator_profiles WHERE user_id = ? LIMIT 1`,
      [req.user.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: "Creator profile not found" });
    }
    return res.json({ profile: rows[0] });
  })
);

router.put(
  "/",
  asyncHandler(async (req, res) => {
    const { displayName, bio = null, avatarUrl = null, category = null } = req.body || {};
    if (
      typeof displayName !== "string" ||
      !displayName.trim() ||
      displayName.trim().length > 100
    ) {
      return res.status(400).json({ error: "Display name must be between 1 and 100 characters" });
    }
    if (bio !== null && (typeof bio !== "string" || bio.length > 5000)) {
      return res.status(400).json({ error: "Bio must be a string of at most 5000 characters" });
    }
    if (
      category !== null &&
      (typeof category !== "string" || !category.trim() || category.trim().length > 100)
    ) {
      return res.status(400).json({ error: "Category must be a string of at most 100 characters" });
    }
    if (
      avatarUrl !== null &&
      (typeof avatarUrl !== "string" ||
        avatarUrl.length > 2048 ||
        !/^https?:\/\/\S+$/i.test(avatarUrl))
    ) {
      return res.status(400).json({ error: "Avatar URL must be a valid HTTP(S) URL" });
    }

    await pool.execute(
      `INSERT INTO creator_profiles (user_id, display_name, bio, avatar_url, category)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE display_name = VALUES(display_name),
         bio = VALUES(bio), avatar_url = VALUES(avatar_url), category = VALUES(category)`,
      [
        req.user.id,
        displayName.trim(),
        bio,
        avatarUrl,
        category === null ? null : category.trim(),
      ]
    );
    const [rows] = await pool.execute(
      `SELECT display_name, bio, avatar_url, category, created_at, updated_at
       FROM creator_profiles WHERE user_id = ? LIMIT 1`,
      [req.user.id]
    );
    return res.json({ profile: rows[0] });
  })
);

module.exports = router;
