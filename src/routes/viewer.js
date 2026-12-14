const express = require("express");
const pool = require("../db");
const config = require("../config");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");

const router = express.Router();
router.use(requireAuth);

function validId(id) {
  return typeof id === "string" && /^[1-9]\d*$/.test(id);
}

function embedUrl(guid) {
  return `https://iframe.mediadelivery.net/embed/${encodeURIComponent(
    config.bunny.libraryId
  )}/${encodeURIComponent(guid)}`;
}

async function findAccessibleVideo(videoId, viewerId) {
  const [rows] = await pool.execute(
    `SELECT v.id, v.user_id, v.access_level,
      EXISTS(SELECT 1 FROM memberships m
        WHERE m.creator_id = v.user_id AND m.member_id = ? AND m.status = 'active')
        AS is_member
     FROM videos v WHERE v.id = ? AND v.upload_status = 'uploaded' LIMIT 1`,
    [viewerId, videoId]
  );
  return rows[0] || null;
}

function canAccessVideo(video) {
  return video.access_level !== "members" || Boolean(video.is_member);
}

router.get(
  "/interest-categories",
  asyncHandler(async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT c.id, c.name,
        (SELECT COUNT(*) FROM creator_profiles cp WHERE cp.category = c.name) AS creator_count,
        (SELECT COUNT(*) FROM videos v
         WHERE v.category = c.name AND v.upload_status = 'uploaded') AS video_count
       FROM interest_categories c ORDER BY c.display_order, c.name`
    );
    return res.json({ categories: rows });
  })
);

router.get(
  "/interests",
  asyncHandler(async (req, res) => {
    const [rows] = await pool.execute(
      "SELECT category FROM viewer_interests WHERE user_id = ? ORDER BY category",
      [req.user.id]
    );
    return res.json({ interests: rows.map((row) => row.category) });
  })
);

router.put(
  "/interests",
  asyncHandler(async (req, res) => {
    const interests = req.body && req.body.interests;
    if (
      !Array.isArray(interests) ||
      interests.length < 1 ||
      interests.length > 10 ||
      interests.some(
        (interest) =>
          typeof interest !== "string" || !interest.trim() || interest.trim().length > 100
      )
    ) {
      return res.status(400).json({
        error: "Choose between 1 and 10 non-empty interest categories (max 100 characters)",
      });
    }
    const normalized = [...new Set(interests.map((interest) => interest.trim()))];
    if (normalized.length !== interests.length) {
      return res.status(400).json({ error: "Interest categories must be unique" });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute("DELETE FROM viewer_interests WHERE user_id = ?", [req.user.id]);
      for (const category of normalized) {
        await connection.execute(
          "INSERT INTO viewer_interests (user_id, category) VALUES (?, ?)",
          [req.user.id, category]
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.json({ interests: normalized });
  })
);

router.get(
  "/home",
  asyncHandler(async (req, res) => {
    const [interests] = await pool.execute(
      "SELECT category FROM viewer_interests WHERE user_id = ? ORDER BY category",
      [req.user.id]
    );
    const [videos] = await pool.execute(
      `SELECT v.id, v.title, v.description, v.category, v.access_level,
        v.bunny_guid, v.series_id, s.title AS series_title,
        cp.user_id AS creator_id,
        COALESCE(cp.display_name, CONCAT('Creator ', u.id)) AS creator_name,
        EXISTS(SELECT 1 FROM memberships m
          WHERE m.creator_id = v.user_id AND m.member_id = ? AND m.status = 'active')
          AS is_member
       FROM videos v
       JOIN users u ON u.id = v.user_id
       LEFT JOIN creator_profiles cp ON cp.user_id = v.user_id
       LEFT JOIN series s ON s.id = v.series_id
       WHERE v.upload_status = 'uploaded'
         AND (v.user_id = ? OR EXISTS (
           SELECT 1 FROM creator_follows f
           WHERE f.creator_id = v.user_id AND f.follower_id = ?
         ) OR EXISTS (
           SELECT 1 FROM viewer_interests i
           WHERE i.user_id = ? AND (i.category = v.category OR i.category = cp.category)
         ))
       ORDER BY v.created_at DESC LIMIT 30`,
      [req.user.id, req.user.id, req.user.id, req.user.id]
    );
    const feed = videos.map((video) => {
      const locked = video.access_level === "members" && !video.is_member;
      return {
        id: video.id.toString(),
        title: video.title,
        description: video.description,
        category: video.category,
        creatorId: video.creator_id ? video.creator_id.toString() : null,
        creatorName: video.creator_name,
        seriesId: video.series_id ? video.series_id.toString() : null,
        seriesTitle: video.series_title,
        memberOnly: video.access_level === "members",
        locked,
        ...(locked ? {} : { embedUrl: embedUrl(video.bunny_guid) }),
      };
    });

    const [continueWatching] = await pool.execute(
      `SELECT p.video_id, p.position_seconds, p.duration_seconds, p.updated_at,
        v.title, v.bunny_guid, v.access_level, v.user_id AS creator_id,
        COALESCE(cp.display_name, CONCAT('Creator ', u.id)) AS creator_name,
        EXISTS(SELECT 1 FROM memberships m
          WHERE m.creator_id = v.user_id AND m.member_id = ? AND m.status = 'active')
          AS is_member
       FROM video_progress p
       JOIN videos v ON v.id = p.video_id
       JOIN users u ON u.id = v.user_id
       LEFT JOIN creator_profiles cp ON cp.user_id = v.user_id
       WHERE p.viewer_id = ? AND p.completed_at IS NULL
         AND v.upload_status = 'uploaded'
       ORDER BY p.updated_at DESC LIMIT 10`,
      [req.user.id, req.user.id]
    );
    const resume = continueWatching
      .filter((video) => video.access_level !== "members" || video.is_member)
      .map((video) => ({
        videoId: video.video_id.toString(),
        title: video.title,
        creatorId: video.creator_id.toString(),
        creatorName: video.creator_name,
        positionSeconds: video.position_seconds,
        durationSeconds: video.duration_seconds,
        updatedAt: video.updated_at,
        embedUrl: embedUrl(video.bunny_guid),
      }));
    return res.json({
      interests: interests.map((row) => row.category),
      feed,
      continueWatching: resume,
    });
  })
);

router.get(
  "/creators",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    const query = typeof req.query.query === "string" ? req.query.query.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({ error: "Page must be positive and limit must be 1-100" });
    }
    const filters = [];
    const params = [req.user.id];
    if (query) {
      filters.push("(cp.display_name LIKE ? OR cp.bio LIKE ?)");
      const term = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      params.push(term, term);
    }
    if (category) {
      filters.push("cp.category = ?");
      params.push(category);
    }
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    params.push(limit, (page - 1) * limit);
    const [creators] = await pool.execute(
      `SELECT cp.user_id AS id, cp.display_name, cp.bio, cp.avatar_url, cp.category,
        (SELECT COUNT(*) FROM creator_follows f WHERE f.creator_id = cp.user_id) AS followers,
        EXISTS(SELECT 1 FROM creator_follows f
          WHERE f.creator_id = cp.user_id AND f.follower_id = ?) AS is_following
       FROM creator_profiles cp ${where}
       ORDER BY followers DESC, cp.display_name LIMIT ? OFFSET ?`,
      params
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
    const [profiles] = await pool.execute(
      `SELECT cp.user_id AS id, cp.display_name, cp.bio, cp.avatar_url, cp.category,
        (SELECT COUNT(*) FROM creator_follows f WHERE f.creator_id = cp.user_id) AS followers,
        EXISTS(SELECT 1 FROM creator_follows f
          WHERE f.creator_id = cp.user_id AND f.follower_id = ?) AS is_following
       FROM creator_profiles cp WHERE cp.user_id = ? LIMIT 1`,
      [req.user.id, req.params.creatorId]
    );
    if (!profiles[0]) {
      return res.status(404).json({ error: "Creator profile not found" });
    }
    const [series] = await pool.execute(
      `SELECT s.id, s.title, s.description, s.category, s.cover_image_url,
        COUNT(v.id) AS episode_count
       FROM series s
       LEFT JOIN videos v ON v.series_id = s.id AND v.upload_status = 'uploaded'
       WHERE s.user_id = ? GROUP BY s.id ORDER BY s.created_at DESC`,
      [req.params.creatorId]
    );
    const [tiers] = await pool.execute(
      `SELECT t.id, t.name, t.description, t.monthly_amount, t.currency,
        (SELECT COUNT(*) FROM membership_tier_perks p WHERE p.tier_id = t.id) AS perk_count
       FROM membership_tiers t
       WHERE t.creator_id = ? AND t.is_active = 1
       ORDER BY t.monthly_amount, t.id`,
      [req.params.creatorId]
    );
    return res.json({ creator: profiles[0], series, membershipTiers: tiers });
  })
);

router.get(
  "/series/:seriesId",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.seriesId)) {
      return res.status(400).json({ error: "Invalid series ID" });
    }
    const [seriesRows] = await pool.execute(
      `SELECT s.id, s.title, s.description, s.category, s.cover_image_url, s.user_id AS creator_id,
        COALESCE(cp.display_name, CONCAT('Creator ', u.id)) AS creator_name,
        EXISTS(SELECT 1 FROM memberships m
          WHERE m.creator_id = s.user_id AND m.member_id = ? AND m.status = 'active') AS is_member
       FROM series s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN creator_profiles cp ON cp.user_id = s.user_id
       WHERE s.id = ? LIMIT 1`,
      [req.user.id, req.params.seriesId]
    );
    if (!seriesRows[0]) {
      return res.status(404).json({ error: "Series not found" });
    }
    const series = seriesRows[0];
    const [episodes] = await pool.execute(
      `SELECT id, title, description, lesson_order, bunny_guid, access_level
       FROM videos WHERE series_id = ? AND upload_status = 'uploaded'
       ORDER BY lesson_order IS NULL, lesson_order, id`,
      [req.params.seriesId]
    );
    return res.json({
      series: {
        id: series.id.toString(),
        title: series.title,
        description: series.description,
        category: series.category,
        coverImageUrl: series.cover_image_url,
        creatorId: series.creator_id.toString(),
        creatorName: series.creator_name,
        isMember: Boolean(series.is_member),
      },
      episodes: episodes.map((episode) => {
        const locked = episode.access_level === "members" && !series.is_member;
        return {
          id: episode.id.toString(),
          title: episode.title,
          description: episode.description,
          position: episode.lesson_order,
          memberOnly: episode.access_level === "members",
          locked,
          ...(!locked ? { embedUrl: embedUrl(episode.bunny_guid) } : {}),
        };
      }),
      membershipRequired: episodes.some(
        (episode) => episode.access_level === "members" && !series.is_member
      ),
    });
  })
);

router.get(
  "/videos/:videoId",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const [videos] = await pool.execute(
      `SELECT v.id, v.title, v.description, v.access_level, v.bunny_guid, v.series_id,
        v.lesson_order, v.user_id AS creator_id,
        COALESCE(cp.display_name, CONCAT('Creator ', u.id)) AS creator_name,
        (SELECT COUNT(*) FROM video_likes l WHERE l.video_id = v.id) AS like_count,
        (SELECT COUNT(*) FROM video_comments c WHERE c.video_id = v.id) AS comment_count,
        EXISTS(SELECT 1 FROM video_likes l
          WHERE l.video_id = v.id AND l.user_id = ?) AS is_liked,
        EXISTS(SELECT 1 FROM memberships m
          WHERE m.creator_id = v.user_id AND m.member_id = ? AND m.status = 'active') AS is_member
       FROM videos v
       JOIN users u ON u.id = v.user_id
       LEFT JOIN creator_profiles cp ON cp.user_id = v.user_id
       WHERE v.id = ? AND v.upload_status = 'uploaded' LIMIT 1`,
      [req.user.id, req.user.id, req.params.videoId]
    );
    if (!videos[0]) {
      return res.status(404).json({ error: "Video not found" });
    }
    const video = videos[0];
    if (video.access_level === "members" && !video.is_member) {
      return res.status(403).json({
        error: "An active creator membership is required to watch this video",
        code: "MEMBERSHIP_REQUIRED",
      });
    }
    let nextEpisode = null;
    if (video.series_id) {
      const [next] = await pool.execute(
        `SELECT id, title FROM videos
         WHERE series_id = ? AND upload_status = 'uploaded'
           AND (lesson_order > ? OR (lesson_order = ? AND id > ?))
         ORDER BY lesson_order IS NULL, lesson_order, id LIMIT 1`,
        [video.series_id, video.lesson_order || 0, video.lesson_order || 0, video.id]
      );
      if (next[0]) {
        nextEpisode = { id: next[0].id.toString(), title: next[0].title };
      }
    }
    return res.json({
      video: {
        id: video.id.toString(),
        title: video.title,
        description: video.description,
        creatorId: video.creator_id.toString(),
        creatorName: video.creator_name,
        seriesId: video.series_id ? video.series_id.toString() : null,
        position: video.lesson_order,
        likes: video.like_count,
        comments: video.comment_count,
        isLiked: Boolean(video.is_liked),
        embedUrl: embedUrl(video.bunny_guid),
        nextEpisode,
      },
    });
  })
);

router.put(
  "/videos/:videoId/likes",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const video = await findAccessibleVideo(req.params.videoId, req.user.id);
    if (!video) {
      return res.status(404).json({ error: "Video not found" });
    }
    if (!canAccessVideo(video)) {
      return res.status(403).json({ error: "An active creator membership is required" });
    }
    await pool.execute(
      "INSERT IGNORE INTO video_likes (video_id, user_id) VALUES (?, ?)",
      [req.params.videoId, req.user.id]
    );
    return res.json({ liked: true });
  })
);

router.delete(
  "/videos/:videoId/likes",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const video = await findAccessibleVideo(req.params.videoId, req.user.id);
    if (!video) {
      return res.status(404).json({ error: "Video not found" });
    }
    if (!canAccessVideo(video)) {
      return res.status(403).json({ error: "An active creator membership is required" });
    }
    const [result] = await pool.execute(
      "DELETE FROM video_likes WHERE video_id = ? AND user_id = ?",
      [req.params.videoId, req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "Video like not found" });
    }
    return res.status(204).end();
  })
);

router.get(
  "/videos/:videoId/comments",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const video = await findAccessibleVideo(req.params.videoId, req.user.id);
    if (!video) {
      return res.status(404).json({ error: "Video not found" });
    }
    if (!canAccessVideo(video)) {
      return res.status(403).json({ error: "An active creator membership is required" });
    }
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
    const [comments] = await pool.execute(
      `SELECT c.id, COALESCE(cp.display_name, CONCAT('Viewer ', u.id)) AS author,
        c.body, c.created_at
       FROM video_comments c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN creator_profiles cp ON cp.user_id = c.user_id
       WHERE c.video_id = ? ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
      [req.params.videoId, limit, (page - 1) * limit]
    );
    return res.json({ comments, page, limit });
  })
);

