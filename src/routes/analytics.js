const express = require("express");
const pool = require("../db");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");

const router = express.Router();
router.use(requireAuth);

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const days = Number(req.query.days || 30);
    if (![7, 30, 90].includes(days)) {
      return res.status(400).json({ error: "days must be 7, 30, or 90" });
    }
    const startDate = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const [views] = await pool.execute(
      `SELECT DATE(vv.created_at) AS date, COUNT(*) AS views
       FROM video_views vv JOIN videos v ON v.id = vv.video_id
       WHERE v.user_id = ? AND vv.created_at >= ?
       GROUP BY DATE(vv.created_at) ORDER BY date`,
      [req.user.id, startDate]
    );
    const [followers] = await pool.execute(
      `SELECT DATE(created_at) AS date, COUNT(*) AS followers
       FROM creator_follows WHERE creator_id = ? AND created_at >= ?
       GROUP BY DATE(created_at) ORDER BY date`,
      [req.user.id, startDate]
    );
    const [comments] = await pool.execute(
      `SELECT DATE(c.created_at) AS date, COUNT(*) AS comments
       FROM community_comments c JOIN community_posts p ON p.id = c.post_id
       WHERE p.creator_id = ? AND c.created_at >= ?
       GROUP BY DATE(c.created_at) ORDER BY date`,
      [req.user.id, startDate]
    );
    const [videoComments] = await pool.execute(
      `SELECT DATE(c.created_at) AS date, COUNT(*) AS comments
       FROM video_comments c JOIN videos v ON v.id = c.video_id
       WHERE v.user_id = ? AND c.created_at >= ?
       GROUP BY DATE(c.created_at) ORDER BY date`,
      [req.user.id, startDate]
    );
    const [videoLikes] = await pool.execute(
      `SELECT DATE(l.created_at) AS date, COUNT(*) AS likes
       FROM video_likes l JOIN videos v ON v.id = l.video_id
       WHERE v.user_id = ? AND l.created_at >= ?
       GROUP BY DATE(l.created_at) ORDER BY date`,
      [req.user.id, startDate]
    );
    const [votes] = await pool.execute(
      `SELECT DATE(pv.created_at) AS date, COUNT(*) AS votes
       FROM poll_votes pv
       JOIN poll_options po ON po.id = pv.option_id
       JOIN community_posts p ON p.id = po.post_id
       WHERE p.creator_id = ? AND pv.created_at >= ?
       GROUP BY DATE(pv.created_at) ORDER BY date`,
      [req.user.id, startDate]
    );
    const [revenue] = await pool.execute(
      `SELECT DATE(occurred_at) AS date, currency, SUM(amount) AS amount
       FROM earnings WHERE creator_id = ? AND occurred_at >= ?
       GROUP BY DATE(occurred_at), currency ORDER BY date, currency`,
      [req.user.id, startDate]
    );
    const [topVideos] = await pool.execute(
      `SELECT v.id, v.title, COUNT(vv.id) AS views
       FROM videos v LEFT JOIN video_views vv ON vv.video_id = v.id
         AND vv.created_at >= ?
       WHERE v.user_id = ? GROUP BY v.id ORDER BY views DESC LIMIT 10`,
      [startDate, req.user.id]
    );
    return res.json({
      periodDays: days,
      startDate,
      audienceGrowth: followers,
      engagement: { comments, videoComments, videoLikes, pollVotes: votes },
      videoViews: views,
      revenue,
      topVideos,
    });
  })
);

module.exports = router;
