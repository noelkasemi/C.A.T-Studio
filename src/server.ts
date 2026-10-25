import "dotenv/config";
import express from "express";
import https from "node:https";
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { broadcastTemplateRouter } from "./routes/broadcastTemplate.js";
import { suggestRouter } from "./routes/suggest.js";
import { publishRouter } from "./routes/publish.js";
import { legacyBroadcastTemplateRouter } from "./routes/legacyBroadcastTemplate.js";
import { legacySuggestRouter } from "./routes/legacySuggest.js";
import { legacyPublishRouter } from "./routes/legacyPublish.js";
import { featuredArticleRouter } from "./routes/featuredArticle.js";
import { usageRouter } from "./routes/usage.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { analyzeRouter } from "./routes/analyze.js";
import { seoRouter } from "./routes/seo.js";
import { geoRouter } from "./routes/geo.js";
import { producerRouter } from "./routes/producer.js";
import { geoPagesRouter } from "./routes/geoPages.js";
import { gscSiteAuditRouter } from "./routes/gscSiteAudit.js";
import { clientsRouter } from "./routes/clients.js";
import { kitOAuthRouter } from "./routes/kitOAuth.js";
import { mailchimpOAuthRouter } from "./routes/mailchimpOAuth.js";
import { gscOAuthRouter } from "./routes/gscOAuth.js";
import { ga4OAuthRouter } from "./routes/ga4OAuth.js";
import { ga4DataRouter } from "./routes/ga4Data.js";
import { linkedinRouter } from "./routes/linkedin.js";
import { reportsRouter } from "./routes/reports.js";
import { jobsRouter } from "./routes/jobs.js";
import { jobs, requestAbort } from "./jobs/jobs.js";
import { templateManifestRouter } from "./routes/templateManifest.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.json({ limit: "2mb" }));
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

// A dropped request (a reload) stops the work behind it, except publishing: killing a publish halfway could leave a broadcast half-sent.
app.use("/api", (req, res, next) => (/publish/.test(req.path) ? next() : requestAbort(req, res, next)));
app.use(jobsRouter);
app.use(broadcastTemplateRouter);
app.use(suggestRouter);
app.use(publishRouter);
// Thrive's original wireframe Compose (client.composeLegacy), kept beside the manifest-based Compose.
app.use(legacyBroadcastTemplateRouter);
app.use(legacySuggestRouter);
app.use(legacyPublishRouter);
app.use(featuredArticleRouter);
app.use(usageRouter);
app.use(dashboardRouter);
app.use(analyzeRouter);
app.use(seoRouter);
app.use(geoRouter);
app.use(producerRouter);
app.use(geoPagesRouter);
app.use(gscSiteAuditRouter);
app.use(clientsRouter);
app.use(kitOAuthRouter);
app.use(mailchimpOAuthRouter);
app.use(gscOAuthRouter);
app.use(ga4OAuthRouter);
app.use(ga4DataRouter);
app.use(linkedinRouter);
app.use(reportsRouter);
app.use(templateManifestRouter);

// Safety net: guarantees every error response is valid JSON (a body-parser
// syntax error, or anything else thrown outside a route's own try/catch,
// would otherwise fall through to Express's default HTML/plain-text error
// page, which every client here parses as JSON and fails on).
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[unhandled]", err);
  if (res.headersSent) return;
  res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
});

// Saved jobs come back (a job that was running when the server stopped shows as interrupted) before anything is served.
await jobs.init();

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

// Kit's OAuth app (step 2) will only accept an HTTPS redirect URI, even for
// localhost, so dev runs over HTTPS using a locally-trusted mkcert cert
// (see certs/README — generate with `mkcert -cert-file certs/localhost.pem
// -key-file certs/localhost-key.pem localhost 127.0.0.1 ::1`). Falls back to
// plain HTTP with a warning if the cert isn't there yet, so the app still
// runs for anyone who hasn't set mkcert up (OAuth just won't work for them).
const CERT_PATH = path.join(__dirname, "..", "certs", "localhost.pem");
const KEY_PATH = path.join(__dirname, "..", "certs", "localhost-key.pem");

if (existsSync(CERT_PATH) && existsSync(KEY_PATH)) {
  https
    .createServer({ cert: readFileSync(CERT_PATH), key: readFileSync(KEY_PATH) }, app)
    .listen(PORT, () => {
      console.log(`C.A.T Studio listening on https://localhost:${PORT}`);
    });
} else {
  console.warn(
    "[server] certs/localhost.pem or certs/localhost-key.pem not found — falling back to plain HTTP. " +
      "Run mkcert to generate them (see CLAUDE.md) before testing Kit OAuth, which requires HTTPS.",
  );
  http.createServer(app).listen(PORT, () => {
    console.log(`C.A.T Studio listening on http://localhost:${PORT}`);
  });
}
