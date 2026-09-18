import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { broadcastTemplateRouter } from "./routes/broadcastTemplate.js";
import { suggestRouter } from "./routes/suggest.js";
import { publishRouter } from "./routes/publish.js";
import { usageRouter } from "./routes/usage.js";
import { dashboardRouter } from "./routes/dashboard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

app.use(broadcastTemplateRouter);
app.use(suggestRouter);
app.use(publishRouter);
app.use(usageRouter);
app.use(dashboardRouter);

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
app.listen(PORT, () => {
  console.log(`Thrive Newsletter CMS listening on http://localhost:${PORT}`);
});
