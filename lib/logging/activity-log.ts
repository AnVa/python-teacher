// In-memory activity log shown in the terminal panel (model calls, tool calls, errors). Lives only as long as the
// server process; nothing here is persisted.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { shared } from "../utils/shared-state";

export interface LogEntry {
  id: number;
  timestamp: string;
  level: "info" | "success" | "error";
  message: string;
}

// Also written to a file: the in-memory history is lost on restart and not readable from outside the server, while
// the file lets a crash or a bad reply be inspected afterwards. Truncated at every server start (instrumentation.ts).
export const LOG_FILE = path.join(/* turbopackIgnore: true */ process.cwd(), "logs", "app.log");
let fileStream: fs.WriteStream | null = null;

function writeToFile(entry: { timestamp: string; level: string; message: string }): void {
  try {
    if (!fileStream) {
      fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
      fileStream = fs.createWriteStream(LOG_FILE, { flags: "a" });
      fileStream.on("error", () => {
        fileStream = null; // logging must never break the app
      });
    }
    fileStream.write(`${entry.timestamp} [${entry.level}] ${entry.message}\n`);
  } catch {
    // ignore: the file log is best-effort
  }
}

// Empties the file; called once when the server starts, so each run begins with a clean log.
export function resetLogFile(): void {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.writeFileSync(LOG_FILE, "");
  } catch {
    // ignore
  }
}

const MAX_HISTORY = 3000; // memory only keeps the recent part for the terminal panel; the file has everything
const log = shared("activity-log", () => {
  const emitter = new EventEmitter();
  // Each open terminal tab subscribes once; the default limit of 10 would print a leak warning.
  emitter.setMaxListeners(50);
  return { emitter, nextId: 1, history: [] as LogEntry[] };
});
const { emitter, history } = log;

// Appends an entry and drops the oldest one beyond MAX_HISTORY, so a long session cannot grow memory without bound.
export function logEvent(message: string, level: LogEntry["level"] = "info"): void {
  const entry: LogEntry = {
    id: log.nextId++,
    timestamp: new Date().toISOString(),
    level,
    message,
  };
  writeToFile(entry);
  history.push(entry);
  if (history.length > MAX_HISTORY) history.shift();
  emitter.emit("log", entry);
}

export function getHistory(): LogEntry[] {
  return history;
}

// The terminal's "clear" button: empties the history and tells open streams to clear their view too.
export function clearHistory(): void {
  history.length = 0;
  emitter.emit("clear");
}

// Returns an unsubscribe function — callers must call it when their stream closes.
export function subscribe(callback: (entry: LogEntry) => void): () => void {
  emitter.on("log", callback);
  return () => emitter.off("log", callback);
}

export function subscribeClear(callback: () => void): () => void {
  emitter.on("clear", callback);
  return () => emitter.off("clear", callback);
}
