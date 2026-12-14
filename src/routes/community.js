const express = require("express");
const pool = require("../db");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");

const router = express.Router();
router.use(requireAuth);

function validId(id) {
  return typeof id === "string" && /^[1-9]\d*$/.test(id);
}

router.post(
  "/posts",
  asyncHandler(async (req, res) => {
    const { kind, title, body = null, liveUrl = null, options = [] } = req.body || {};
    const kinds = ["post", "discussion", "live_qa", "poll"];
    if (!kinds.includes(kind)) {
      return res.status(400).json({ error: "Kind must be post, discussion, live_qa, or poll" });
    }
    if (typeof title !== "string" || !title.trim() || title.trim().length > 255) {
      return res.status(400).json({ error: "Title must be between 1 and 255 characters" });
    }
    if (body !== null && (typeof body !== "string" || body.length > 5000)) {
      return res.status(400).json({ error: "Body must be a string of at most 5000 characters" });
    }
    if (
      liveUrl !== null &&
      (typeof liveUrl !== "string" ||
        liveUrl.length > 2048 ||
        !/^https?:\/\/\S+$/i.test(liveUrl))
    ) {
      return res.status(400).json({ error: "Live URL must be a valid HTTP(S) URL" });
    }
    if (!Array.isArray(options)) {
      return res.status(400).json({ error: "Options must be an array" });
    }
    if (
      kind === "poll" &&
      (!Array.isArray(options) ||
        options.length < 2 ||
        options.length > 6 ||
        options.some((option) => typeof option !== "string" || !option.trim() || option.length > 255))
    ) {
      return res.status(400).json({ error: "Polls require 2-6 non-empty options (max 255 characters)" });
    }
    if (kind !== "poll" && options.length) {
      return res.status(400).json({ error: "Options are only valid for polls" });
    }

    const connection = await pool.getConnection();
    let postId;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(
        `INSERT INTO community_posts (creator_id, kind, title, body, live_url)
         VALUES (?, ?, ?, ?, ?)`,
        [req.user.id, kind, title.trim(), body, liveUrl]
      );
      postId = result.insertId.toString();
      for (const option of options) {
        await connection.execute(
          "INSERT INTO poll_options (post_id, option_text) VALUES (?, ?)",
          [postId, option.trim()]
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.status(201).json({ postId });
  })
);

router.get(
  "/posts",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    const kind = req.query.kind;
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({ error: "Page must be positive and limit must be 1-100" });
    }
    if (kind && !["post", "discussion", "live_qa", "poll"].includes(kind)) {
      return res.status(400).json({ error: "Invalid community post kind" });
    }
    const offset = (page - 1) * limit;
    const filters = kind ? "AND p.kind = ?" : "";
    const [rows] = await pool.execute(
      `SELECT p.id, p.creator_id, p.kind, p.title, p.body, p.live_url, p.created_at,
        COALESCE(cp.display_name, CONCAT('Creator ', u.id)) AS creator_name,
        (SELECT COUNT(*) FROM community_comments c WHERE c.post_id = p.id) AS comment_count,
        (SELECT COUNT(*) FROM poll_votes pv JOIN poll_options po ON po.id = pv.option_id
         WHERE po.post_id = p.id) AS vote_count
       FROM community_posts p
       JOIN users u ON u.id = p.creator_id
       LEFT JOIN creator_profiles cp ON cp.user_id = p.creator_id
       WHERE (p.creator_id = ? OR EXISTS (
         SELECT 1 FROM creator_follows f
         WHERE f.creator_id = p.creator_id AND f.follower_id = ?
       )) ${filters}
       ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
      kind
        ? [req.user.id, req.user.id, kind, limit, offset]
        : [req.user.id, req.user.id, limit, offset]
    );
    return res.json({ posts: rows, page, limit });
  })
);

router.get(
  "/posts/:id",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid post ID" });
    }
    const [posts] = await pool.execute(
      `SELECT p.id, p.creator_id, p.kind, p.title, p.body, p.live_url, p.created_at,
        COALESCE(cp.display_name, CONCAT('Creator ', u.id)) AS creator_name
       FROM community_posts p
       JOIN users u ON u.id = p.creator_id
       LEFT JOIN creator_profiles cp ON cp.user_id = p.creator_id
       WHERE p.id = ? AND (p.creator_id = ? OR EXISTS (
         SELECT 1 FROM creator_follows f
         WHERE f.creator_id = p.creator_id AND f.follower_id = ?
       )) LIMIT 1`,
      [req.params.id, req.user.id, req.user.id]
    );
    if (!posts[0]) {
      return res.status(404).json({ error: "Community post not found" });
    }
    const [options] = await pool.execute(
      `SELECT po.id, po.option_text AS text, COUNT(pv.id) AS votes
       FROM poll_options po
       LEFT JOIN poll_votes pv ON pv.option_id = po.id
       WHERE po.post_id = ? GROUP BY po.id ORDER BY po.id`,
      [req.params.id]
    );
    const [comments] = await pool.execute(
      `SELECT c.id, c.user_id, COALESCE(cp.display_name, CONCAT('Member ', u.id)) AS author,
        c.body, c.created_at
       FROM community_comments c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN creator_profiles cp ON cp.user_id = c.user_id
       WHERE c.post_id = ? ORDER BY c.created_at DESC LIMIT 100`,
      [req.params.id]
    );
    return res.json({ post: posts[0], options, comments });
  })
);

router.post(
  "/posts/:id/comments",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid post ID" });
    }
    const body = req.body && req.body.body;
    if (typeof body !== "string" || !body.trim() || body.length > 5000) {
      return res.status(400).json({ error: "Comment must be between 1 and 5000 characters" });
    }
    const [posts] = await pool.execute(
      `SELECT id FROM community_posts WHERE id = ? AND (creator_id = ? OR EXISTS (
        SELECT 1 FROM creator_follows f
        WHERE f.creator_id = community_posts.creator_id AND f.follower_id = ?
      )) LIMIT 1`,
      [req.params.id, req.user.id, req.user.id]
    );
    if (!posts[0]) {
      return res.status(404).json({ error: "Community post not found" });
    }
    const [result] = await pool.execute(
      "INSERT INTO community_comments (post_id, user_id, body) VALUES (?, ?, ?)",
      [req.params.id, req.user.id, body.trim()]
    );
    return res.status(201).json({ commentId: result.insertId.toString() });
  })
);

router.post(
  "/posts/:id/votes",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id) || !validId(String(req.body && req.body.optionId))) {
      return res.status(400).json({ error: "Valid post and option IDs are required" });
    }
    const [options] = await pool.execute(
      `SELECT po.id FROM poll_options po
       JOIN community_posts p ON p.id = po.post_id
       WHERE po.id = ? AND p.id = ? AND p.kind = 'poll'
         AND (p.creator_id = ? OR EXISTS (
           SELECT 1 FROM creator_follows f
           WHERE f.creator_id = p.creator_id AND f.follower_id = ?
         )) LIMIT 1`,
      [req.body.optionId, req.params.id, req.user.id, req.user.id]
    );
    if (!options[0]) {
      return res.status(404).json({ error: "Poll or option not found" });
    }
    try {
      await pool.execute(
        "INSERT INTO poll_votes (post_id, option_id, user_id) VALUES (?, ?, ?)",
        [req.params.id, req.body.optionId, req.user.id]
      );
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ error: "You have already voted in this poll" });
      }
      throw error;
    }
    return res.status(201).json({ message: "Vote recorded" });
  })
);

router.get(
  "/creators",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({ error: "Page must be positive and limit must be 1-100" });
    }
    const offset = (page - 1) * limit;
    const [creators] = await pool.execute(
      `SELECT cp.user_id AS id, cp.display_name, cp.bio, cp.avatar_url, cp.category,
        (SELECT COUNT(*) FROM creator_follows f WHERE f.creator_id = cp.user_id) AS followers,
        EXISTS(SELECT 1 FROM creator_follows f
          WHERE f.creator_id = cp.user_id AND f.follower_id = ?) AS is_following
       FROM creator_profiles cp
       ORDER BY followers DESC, cp.display_name LIMIT ? OFFSET ?`,
      [req.user.id, limit, offset]
    );
    return res.json({ creators, page, limit });
  })
);

router.get(
  "/creators/:creatorId",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.creatorId)) {
      return res.status(400).json({ error: "Invalid creator ID" });
    }
    const [creators] = await pool.execute(
      `SELECT cp.user_id AS id, cp.display_name, cp.bio, cp.avatar_url, cp.category,
        (SELECT COUNT(*) FROM creator_follows f WHERE f.creator_id = cp.user_id) AS followers,
        EXISTS(SELECT 1 FROM creator_follows f
          WHERE f.creator_id = cp.user_id AND f.follower_id = ?) AS is_following
       FROM creator_profiles cp WHERE cp.user_id = ? LIMIT 1`,
      [req.user.id, req.params.creatorId]
    );
    if (!creators[0]) {
      return res.status(404).json({ error: "Creator profile not found" });
    }
    return res.json({ creator: creators[0] });
  })
);

router.post(
  "/creators/:creatorId/follow",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.creatorId)) {
      return res.status(400).json({ error: "Invalid creator ID" });
    }
    if (req.params.creatorId === req.user.id) {
      return res.status(400).json({ error: "You cannot follow yourself" });
    }
    const [creators] = await pool.execute(
      "SELECT user_id FROM creator_profiles WHERE user_id = ? LIMIT 1",
      [req.params.creatorId]
    );
    if (!creators[0]) {
      return res.status(404).json({ error: "Creator profile not found" });
    }
    try {
      await pool.execute(
        "INSERT INTO creator_follows (creator_id, follower_id) VALUES (?, ?)",
        [req.params.creatorId, req.user.id]
      );
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ error: "Already following this creator" });
      }
      throw error;
    }
    return res.status(201).json({ message: "Now following creator" });
  })
);

router.delete(
  "/creators/:creatorId/follow",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.creatorId)) {
      return res.status(400).json({ error: "Invalid creator ID" });
    }
    const [result] = await pool.execute(
      "DELETE FROM creator_follows WHERE creator_id = ? AND follower_id = ?",
      [req.params.creatorId, req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "Follow not found" });
    }
    return res.status(204).end();
  })
);

router.get(
  "/members",
  asyncHandler(async (req, res) => {
    const [members] = await pool.execute(
      `SELECT m.member_id, COALESCE(cp.display_name, CONCAT('Member ', u.id)) AS member_name,
        m.tier_name, m.monthly_amount, m.currency, m.status, m.started_at
       FROM memberships m JOIN users u ON u.id = m.member_id
       LEFT JOIN creator_profiles cp ON cp.user_id = m.member_id
       WHERE m.creator_id = ? ORDER BY m.started_at DESC`,
      [req.user.id]
    );
    return res.json({ members });
  })
);

module.exports = router;
