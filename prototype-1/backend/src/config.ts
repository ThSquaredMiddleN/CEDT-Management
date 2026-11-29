import { z } from "zod";

/** An empty env value (e.g. `LINE_LINK_TTL_MINUTES=`) counts as unset and takes the default. */
const emptyAsUnset = (v: unknown) => (v === "" ? undefined : v);
const positiveNumber = (fallback: number) =>
  z.preprocess(emptyAsUnset, z.coerce.number().min(1).default(fallback));
const flag = z.preprocess(emptyAsUnset, z.enum(["true", "1", "false", "0"]).default("false"));

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ORIGIN: z.string().default("http://localhost:5173"),
  SESSION_COOKIE_NAME: z.string().default("labsync_session"),
  SESSION_TTL_HOURS: z.coerce.number().default(168),
  APP_TZ: z.string().default("Asia/Bangkok"),
  // Legacy: where news images lived before step 6. Read only by scripts/files-backfill.ts.
  NEWS_UPLOAD_DIR: z.string().default("var/news-uploads"),
  // Where file contents live (shared plan 2.9). Rows in `files` hold the metadata.
  FILE_STORAGE: z.preprocess(emptyAsUnset, z.enum(["local", "supabase"]).default("local")),
  // local driver: folder for file contents (relative to the backend folder). Never served directly.
  FILE_STORAGE_DIR: z.preprocess(emptyAsUnset, z.string().default("storage")),
  // Production refuses the local driver unless this is set: most hosts (e.g. Render free) wipe the disk on restart.
  // Set it only when FILE_STORAGE_DIR is on a persistent disk.
  FILE_STORAGE_ALLOW_LOCAL: flag.transform((v) => v === "true" || v === "1"),
  // supabase driver: a PRIVATE bucket, reached only by the backend with the service role key.
  SUPABASE_URL: z.preprocess(emptyAsUnset, z.string().url().optional()),
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(emptyAsUnset, z.string().min(1).optional()),
  SUPABASE_STORAGE_BUCKET: z.preprocess(emptyAsUnset, z.string().min(1).default("files")),
  // LINE is optional: it runs when the secret is set and either the token or LINE_DRY_RUN is set (see lineEnabled).
  LINE_CHANNEL_SECRET: z.string().optional(),
  LINE_CHANNEL_ACCESS_TOKEN: z.string().optional(),
  // Local only: LINE replies and pushes are printed to the console instead of sent (see lineDryRun).
  LINE_DRY_RUN: flag.transform((v) => v === "true" || v === "1"),
  LINE_LINK_TTL_MINUTES: positiveNumber(15),
  LINE_DISPATCH_INTERVAL_MS: positiveNumber(5000),
  // The Official Account's basic ID (e.g. @073fmhna). Only used to build the "add friend" link on the LINE settings page.
  LINE_OA_BASIC_ID: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .regex(/^@[0-9A-Za-z._-]{1,40}$/, { message: "LINE_OA_BASIC_ID must look like @073fmhna" })
      .optional(),
  ),
  // Receipts carry names and student IDs (PDPA): the OCR sidecar must run on this machine.
  OCR_SERVICE_URL: z
    .string()
    .url()
    .refine((u) => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(u).hostname), {
      message: "OCR_SERVICE_URL must point at localhost (receipts must not leave this machine)",
    })
    .default("http://127.0.0.1:8790"),
  OCR_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
  RECEIPT_RETENTION_DAYS: z.coerce.number().int().positive().default(365),
  // The JPEG copy of a receipt (and the OCR'd name on warn rows) is cleared by `npm run receipts:purge` after this many days.
  RECEIPT_FILE_DAYS: z.preprocess(emptyAsUnset, z.coerce.number().int().positive().default(30)),
  // true: keep the copy of every checked receipt (first-term trial). false: keep only the ones that warned.
  RECEIPT_KEEP_ALL_FILES: z.preprocess(emptyAsUnset, z.enum(["true", "1", "false", "0"]).default("true")).transform(
    (v) => v === "true" || v === "1",
  ),
  // Most saved uploads one student may make per term (their own, not staff's). Past it they are told to contact staff (429).
  RECEIPT_UPLOAD_LIMIT: z.preprocess(emptyAsUnset, z.coerce.number().int().positive().default(5)),
  // Course Change demo/test hook: pretend "today" is this date (YYYY-MM-DD) so any week of
  // the term — and therefore any of flows A/B/C — can be shown on demand. Unset = real date.
  COURSE_CHANGE_TODAY: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("").transform(() => undefined)),
});

export const config = schema.parse(process.env);
export const isProd = config.NODE_ENV === "production";
// Dry-run logs one-time link tokens and LINE IDs and marks every notification delivered without sending it.
if (isProd && config.LINE_DRY_RUN) {
  throw new Error("LINE_DRY_RUN must not be set in production");
}
if (config.FILE_STORAGE === "supabase" && !(config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY)) {
  throw new Error("FILE_STORAGE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
}
if (isProd && config.FILE_STORAGE === "local" && !config.FILE_STORAGE_ALLOW_LOCAL) {
  throw new Error(
    "FILE_STORAGE=local in production loses files when the host wipes its disk. " +
      "Set FILE_STORAGE=supabase, or FILE_STORAGE_ALLOW_LOCAL=true if FILE_STORAGE_DIR is on a persistent disk.",
  );
}
export const lineEnabled = Boolean(
  config.LINE_CHANNEL_SECRET && (config.LINE_CHANNEL_ACCESS_TOKEN || config.LINE_DRY_RUN),
);
/** Dry-run wins over a token: with LINE_DRY_RUN=true nothing goes to the network, even if a token is set. */
export const lineDryRun = lineEnabled && config.LINE_DRY_RUN;
