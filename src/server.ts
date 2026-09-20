import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { broadcastTemplateRouter } from "./routes/broadcastTemplate.js";
import { suggestRouter } from "./routes/suggest.js";
import { publishRouter } from "./routes/publish.js";
import { usageRouter } from "./routes/usage.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { analyzeRouter } from "./routes/analyze.js";
import { seoRouter } from "./routes/seo.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.json());
app.use(
  express.static(path.join(__dirname, "..", "public"), {
    // This app's JS/CSS changes constantly during development, and a stale
    // cached script silently keeps running old logic in an open tab (e.g.
    // still hitting a bug that was already fixed on disk) with no visible
    // sign anything is wrong. `no-cache` forces the browser to revalidate
    // with the server on every load instead of trusting its cache blindly.
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "no-cache");
    },
  }),
);

app.use(broadcastTemplateRouter);
app.use(suggestRouter);
app.use(publishRouter);
app.use(usageRouter);
app.use(dashboardRouter);
app.use(analyzeRouter);
app.use(seoRouter);

// Safety net: guarantees every error response is valid JSON (a body-parser
// syntax error, or anything else thrown outside a route's own try/catch,
// would otherwise fall through to Express's default HTML/plain-text error
// page, which every client here parses as JSON and fails on).
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[unhandled]", err);
  if (res.headersSent) return;
  res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
app.listen(PORT, () => {
  console.log(`Thrive Newsletter CMS listening on http://localhost:${PORT}`);
});
