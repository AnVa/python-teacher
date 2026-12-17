"use client";

import { type FormEvent, useEffect, useState } from "react";
import { createExperiment, deleteExperiment, errorCodeOf, errorText, fetchExperiments } from "@/lib/experiments/client";
import { isValidName, MAX_NAME_LENGTH } from "@/lib/experiments/names";
import type { ExperimentInfo } from "@/lib/experiments/types";
import { t, type UiStringKey } from "@/lib/i18n";

const LOCALES: Record<string, string> = { Spanish: "es", Russian: "ru" };

const formatDate = (iso: string, language: string) =>
  new Date(iso).toLocaleString(LOCALES[language] ?? "en", { dateStyle: "medium", timeStyle: "short" });

interface Props {
  userSlug: string;
  language: string;
  onOpen: (name: string) => void;
  onClose: () => void;
}

// Names a new experiment or picks a past one; past ones can be deleted here.
export default function ExperimentDialog({ userSlug, language, onOpen, onClose }: Props) {
  const [experiments, setExperiments] = useState<ExperimentInfo[]>([]);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<UiStringKey | null>(null);

  useEffect(() => {
    fetchExperiments(userSlug).then(setExperiments, (err) => setError(errorText(err)));
  }, [userSlug]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function create(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!isValidName(name)) return setError("invalidName");
    try {
      await createExperiment(userSlug, name);
      onOpen(name);
    } catch (err) {
      setError(errorCodeOf(err) === "exists" ? "experimentExists" : errorText(err));
    }
  }

  async function remove(name: string) {
    if (!window.confirm(`${name}: ${t("confirmDelete", language)}`)) return;
    setError(null);
    try {
      await deleteExperiment(userSlug, name);
      setExperiments(await fetchExperiments(userSlug));
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: click on the backdrop closes the dialog
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users close it with Escape (window listener above)
    <div className="pt-dialog-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t("experimentsTitle", language)} className="pt-card pt-dialog">
        <div className="pt-dialog-header">
          <h2>{t("experimentsTitle", language)}</h2>
          <button type="button" onClick={onClose} aria-label={t("closeWindow", language)} title={t("closeWindow", language)}>
            ✕
          </button>
        </div>

        <form onSubmit={create}>
          <label htmlFor="new-experiment">{t("newExperiment", language)}</label>
          <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
            <input
              id="new-experiment"
              className="pt-text-input"
              value={newName}
              maxLength={MAX_NAME_LENGTH}
              onChange={(e) => {
                setNewName(e.target.value);
                setError(null);
              }}
              placeholder={t("experimentNamePlaceholder", language)}
              autoComplete="off"
              // biome-ignore lint/a11y/noAutofocus: the dialog was opened to type this name or to pick from the list
              autoFocus
            />
            <button type="submit" className="pt-btn-primary" disabled={!newName.trim()}>
              {t("create", language)}
            </button>
          </div>
        </form>
        {error && (
          <p role="alert" style={{ color: "var(--error)", fontSize: 14, marginTop: 8 }}>
            {t(error, language)}
          </p>
        )}

        <h3>{t("pastExperiments", language)}</h3>
        {experiments.length === 0 && <p style={{ color: "var(--muted)", fontSize: 14 }}>{t("noExperiments", language)}</p>}
        <ul className="pt-experiment-list">
          {experiments.map(({ name, changedAt }) => (
            <li key={name}>
              <button type="button" className="pt-experiment-open" onClick={() => onOpen(name)}>
                <span>{name}</span>
                <small>{formatDate(changedAt, language)}</small>
              </button>
              <button
                type="button"
                onClick={() => remove(name)}
                aria-label={`${t("deleteAction", language)}: ${name}`}
                title={t("deleteAction", language)}
              >
                🗑
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
