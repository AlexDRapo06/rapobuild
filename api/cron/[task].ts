import { cleanup, emailsCron, summaryCron, waitlistCron } from "../../platform/src/handlers/cleanup.js";
import { getDeps } from "../../platform/src/lib/deps.js";
import { ApiError, endpoint } from "../../platform/src/lib/http.js";

/** /api/cron/cleanup, /api/cron/emails, /api/cron/waitlist and /api/cron/summary (one function, several Vercel cron schedules). */
export const GET = endpoint("cron", (req) => {
  const task = new URL(req.url).pathname.split("/").filter(Boolean).at(-1);
  if (task === "cleanup") return cleanup(req, getDeps());
  if (task === "emails") return emailsCron(req, getDeps());
  if (task === "waitlist") return waitlistCron(req, getDeps());
  if (task === "summary") return summaryCron(req, getDeps());
  throw new ApiError(404, "not_found", "Not found");
});
