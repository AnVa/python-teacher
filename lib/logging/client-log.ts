"use client";

export function clientLog(message: string, level: "info" | "success" | "error" = "info"): void {
  fetch("/api/logs/client", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, level }),
  }).catch(() => {});
}
