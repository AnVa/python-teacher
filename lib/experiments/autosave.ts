export type SaveState = "saved" | "saving" | "failed";

const AUTOSAVE_DELAY_MS = 600;

export type Autosave = ReturnType<typeof createAutosave>;

// Saves edited files a moment after the last keystroke. Saves run one after another: two at once could arrive in the wrong order and leave the older
// text in the file.
export function createAutosave(
  write: (path: string, content: string) => Promise<unknown>,
  onState: (state: SaveState) => void,
  delayMs = AUTOSAVE_DELAY_MS
) {
  const pending = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<boolean> = Promise.resolve(true);

  async function saveOne(path: string, content: string): Promise<boolean> {
    try {
      await write(path, content);
      return true;
    } catch {
      // Kept for the next attempt, unless the student has typed a newer text meanwhile.
      if (!pending.has(path)) pending.set(path, content);
      return false;
    }
  }

  async function savePending(): Promise<boolean> {
    const batch = [...pending];
    pending.clear();
    let allSaved = true;
    for (const [path, content] of batch) allSaved = (await saveOne(path, content)) && allSaved;
    onState(!allSaved ? "failed" : pending.size > 0 ? "saving" : "saved");
    return allSaved;
  }

  return {
    edit(path: string, content: string) {
      pending.set(path, content);
      onState("saving");
      clearTimeout(timer);
      timer = setTimeout(() => this.flush(), delayMs);
    },
    // Saves everything now; false when something could not be saved.
    flush(): Promise<boolean> {
      clearTimeout(timer);
      queue = queue.then(savePending);
      return queue;
    },
    // A deleted file must not come back with a late save.
    forget(matches: (path: string) => boolean) {
      for (const path of pending.keys()) if (matches(path)) pending.delete(path);
    },
  };
}