router.post(
  "/videos/:videoId/comments",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const body = req.body && req.body.body;
    if (typeof body !== "string" || !body.trim() || body.length > 5000) {
      return res.status(400).json({ error: "Comment must be between 1 and 5000 characters" });
    }
    const video = await findAccessibleVideo(req.params.videoId, req.user.id);
    if (!video) {
      return res.status(404).json({ error: "Video not found" });
    }
    if (!canAccessVideo(video)) {
      return res.status(403).json({ error: "An active creator membership is required" });
    }
    const [result] = await pool.execute(
      "INSERT INTO video_comments (video_id, user_id, body) VALUES (?, ?, ?)",
      [req.params.videoId, req.user.id, body.trim()]
    );
    return res.status(201).json({ commentId: result.insertId.toString() });
  })
);

router.post(
  "/videos/:videoId/views",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const [videos] = await pool.execute(
      `SELECT v.id, v.user_id, v.access_level,
        EXISTS(SELECT 1 FROM memberships m
          WHERE m.creator_id = v.user_id AND m.member_id = ? AND m.status = 'active') AS is_member
       FROM videos v WHERE v.id = ? AND v.upload_status = 'uploaded' LIMIT 1`,
      [req.user.id, req.params.videoId]
    );
    if (!videos[0]) {
      return res.status(404).json({ error: "Video not found" });
    }
    if (videos[0].access_level === "members" && !videos[0].is_member) {
      return res.status(403).json({ error: "An active creator membership is required" });
    }
    await pool.execute("INSERT INTO video_views (video_id, viewer_id) VALUES (?, ?)", [
      req.params.videoId,
      req.user.id,
    ]);
    return res.status(201).json({ message: "Video view recorded" });
  })
);

