import { t } from "@/lib/i18n";

interface Props {
  language: string;
  // The chat is busy with another answer.
  disabled: boolean;
  onAsk: (message: string) => void;
}

// Shown after a run that failed: one click asks the chat about the error. "Explain" comes first, to understand it before it is gone.
export default function CrashActions({ language, disabled, onAsk }: Props) {
  return (
    <div className="pt-crash-actions">
      <button type="button" disabled={disabled} onClick={() => onAsk(t("explainErrorMessage", language))}>
        💡 {t("explainError", language)}
      </button>
      <button type="button" disabled={disabled} onClick={() => onAsk(t("fixErrorMessage", language))}>
        🔧 {t("fixError", language)}
      </button>
    </div>
  );
}
