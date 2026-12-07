import { hc } from "hono/client"

import type { AppType } from "../../server/app"

// Typed client for the Hono API, e.g. `await api.health.$get()`.
export const api = hc<AppType>("/").api
