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
      `SELECT
        (SELECT COUNT(*) FROM videos WHERE user_id = ?) AS video_count,
        (SELECT COUNT(*) FROM series WHERE user_id = ?) AS series_count,
        (SELECT COUNT(*) FROM community_posts WHERE creator_id = ?) AS community_count,
        (SELECT COUNT(*) FROM creator_follows WHERE creator_id = ?) AS follower_count,
        (SELECT COUNT(*) FROM memberships WHERE creator_id = ? AND status = 'active') AS member_count,
        (SELECT COUNT(*) FROM video_views vv JOIN videos v ON vv.video_id = v.id
          WHERE v.user_id = ?) AS total_views`,
      [
        req.user.id,
        req.user.id,
        req.user.id,
        req.user.id,
        req.user.id,
        req.user.id,
      ]
    );
    const totals = rows[0];
    const [earnings] = await pool.execute(
      `SELECT currency, SUM(amount) AS amount
       FROM earnings WHERE creator_id = ? GROUP BY currency ORDER BY currency`,
      [req.user.id]
    );
    return res.json({
      dashboard: {
        earnings,
        totalViews: totals.total_views,
        members: totals.member_count,
        followers: totals.follower_count,
        content: {
          videos: totals.video_count,
          series: totals.series_count,
          communityPosts: totals.community_count,
        },
      },
    });
  })
);

module.exports = router;
