const express = require("express");
const pool = require("../db");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");

const router = express.Router();
router.use(requireAuth);

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const startDate = req.query.from;
    const endDate = req.query.to;
    if (
      (startDate && !isValidDate(startDate)) ||
      (endDate && !isValidDate(endDate)) ||
      (startDate && endDate && startDate > endDate)
    ) {
      return res.status(400).json({ error: "from and to must be valid YYYY-MM-DD dates" });
    }

    const conditions = ["creator_id = ?"];
    const params = [req.user.id];
    if (startDate) {
      conditions.push("occurred_at >= ?");
      params.push(`${startDate} 00:00:00`);
    }
    if (endDate) {
      conditions.push("occurred_at < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(endDate);
    }
    const whereClause = conditions.join(" AND ");
    const [totals] = await pool.execute(
      `SELECT source, currency, SUM(amount) AS total, COUNT(*) AS transaction_count
       FROM earnings WHERE ${whereClause} GROUP BY source, currency ORDER BY source, currency`,
      params
    );
    const [entries] = await pool.execute(
      `SELECT id, source, amount, currency, description, occurred_at
       FROM earnings WHERE ${whereClause} ORDER BY occurred_at DESC LIMIT 100`,
      params
    );
    return res.json({ totals, entries });
  })
);

module.exports = router;
