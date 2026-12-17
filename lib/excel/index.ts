// Public API of this module folder — same exports as the former single file.

export { DATA_DIR, TEMPLATE_PATH, USERS_DIR, userProgressPath, userSlugValid } from "./io";
export type { SchemaMigrationResult } from "./migration";
export { applyTopicValidations, migrateAllUsers, migrateUserSchema, VALIDATION_LAST_ROW } from "./migration";
export type { NewTopic, ProgressUpdate, SessionLogEntry } from "./progress";
export {
  addTopic,
  appendSessionLog,
  hasAspect,
  markFacetsCovered,
  readProgress,
  syncCoveredAspects,
  topicAspects,
  updateProgress,
} from "./progress";
export type { TopicProgress } from "./schema";
export { applyColumnWrapping, META_FIELD_DEFAULTS, MIN_ATTEMPTS_FOR_COMPLETED, TOPIC_COLUMN_DEFS } from "./schema";
export type { TopicCandidateOptions } from "./topic-selection";
export { getNextTopicId, pickTopicCandidates, predictNextTopicIds } from "./topic-selection";
export type { UserProfile } from "./users";
export { createUser, getCurrentTopicId, getUserLanguage, listUserProfiles, listUsers, touchLastSession } from "./users";
