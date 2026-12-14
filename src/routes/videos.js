const express = require("express");
const pool = require("../db");
const config = require("../config");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");
const bunny = require("../services/bunny");

const router = express.Router();

function validId(id) {
  return typeof id === "string" && /^[1-9]\d*$/.test(id);
}

function serializeVideo(video) {
  return {
    id: video.id.toString(),
    title: video.title,
    description: video.description,
    category: video.category,
    accessLevel: video.access_level,
    bunnyGuid: video.bunny_guid,
    status: video.upload_status,
    embedUrl: `https://iframe.mediadelivery.net/embed/${encodeURIComponent(
      config.bunny.libraryId
    )}/${encodeURIComponent(video.bunny_guid)}`,
    createdAt: video.created_at,
    updatedAt: video.updated_at,
  };
}

async function findOwnedVideo(id, userId) {
  const [rows] = await pool.execute(
    `SELECT id, title, description, category, access_level, bunny_guid,
      upload_status, created_at, updated_at
     FROM videos WHERE id = ? AND user_id = ? LIMIT 1`,
    [id, userId]
  );
  return rows[0] || null;
}

router.use(requireAuth);

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const { title, description = null, category = null, accessLevel = "free" } =
      req.body || {};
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
    if (!["free", "members"].includes(accessLevel)) {
      return res.status(400).json({ error: "Access level must be free or members" });
    }

    const bunnyVideo = await bunny.createVideo(title.trim());
    try {
      const [result] = await pool.execute(
        `INSERT INTO videos
          (user_id, title, description, category, access_level, bunny_guid, upload_status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
        [req.user.id, title.trim(), description, category, accessLevel, bunnyVideo.guid]
      );
      const video = await findOwnedVideo(result.insertId.toString(), req.user.id);
      return res.status(201).json({
        video: serializeVideo(video),
        upload: {
          method: "PUT",
          path: `/api/videos/${result.insertId.toString()}/upload`,
          contentType: "application/octet-stream",
        },
      });
    } catch (error) {
      try {
        await bunny.deleteVideo(bunnyVideo.guid);
      } catch (cleanupError) {
        console.error("Failed to remove orphaned Bunny Stream video", cleanupError);
      }
      throw error;
    }
  })
);

router.get(
  "/",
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
    const [rows] = await pool.execute(
      `SELECT id, title, description, category, access_level, bunny_guid,
        upload_status, created_at, updated_at
       FROM videos WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [req.user.id, limit, offset]
    );
    return res.json({ videos: rows.map(serializeVideo), page, limit });
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const video = await findOwnedVideo(req.params.id, req.user.id);
    if (!video) {
      return res.status(404).json({ error: "Video not found" });
    }
    return res.json({ video: serializeVideo(video) });
  })
);

router.post(
  "/:id/views",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const [videos] = await pool.execute(
      "SELECT id FROM videos WHERE id = ? LIMIT 1",
      [req.params.id]
    );
    if (!videos[0]) {
      return res.status(404).json({ error: "Video not found" });
    }
    await pool.execute(
      "INSERT INTO video_views (video_id, viewer_id) VALUES (?, ?)",
      [req.params.id, req.user.id]
    );
    return res.status(201).json({ message: "Video view recorded" });
  })
);

router.put(
  "/:id/upload",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const video = await findOwnedVideo(req.params.id, req.user.id);
    if (!video) {
      return res.status(404).json({ error: "Video not found" });
    }
    if (video.upload_status === "uploaded") {
      return res.status(409).json({ error: "This video has already been uploaded" });
    }

    const contentType = req.get("content-type") || "";
    if (!/^application\/octet-stream$|^video\/[a-z0-9.+-]+$/i.test(contentType)) {
      return res.status(415).json({
        error: "Upload the raw video body as application/octet-stream or video/*",
      });
    }
    const contentLength = Number(req.get("content-length"));
    if (
      !Number.isSafeInteger(contentLength) ||
      contentLength < 1 ||
      contentLength > config.maxVideoUploadBytes
    ) {
      return res.status(413).json({
        error: `Content-Length must be between 1 and ${config.maxVideoUploadBytes} bytes`,
      });
    }

    const statusCode = await bunny.uploadVideo({
      guid: video.bunny_guid,
      body: req,
      contentType,
      contentLength,
    });
    if (statusCode < 200 || statusCode >= 300) {
      throw new bunny.BunnyError(`Bunny Stream upload failed with status ${statusCode}`);
    }

    await pool.execute(
      "UPDATE videos SET upload_status = 'uploaded' WHERE id = ? AND user_id = ?",
      [video.id, req.user.id]
    );
    return res.json({ message: "Video uploaded to Bunny Stream", status: "uploaded" });
  })
);

router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({ error: "Invalid video ID" });
    }
    const video = await findOwnedVideo(req.params.id, req.user.id);
    if (!video) {
      return res.status(404).json({ error: "Video not found" });
    }

    await bunny.deleteVideo(video.bunny_guid);
    await pool.execute("DELETE FROM videos WHERE id = ? AND user_id = ?", [
      video.id,
      req.user.id,
    ]);
    return res.status(204).end();
  })
);

module.exports = router;
