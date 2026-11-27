// In-memory state that all of the server must see. `next dev` can load a module more than once: each route gets its own
// bundle, and a module is evaluated again after a change. A plain module-level Map then exists in several copies: a
// program started through one route could not be stopped, or even read, through another (the first run of a code example
// broke this way). Keeping the value on globalThis gives one copy per server process.
const registry = globalThis as unknown as { __pythonTeacherState?: Map<string, unknown> };

export function shared<T>(name: string, create: () => T): T {
  registry.__pythonTeacherState ??= new Map();
  if (!registry.__pythonTeacherState.has(name)) registry.__pythonTeacherState.set(name, create());
  return registry.__pythonTeacherState.get(name) as T;
}
