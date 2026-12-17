import { useEffect, useRef, useState } from "react";
import type { InteractiveConsoleHandle } from "@/components/InteractiveConsole";
import type { LastRun } from "@/lib/experiments/types";
import type { ExperimentFiles, OpenFile } from "./useExperimentFiles";

// The chat sends the last run with every message; the server keeps only the end of it anyway.
const KEPT_OUTPUT_CHARS = 5000;

// Runs a script of the experiment in the console. The program can create or change files, so they are read again when it ends.
export function useExperimentRun(user: string, name: string, files: ExperimentFiles) {
  const consoleRef = useRef<InteractiveConsoleHandle>(null);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<LastRun>();
  const [fileAtRun, setFileAtRun] = useState<OpenFile | null>(null);

  // A program must not go on after its window is closed.
  useEffect(() => {
    const console = consoleRef.current;
    return () => console?.stop();
  }, []);

  async function run(path: string) {
    if (running || !consoleRef.current) return;
    setRunning(true);
    setFileAtRun(files.open);
    try {
      await files.flush();
      const { exitCode, stdout, stderr } = await consoleRef.current.run("", { experiment: { user, name, path } });
      setLastRun({ path, exitCode, stdout: stdout.slice(-KEPT_OUTPUT_CHARS), stderr: stderr.slice(-KEPT_OUTPUT_CHARS) });
      await files.reload().catch(() => {});
    } finally {
      setRunning(false);
    }
  }

  // A failure the student can ask about, until the file that was open is changed.
  const changedSince = files.open?.path === fileAtRun?.path && files.open?.content !== fileAtRun?.content;
  const failed = !running && !changedSince && !!lastRun && lastRun.exitCode !== 0 && lastRun.stderr.trim() !== "";

  return { run, stop: () => consoleRef.current?.stop(), running, failed, lastRun, fileAtRun, consoleRef };
}
