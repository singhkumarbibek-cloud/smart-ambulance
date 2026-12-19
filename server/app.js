/**
 * app.js — Express application wiring (middleware, static files, API routes, error handler).
 * server.js loads this app and starts listening + the simulation ticker.
 */
const express = require("express");
const path = require("path");

const metaRoutes = require("./routes/meta");
const authRoutes = require("./routes/auth");
const ambulanceRoutes = require("./routes/ambulances");
const hospitalRoutes = require("./routes/hospitals");
const userRoutes = require("./routes/users");
const emergencyRoutes = require("./routes/emergencies");
const analyticsRoutes = require("./routes/analytics");
const evaluationRoutes = require("./routes/evaluation");

const app = express();
app.disable("x-powered-by");

// Basic security headers for every response.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// JSON body parser with a size limit (small payloads only — the app has no file uploads).
app.use(express.json({ limit: "200kb" }));

// Serve the frontend (HTML, CSS, JS, vendored Leaflet & Chart.js).
app.use(express.static(path.join(__dirname, "..", "public")));

// Health check used to verify the server is running.
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "Smart Ambulance Dispatch API", time: new Date().toISOString() });
});

// API routes
app.use("/api", metaRoutes); // public config: /api/meta
app.use("/api/auth", authRoutes);
app.use("/api/ambulances", ambulanceRoutes);
app.use("/api/hospitals", hospitalRoutes);
app.use("/api/users", userRoutes);
app.use("/api", emergencyRoutes); // /api/emergencies/recommend, /api/dispatches...
app.use("/api/analytics", analyticsRoutes);
app.use("/api/evaluation", evaluationRoutes);

// Unknown API endpoints -> JSON 404 (instead of the HTML default).
app.use("/api", (req, res) => {
  res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
});

// Central error handler: converts body-parser / PostgreSQL errors into clean JSON responses.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }
  if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400)) {
    return res.status(400).json({ error: "Invalid JSON in request body." });
  }
  // PostgreSQL class 23 = integrity constraint violations (unique, FK, CHECK),
  // 22P02 = invalid input syntax, 22003 = numeric value out of range.
  if (typeof err.code === "string" && (err.code.startsWith("23") || err.code === "22P02" || err.code === "22003")) {
    return res.status(400).json({
      error: "The request violates a database rule (duplicate value, capacity limit or reference).",
    });
  }

  console.error("[server error]", err);
  return res.status(500).json({ error: "Unexpected server error. Please try again." });
});

module.exports = app;
