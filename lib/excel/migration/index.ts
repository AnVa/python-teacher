// Public API of this module folder — same exports as the former single file.

export { clearSheetRows, normalizeLayout, normalizeMetaSheet, normalizeTopicSheet, workbookFingerprint } from "./layout";
export { migrateAllUsers, migrateUserSchema } from "./migrate";
export { renumberTopicIds } from "./renumber";
export type { SchemaMigrationResult } from "./types";
export { applyTopicValidations, VALIDATION_LAST_ROW } from "./validations";
