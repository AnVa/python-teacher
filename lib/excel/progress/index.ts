// Public API of this module folder — same exports as the former single file.
export { hasAspect, topicAspects } from "./aspects";
export { markFacetsCovered, syncCoveredAspects } from "./coverage";
export { readProgress } from "./read";
export type { SessionLogEntry } from "./session-log";
export { appendSessionLog } from "./session-log";
export type { NewTopic } from "./topics";
export { addTopic } from "./topics";
export type { ProgressUpdate } from "./update";
export { updateProgress } from "./update";
