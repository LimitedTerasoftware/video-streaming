const express = require("express");
const pool = require("../db");
const requireAuth = require("../middleware/auth");
const { asyncHandler } = require("../middleware/errors");

const router = express.Router();
router.use(requireAuth);

function validId(id) {
  return typeof id === "string" && /^[1-9]\d*$/.test(id);
}

function validateTier({ name, description, monthlyAmount, currency, perks }) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
    return "Tier name must be between 1 and 100 characters";
  }
  if (description !== null && (typeof description !== "string" || description.length > 1000)) {
    return "Description must be a string of at most 1000 characters or null";
  }
  if (
    typeof monthlyAmount !== "number" ||
    !Number.isFinite(monthlyAmount) ||
    monthlyAmount < 0 ||
    monthlyAmount > 9999999999.99
  ) {
    return "Monthly amount must be a non-negative number";
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    return "Currency must be a 3-letter uppercase code";
  }
  if (
    !Array.isArray(perks) ||
    perks.length > 20 ||
    perks.some((perk) => typeof perk !== "string" || !perk.trim() || perk.trim().length > 255)
  ) {
    return "Perks must be an array of up to 20 non-empty strings (max 255 characters)";
  }
  return null;
}

async function findTier(id, creatorId) {
  const [rows] = await pool.execute(
    `SELECT t.id, t.name, t.description, t.monthly_amount, t.currency, t.is_active,
      t.created_at, t.updated_at, p.perk_text, p.display_order
     FROM membership_tiers t
     LEFT JOIN membership_tier_perks p ON p.tier_id = t.id
     WHERE t.id = ? AND t.creator_id = ?
     ORDER BY p.display_order, p.id`,
    [id, creatorId]
  );
  if (!rows.length) return null;
  return {
    id: rows[0].id.toString(),
    name: rows[0].name,
    description: rows[0].description,
    monthlyAmount: rows[0].monthly_amount,
    currency: rows[0].currency,
    isActive: Boolean(rows[0].is_active),
    perks: rows.filter((row) => row.perk_text).map((row) => row.perk_text),
    createdAt: rows[0].created_at,
    updatedAt: rows[0].updated_at,
  };
}

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const {
      name,
      description = null,
      monthlyAmount,
      currency = "USD",
      perks = [],
    } = req.body || {};
    const validationError = validateTier({ name, description, monthlyAmount, currency, perks });
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const connection = await pool.getConnection();
    let tierId;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(
        `INSERT INTO membership_tiers
          (creator_id, name, description, monthly_amount, currency)
         VALUES (?, ?, ?, ?, ?)`,
        [req.user.id, name.trim(), description, monthlyAmount, currency]
      );
      tierId = result.insertId.toString();
      for (const [index, perk] of perks.entries()) {
        await connection.execute(
          "INSERT INTO membership_tier_perks (tier_id, perk_text, display_order) VALUES (?, ?, ?)",
          [tierId, perk.trim(), index]
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.status(201).json({ tier: await findTier(tierId, req.user.id) });
  })
);

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const [rows] = await pool.execute(
      "SELECT id FROM membership_tiers WHERE creator_id = ? ORDER BY created_at DESC",
      [req.user.id]
    );
    const tiers = [];
    for (const row of rows) {
      tiers.push(await findTier(row.id.toString(), req.user.id));
    }
    return res.json({ tiers });
  })
);

router.patch(
  "/:tierId",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.tierId)) {
      return res.status(400).json({ error: "Invalid tier ID" });
    }
    const current = await findTier(req.params.tierId, req.user.id);
    if (!current) {
      return res.status(404).json({ error: "Membership tier not found" });
    }
    const { name = current.name, description = current.description } = req.body || {};
    const monthlyAmount =
      req.body && Object.hasOwn(req.body, "monthlyAmount")
        ? req.body.monthlyAmount
        : Number(current.monthlyAmount);
    const currency = req.body && req.body.currency !== undefined ? req.body.currency : current.currency;
    const perks = req.body && req.body.perks !== undefined ? req.body.perks : current.perks;
    const validationError = validateTier({ name, description, monthlyAmount, currency, perks });
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(
        `UPDATE membership_tiers
         SET name = ?, description = ?, monthly_amount = ?, currency = ?
         WHERE id = ? AND creator_id = ?`,
        [name.trim(), description, monthlyAmount, currency, req.params.tierId, req.user.id]
      );
      if (req.body && req.body.perks !== undefined) {
        await connection.execute("DELETE FROM membership_tier_perks WHERE tier_id = ?", [
          req.params.tierId,
        ]);
        for (const [index, perk] of perks.entries()) {
          await connection.execute(
            "INSERT INTO membership_tier_perks (tier_id, perk_text, display_order) VALUES (?, ?, ?)",
            [req.params.tierId, perk.trim(), index]
          );
        }
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.json({ tier: await findTier(req.params.tierId, req.user.id) });
  })
);

router.delete(
  "/:tierId",
  asyncHandler(async (req, res) => {
    if (!validId(req.params.tierId)) {
      return res.status(400).json({ error: "Invalid tier ID" });
    }
    const [result] = await pool.execute(
      "UPDATE membership_tiers SET is_active = 0 WHERE id = ? AND creator_id = ? AND is_active = 1",
      [req.params.tierId, req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "Active membership tier not found" });
    }
    return res.status(204).end();
  })
);

module.exports = router;
