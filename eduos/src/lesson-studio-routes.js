import { fileURLToPath } from "node:url";
import { requireSession } from "./auth.js";
import { requirePermission } from "./policy.js";

const template = fileURLToPath(new URL("./lesson-studio.html", import.meta.url));

export function registerLessonStudioRoutes(app) {
  app.get("/api/learning/lesson-studio",
    (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); },
    requireSession,
    (req, res, next) => {
      if (req.actor.role !== "teacher") return res.status(403).json({ error: "teachers_only" });
      return next();
    },
    requirePermission("learning", "teach"),
    (_req, res) => res.sendFile(template, { cacheControl: false, lastModified: false }));
}
