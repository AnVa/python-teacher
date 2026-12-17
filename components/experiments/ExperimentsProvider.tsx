"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import ExperimentWindow from "./ExperimentWindow";

interface OpenExperiment {
  userSlug: string;
  language: string;
  name: string;
}

interface ExperimentsState {
  // The name of the open (maybe minimized) experiment.
  name: string | null;
  open: (experiment: OpenExperiment) => void;
  restore: () => void;
}

const ExperimentsContext = createContext<ExperimentsState>({ name: null, open: () => {}, restore: () => {} });

export const useExperiments = () => useContext(ExperimentsContext);

// Holds the experiments window. It is in the layout of the lessons, not in the lesson page: the page is thrown away when the student goes to
// another topic, and a minimized experiment must survive that with its running program and its chat.
export default function ExperimentsProvider({ children }: { children: ReactNode }) {
  const [experiment, setExperiment] = useState<OpenExperiment | null>(null);
  const [minimized, setMinimized] = useState(false);

  const state = useMemo(
    () => ({
      name: experiment?.name ?? null,
      open: (next: OpenExperiment) => {
        setExperiment(next);
        setMinimized(false);
      },
      restore: () => setMinimized(false),
    }),
    [experiment]
  );

  return (
    <ExperimentsContext value={state}>
      {children}
      {experiment && (
        <ExperimentWindow
          key={experiment.name}
          {...experiment}
          minimized={minimized}
          onMinimize={() => setMinimized(true)}
          onClose={() => setExperiment(null)}
        />
      )}
    </ExperimentsContext>
  );
}
