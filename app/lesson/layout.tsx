import type { ReactNode } from "react";
import ExperimentsProvider from "@/components/experiments/ExperimentsProvider";

// Stays in place while the student goes from topic to topic, and the experiments window with it.
export default function LessonLayout({ children }: { children: ReactNode }) {
  return <ExperimentsProvider>{children}</ExperimentsProvider>;
}
