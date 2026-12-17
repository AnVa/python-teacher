import { useEffect, useState } from "react";
import { type CodeProblem, findSyntaxProblem } from "@/lib/experiments/problems";
import type { OpenFile } from "./useExperimentFiles";

const CHECK_DELAY_MS = 700;

// The syntax error of the open Python file, looked for when the student pauses typing. It disappears with the next change of the text.
export function useSyntaxProblem(file: OpenFile | null): CodeProblem | null {
  const [found, setFound] = useState<{ file: OpenFile; problem: CodeProblem | null } | null>(null);

  useEffect(() => {
    if (!file?.path.endsWith(".py")) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const problem = await findSyntaxProblem(file.content, controller.signal);
      if (!controller.signal.aborted) setFound({ file, problem });
    }, CHECK_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [file]);

  return found && found.file === file ? found.problem : null;
}
