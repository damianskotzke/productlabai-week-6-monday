import { serve } from "@hono/node-server"
import { serveStatic } from "@hono/node-server/serve-static"
import { Hono } from "hono"

import api from "./app.ts"

const port = Number(process.env.PORT ?? 8787)

const app = new Hono().route("/", api)

// In production, this server also serves the built frontend from dist/.
if (process.env.NODE_ENV === "production") {
  app.use("*", serveStatic({ root: "./dist" }))
  app.get("*", serveStatic({ path: "./dist/index.html" }))
}

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API ready on http://localhost:${info.port}`)
})
