// The rules for names of experiments, files and folders, shared by the dialogs and the server. A name is used as a folder or file name as it is, so it
// must work on every system; a leading dot is refused because hidden files are not shown.
export const MAX_NAME_LENGTH = 60;
const NAME_RE = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N} _.-]*$/u;
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

export function isValidName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && NAME_RE.test(name) && !/[ .]$/.test(name) && !WINDOWS_RESERVED_RE.test(name);
}

// Two names that are one folder on macOS and Windows count as the same everywhere.
export const sameName = (a: string, b: string) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
