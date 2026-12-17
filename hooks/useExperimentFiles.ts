import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createAutosave, type SaveState } from "@/lib/experiments/autosave";
import { errorText, filesClient } from "@/lib/experiments/client";
import { firstFile, isInside, movedPath } from "@/lib/experiments/paths";
import type { FileEntry } from "@/lib/experiments/types";
import type { UiStringKey } from "@/lib/i18n";

export interface OpenFile {
  path: string;
  content: string;
}

export type ExperimentFiles = ReturnType<typeof useExperimentFiles>;

// The files of the open experiment: the tree, the file in the editor and its automatic saving.
export function useExperimentFiles(user: string, name: string) {
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [open, setOpenState] = useState<OpenFile | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState<UiStringKey | null>(null);
  // The same file for callbacks that finish later than the render they were created in.
  const openRef = useRef<OpenFile | null>(null);
  // How many times the student edited each file; tells whether a text read earlier is still current.
  const edits = useRef(new Map<string, number>());

  const client = useMemo(() => filesClient(user, name), [user, name]);
  const autosave = useMemo(() => createAutosave(client.write, setSaveState), [client]);

  const setOpen = useCallback((file: OpenFile | null) => {
    openRef.current = file;
    setOpenState(file);
  }, []);

  const editCount = useCallback((path: string) => edits.current.get(path) ?? 0, []);

  // Runs an operation of the student and shows what went wrong; true when it worked.
  const attempt = useCallback(async (operation: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await operation();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  }, []);

  const refresh = useCallback(async () => setEntries(await client.list()), [client]);

  const openFile = useCallback(
    (path: string) =>
      attempt(async () => {
        await autosave.flush();
        setOpen({ path, content: await client.read(path) });
      }),
    [attempt, autosave, client, setOpen]
  );

  // Shows the file again after something else (the program, the chat) may have changed it, but never over text typed meanwhile.
  const reload = useCallback(async () => {
    await refresh();
    const path = openRef.current?.path;
    if (!path) return;
    const editsBefore = editCount(path);
    const content = await client.read(path).catch(() => null);
    const current = openRef.current;
    if (content === null || current?.path !== path || editCount(path) !== editsBefore || current.content === content) return;
    setOpen({ path, content });
  }, [client, editCount, refresh, setOpen]);

  useEffect(() => {
    attempt(async () => {
      const found = await client.list();
      setEntries(found);
      const path = firstFile(found);
      if (path) setOpen({ path, content: await client.read(path) });
    });
    // Whatever was typed last is saved when the window or the page is closed.
    const save = () => void autosave.flush();
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [attempt, autosave, client, setOpen]);

  function edit(content: string) {
    const path = openRef.current?.path;
    if (!path || content === openRef.current?.content) return;
    edits.current.set(path, editCount(path) + 1);
    setOpen({ path, content });
    autosave.edit(path, content);
  }

  const create = (path: string, kind: FileEntry["kind"]) =>
    attempt(async () => {
      await client.create(path, kind);
      await refresh();
      if (kind === "file") await openFile(path);
    });

  const rename = (from: string, to: string) =>
    attempt(async () => {
      await autosave.flush();
      await client.rename(from, to);
      const current = openRef.current;
      if (current) setOpen({ ...current, path: movedPath(current.path, from, to) });
      await refresh();
    });

  const removeFiles = useCallback(
    async (path: string) => {
      autosave.forget((p) => isInside(p, path));
      await client.remove(path);
      if (openRef.current && isInside(openRef.current.path, path)) setOpen(null);
      await refresh();
    },
    [autosave, client, refresh, setOpen]
  );
  const remove = (path: string) => attempt(() => removeFiles(path));

  // For the chat: reads and writes what is really in the files, with the last keystrokes saved first.
  const changeable = useMemo(
    () => ({
      read: async (path: string) => {
        await autosave.flush();
        return client.read(path);
      },
      write: async (path: string, content: string) => {
        autosave.forget((p) => p === path);
        await client.write(path, content);
        if (openRef.current?.path === path || openRef.current === null) setOpen({ path, content });
        await refresh();
      },
      remove: removeFiles,
    }),
    [autosave, client, refresh, removeFiles, setOpen]
  );

  return {
    entries,
    open,
    saveState,
    error,
    openFile,
    edit,
    create,
    rename,
    remove,
    reload,
    editCount,
    editedPaths: edits,
    flush: autosave.flush,
    changeable,
  };
}
