"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import CornerLabel from "@/components/CornerLabel";
import { t } from "@/lib/i18n";
import ExperimentDialog from "./ExperimentDialog";
import { useExperiments } from "./ExperimentsProvider";

interface Props {
  userSlug: string;
  language: string;
}

// The "Experiments" button and the dialog behind it. While an experiment is open the button carries its name and brings the minimized window back.
export default function Experiments({ userSlug, language }: Props) {
  const [choosing, setChoosing] = useState(false);
  const { name, open, restore } = useExperiments();

  function openExperiment(chosen: string) {
    open({ userSlug, language, name: chosen });
    setChoosing(false);
  }

  return (
    <>
      <button type="button" className="pt-floating" onClick={() => (name ? restore() : setChoosing(true))}>
        <CornerLabel text={name ? `🧪 ${name}` : t("experimentsButton", language)} />
      </button>
      {/* In <body>: inside the row of buttons it would stay below the other floating buttons, whatever its z-index. */}
      {choosing &&
        createPortal(
          <ExperimentDialog userSlug={userSlug} language={language} onOpen={openExperiment} onClose={() => setChoosing(false)} />,
          document.body
        )}
    </>
  );
}
