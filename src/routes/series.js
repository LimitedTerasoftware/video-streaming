const express = require("express");
const pool = require("../db");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");

const router = express.Router();
router.use(requireAuth);

function validId(id) {
  return typeof id === "string" && /^[1-9]\d*$/.test(id);
}

async function findSeries(id, userId) {
  const [rows] = await pool.execute(
    `SELECT id, title, description, category, cover_image_url, created_at, updated_at
     FROM series WHERE id = ? AND user_id = ? LIMIT 1`,
    [id, userId]
  );
  return rows[0] || null;
}

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const {
      title,
      description = null,
      category = null,
      coverImageUrl = null,
    } = req.body || {};
    if (typeof title !== "string" || !title.trim() || title.trim().length > 255) {
      return res.status(400).json({ error: "Title must be between 1 and 255 characters" });
    }
    if (description !== null && typeof description !== "string") {
      return res.status(400).json({ error: "Description must be a string" });
    }
    if (description !== null && description.length > 5000) {
      return res.status(400).json({ error: "Description must not exceed 5000 characters" });
    }
    if (category !== null && (typeof category !== "string" || category.length > 100)) {
      return res.status(400).json({ error: "Category must be a string of at most 100 characters" });
    }
    if (
      coverImageUrl !== null &&
      (typeof coverImageUrl !== "string" ||
        coverImageUrl.length > 2048 ||
        !/^https?:\/\/\S+$/i.test(coverImageUrl))
    ) {
      return res.status(400).json({ error: "Cover image URL must be a valid HTTP(S) URL" });
    }

    const [result] = await pool.execute(
      `INSERT INTO series (user_id, title, description, category, cover_image_url)
       VALUES (?, ?, ?, ?, ?)`,
      [req.user.id, title.trim(), description, category, coverImageUrl]
    );
    const series = await findSeries(result.insertId.toString(), req.user.id);
    return res.status(201).json({ series, lessons: [] });
  })
);

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT s.id, s.title, s.description, s.category, s.cover_image_url,
        s.created_at, s.updated_at,
        COUNT(v.id) AS lesson_count
       FROM series s LEFT JOIN videos v ON v.series_id = s.id
       WHERE s.user_id = ? GROUP BY s.id ORDER BY s.created_at DESC`,
      [req.user.id]
    );
    return res.json({ series: rows });
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid series ID" });
    }
    const series = await findSeries(req.params.id, req.user.id);
    if (!series) {
      return res.status(404).json({ error: "Series not found" });
    }
    const [lessons] = await pool.execute(
      `SELECT id, title, description, category, access_level, bunny_guid, upload_status,
        lesson_order, created_at
       FROM videos WHERE series_id = ? AND user_id = ?
       ORDER BY lesson_order IS NULL, lesson_order, id`,
      [series.id, req.user.id]
    );
    return res.json({ series, lessons });
  })
);

router.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid series ID" });
    }
    const current = await findSeries(req.params.id, req.user.id);
    if (!current) {
      return res.status(404).json({ error: "Series not found" });
    }

    const {
      title = current.title,
      description = current.description,
      category = current.category,
      coverImageUrl = current.cover_image_url,
    } = req.body || {};
    if (typeof title !== "string" || !title.trim() || title.trim().length > 255) {
      return res.status(400).json({ error: "Title must be between 1 and 255 characters" });
    }
    if (description !== null && typeof description !== "string") {
      return res.status(400).json({ error: "Description must be a string or null" });
    }
    if (description !== null && description.length > 5000) {
      return res.status(400).json({ error: "Description must not exceed 5000 characters" });
    }
    if (category !== null && (typeof category !== "string" || category.length > 100)) {
      return res.status(400).json({ error: "Category must be a string of at most 100 characters" });
    }
    if (
      coverImageUrl !== null &&
      (typeof coverImageUrl !== "string" ||
        coverImageUrl.length > 2048 ||
        !/^https?:\/\/\S+$/i.test(coverImageUrl))
    ) {
      return res.status(400).json({ error: "Cover image URL must be a valid HTTP(S) URL" });
    }
    await pool.execute(
      `UPDATE series SET title = ?, description = ?, category = ?, cover_image_url = ?
       WHERE id = ? AND user_id = ?`,
      [title.trim(), description, category, coverImageUrl, req.params.id, req.user.id]
    );
    const series = await findSeries(req.params.id, req.user.id);
    return res.json({ series });
  })
);

router.post(
  "/:id/lessons",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id) || !validId(String(req.body && req.body.videoId))) {
      return res.status(400).json({ error: "Valid series and video IDs are required" });
    }
    const series = await findSeries(req.params.id, req.user.id);
    if (!series) {
      return res.status(404).json({ error: "Series not found" });
    }
    const position = req.body.position;
    if (
      position !== undefined &&
      (!Number.isInteger(position) || position < 1 || position > 100000)
    ) {
      return res.status(400).json({ error: "Position must be a positive integer" });
    }
    const [videos] = await pool.execute(
      "SELECT id FROM videos WHERE id = ? AND user_id = ? LIMIT 1",
      [req.body.videoId, req.user.id]
    );
    if (!videos[0]) {
      return res.status(404).json({ error: "Video not found" });
    }
    await pool.execute(
      "UPDATE videos SET series_id = ?, lesson_order = ? WHERE id = ? AND user_id = ?",
      [series.id, position || null, req.body.videoId, req.user.id]
    );
    return res.status(200).json({ message: "Video added to series" });
  })
);

router.delete(
  "/:id/lessons/:videoId",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id) || !validId(req.params.videoId)) {
      return res.status(400).json({ error: "Invalid series or video ID" });
    }
    const [result] = await pool.execute(
      `UPDATE videos SET series_id = NULL, lesson_order = NULL
       WHERE id = ? AND series_id = ? AND user_id = ?`,
      [req.params.videoId, req.params.id, req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "Lesson not found in this series" });
    }
    return res.status(204).end();
  })
);

router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid series ID" });
    }
    const [result] = await pool.execute(
      "DELETE FROM series WHERE id = ? AND user_id = ?",
      [req.params.id, req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "Series not found" });
    }
    return res.status(204).end();
  })
);

module.exports = router;