router.put(
  "/videos/:videoId/progress",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const positionSeconds = req.body && req.body.positionSeconds;
    const durationSeconds = req.body && req.body.durationSeconds;
    if (
      !Number.isInteger(positionSeconds) ||
      positionSeconds < 0 ||
      positionSeconds > 4294967295 ||
      (durationSeconds !== undefined &&
        durationSeconds !== null &&
        (!Number.isInteger(durationSeconds) ||
          durationSeconds < 1 ||
          durationSeconds > 4294967295 ||
          positionSeconds > durationSeconds))
    ) {
      return res.status(400).json({ error: "Provide valid playback position and duration seconds" });
    }
    const [videos] = await pool.execute(
      `SELECT v.id, v.user_id, v.access_level,
        EXISTS(SELECT 1 FROM memberships m
          WHERE m.creator_id = v.user_id AND m.member_id = ? AND m.status = 'active') AS is_member
       FROM videos v WHERE v.id = ? AND v.upload_status = 'uploaded' LIMIT 1`,
      [req.user.id, req.params.videoId]
    );
    if (!videos[0]) {
      return res.status(404).json({ error: "Video not found" });
    }
    if (videos[0].access_level === "members" && !videos[0].is_member) {
      return res.status(403).json({ error: "An active creator membership is required" });
    }
    const completed =
      durationSeconds !== undefined &&
      durationSeconds !== null &&
      positionSeconds >= durationSeconds;
    await pool.execute(
      `INSERT INTO video_progress
        (video_id, viewer_id, position_seconds, duration_seconds, completed_at)
       VALUES (?, ?, ?, ?, ${completed ? "CURRENT_TIMESTAMP" : "NULL"})
       ON DUPLICATE KEY UPDATE position_seconds = VALUES(position_seconds),
         duration_seconds = VALUES(duration_seconds),
         completed_at = ${completed ? "CURRENT_TIMESTAMP" : "NULL"}`,
      [
        req.params.videoId,
        req.user.id,
        positionSeconds,
        durationSeconds === undefined ? null : durationSeconds,
      ]
    );
    return res.json({ message: "Playback progress saved", completed });
  })
);

