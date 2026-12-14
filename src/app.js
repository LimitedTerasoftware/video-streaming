const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const authRoutes = require("./routes/auth");
const videoRoutes = require("./routes/videos");
const profileRoutes = require("./routes/profile");
const dashboardRoutes = require("./routes/dashboard");
const seriesRoutes = require("./routes/series");
const communityRoutes = require("./routes/community");
const earningsRoutes = require("./routes/earnings");
const analyticsRoutes = require("./routes/analytics");
const viewerRoutes = require("./routes/viewer");
const membershipTierRoutes = require("./routes/membershipTiers");
const { notFound, errorHandler } = require("./middleware/errors");

const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(
  "/api/auth",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
  authRoutes
);
app.use("/api/videos", videoRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/series", seriesRoutes);
app.use("/api/community", communityRoutes);
app.use("/api/earnings", earningsRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/viewer", viewerRoutes);
app.use("/api/membership-tiers", membershipTierRoutes);
app.get("/health", (req, res) => res.json({ status: "ok" }));
app.use(notFound);
app.use(errorHandler);

module.exports = app;
