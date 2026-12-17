// Printed in red right before the app opens to the local network (`dev:lan`, `start:lan`): there is no login, so the network is the only protection.
import { pathToFileURL } from "node:url";

export const LAN_WARNING = [
  "WARNING: LAN mode. Use it only in a safe network that you trust (your home), never in a public one.",
  "There is no login: everyone in this network can open any profile, run code on this computer,",
  "use the chat and change or delete the files of the experiments.",
];

const BOLD_RED = "\x1b[1;31m";
const RESET = "\x1b[0m";

export const inRed = (lines) => lines.map((line) => `${BOLD_RED}${line}${RESET}`).join("\n");

if (import.meta.url === pathToFileURL(process.argv[1]).href) console.warn(`\n${inRed(LAN_WARNING)}\n`);