router.get(
  "/memberships",
  asyncHandler(async (req, res) => {
    const status = req.query.status;
    if (status && !["pending", "active", "cancelled", "expired"].includes(status)) {
      return res.status(400).json({ error: "Invalid membership status" });
    }
    const [memberships] = await pool.execute(
      `SELECT m.id, m.creator_id, m.tier_id, m.tier_name, m.monthly_amount,
        m.currency, m.status, m.started_at, m.ended_at,
        COALESCE(cp.display_name, CONCAT('Creator ', u.id)) AS creator_name
       FROM memberships m
       JOIN users u ON u.id = m.creator_id
       LEFT JOIN creator_profiles cp ON cp.user_id = m.creator_id
       WHERE m.member_id = ? ${status ? "AND m.status = ?" : ""}
       ORDER BY m.started_at DESC`,
      status ? [req.user.id, status] : [req.user.id]
    );
    return res.json({ memberships });
  })
);

router.get(
  "/creators/:creatorId/membership",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.creatorId)) {
      return res.status(400).json({ error: "Invalid creator ID" });
    }
    const [creators] = await pool.execute(
      "SELECT user_id FROM creator_profiles WHERE user_id = ? LIMIT 1",
      [req.params.creatorId]
    );
    if (!creators[0]) {
      return res.status(404).json({ error: "Creator profile not found" });
    }
    const [tiers] = await pool.execute(
      `SELECT t.id, t.name, t.description, t.monthly_amount, t.currency,
        p.perk_text, p.display_order
       FROM membership_tiers t
       LEFT JOIN membership_tier_perks p ON p.tier_id = t.id
       WHERE t.creator_id = ? AND t.is_active = 1
       ORDER BY t.monthly_amount, t.id, p.display_order, p.id`,
      [req.params.creatorId]
    );
    const tierMap = new Map();
    for (const row of tiers) {
      const key = row.id.toString();
      if (!tierMap.has(key)) {
        tierMap.set(key, {
          id: key,
          name: row.name,
          description: row.description,
          monthlyAmount: row.monthly_amount,
          currency: row.currency,
          perks: [],
        });
      }
      if (row.perk_text) tierMap.get(key).perks.push(row.perk_text);
    }
    const [current] = await pool.execute(
      `SELECT id, tier_id, tier_name, monthly_amount, currency, status, started_at, ended_at
       FROM memberships WHERE creator_id = ? AND member_id = ?
       ORDER BY started_at DESC LIMIT 1`,
      [req.params.creatorId, req.user.id]
    );
    return res.json({
      tiers: [...tierMap.values()],
      currentMembership: current[0] || null,
    });
  })
);

