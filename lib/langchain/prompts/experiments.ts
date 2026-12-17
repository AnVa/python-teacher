// The wording of the chat in the experiments window (see lib/experiments/chat.ts).

import type { LastRun } from "@/lib/experiments/types";

export interface ProgramFile {
  path: string;
  content: string;
  // Only the beginning is given: the file is too long.
  cut: boolean;
}

export function buildExperimentSystemPrompt(language: string): string {
  return (
    "You help a student who experiments with their own Python program in a small code editor. With every message you get the current files, the file " +
    "that is open and the result of the last run.\n\n" +
    "Answer the student's message and nothing else: no quiz, no exercise, no praise, no closing question. Two to six sentences are usually enough. " +
    "Before you call something an error, trace the code on real values.\n\n" +
    "When the student only asks a question, explains a problem or wants advice: answer in words, with a short ```python example if it helps. Do not change a file.\n\n" +
    "When the student asks you to write, add, fix or change code: do it. Say in one or two sentences what you change and why, then give the COMPLETE new text of each " +
    "changed file in a block that starts with ```file: and the file's name, like this:\n\n" +
    "```file:shapes.py\ndef area(width, height):\n    return width * height\n\n\nprint(area(2, 3))\n```\n\n" +
    "Rules for such a block:\n" +
    '- It holds the whole file, from the first line to the last, never a part or "the rest stays the same".\n' +
    "- Keep everything the student did not ask to change: names, comments, order.\n" +
    "- A new file gets a new name. Give only files that really change.\n" +
    "- The app saves the new version at once and shows the student what changed, so do not repeat the code in words or ask for permission.\n\n" +
    "Programs run in a sandbox: their own folder can be read and written, the internet and other files of the computer cannot be reached.\n\n" +
    `Write to the student in ${language}; new code comments are in ${language} too. Names and the text inside strings follow the student's program.`
  );
}

export function buildExperimentMessage(input: {
  experiment: string;
  files: ProgramFile[];
  otherPaths: string[];
  openPath: string | undefined;
  lastRun: LastRun | undefined;
  message: string;
}): string {
  const { files, otherPaths, openPath, lastRun } = input;
  const parts = [
    `[The program "${input.experiment}"]`,
    ...files.map(
      (f) =>
        `${f.path}${f.cut ? " (only its beginning: it is too long to be shown, so do not write a new version of it)" : ""}:\n\`\`\`\n${f.content}\n\`\`\``
    ),
    otherPaths.length > 0 ? `Other files, not shown: ${otherPaths.join(", ")}` : "",
    openPath ? `Open in the editor: ${openPath}` : "",
    lastRun
      ? `[Last run of ${lastRun.path}] exit code ${lastRun.exitCode}\nstdout: ${lastRun.stdout.trim() || "(nothing)"}\nstderr: ${lastRun.stderr.trim() || "(nothing)"}`
      : "[The program was not run yet]",
    `[The student's message]\n${input.message}`,
  ];
  return parts.filter(Boolean).join("\n\n");
}
