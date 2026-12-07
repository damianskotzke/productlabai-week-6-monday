import { Hono } from "hono"

// Add API routes here. Keep secret keys (OpenAI, Supabase service role) on
// this side, never in src/.
const app = new Hono()
  .basePath("/api")
  .get("/health", (c) => c.json({ ok: true }))

export type AppType = typeof app

export default app