router.post(
  "/creators/:creatorId/membership",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.creatorId) || !validId(String(req.body && req.body.tierId))) {
      return res.status(400).json({ error: "Valid creator and membership tier IDs are required" });
    }
    if (req.params.creatorId === req.user.id) {
      return res.status(400).json({ error: "You cannot join your own membership" });
    }
    const [tiers] = await pool.execute(
      `SELECT t.id, t.creator_id, t.name, t.monthly_amount, t.currency
       FROM membership_tiers t
       JOIN creator_profiles cp ON cp.user_id = t.creator_id
       WHERE t.id = ? AND t.creator_id = ? AND t.is_active = 1 LIMIT 1`,
      [req.body.tierId, req.params.creatorId]
    );
    if (!tiers[0]) {
      return res.status(404).json({ error: "Active membership tier not found" });
    }
    const tier = tiers[0];
    const status = Number(tier.monthly_amount) === 0 ? "active" : "pending";
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [creators] = await connection.execute(
        "SELECT id FROM users WHERE id = ? FOR UPDATE",
        [req.params.creatorId]
      );
      if (!creators[0]) {
        await connection.rollback();
        return res.status(404).json({ error: "Creator profile not found" });
      }
      const [currentMemberships] = await connection.execute(
        `SELECT id FROM memberships
         WHERE creator_id = ? AND member_id = ? AND status IN ('pending', 'active')
         LIMIT 1 FOR UPDATE`,
        [req.params.creatorId, req.user.id]
      );
      if (currentMemberships[0]) {
        await connection.rollback();
        return res.status(409).json({ error: "You already have an active or pending membership" });
      }
      const [result] = await connection.execute(
        `INSERT INTO memberships
          (creator_id, member_id, tier_id, tier_name, monthly_amount, currency, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          req.params.creatorId,
          req.user.id,
          tier.id,
          tier.name,
          tier.monthly_amount,
          tier.currency,
          status,
        ]
      );
      await connection.commit();
      return res.status(201).json({
        membership: {
          id: result.insertId.toString(),
          creatorId: req.params.creatorId,
          tierId: tier.id.toString(),
          tierName: tier.name,
          monthlyAmount: tier.monthly_amount,
          currency: tier.currency,
          status,
        },
        message:
          status === "active"
            ? "Free membership activated"
            : "Membership is pending payment-provider confirmation",
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.post(
  "/memberships/:membershipId/cancel",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.membershipId)) {
      return res.status(400).json({ error: "Invalid membership ID" });
    }
    const [result] = await pool.execute(
      `UPDATE memberships SET status = 'cancelled', ended_at = CURRENT_TIMESTAMP
       WHERE id = ? AND member_id = ? AND status IN ('pending', 'active')`,
      [req.params.membershipId, req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "Active or pending membership not found" });
    }
    return res.json({ message: "Membership cancelled", status: "cancelled" });
  })
);

module.exports = router;
