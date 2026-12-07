import { createFileRoute } from "@tanstack/react-router"

import { DrozdzowkaGame } from "@/game/drozdzowka-game"

export const Route = createFileRoute("/")({
  component: DrozdzowkaGame,
})
