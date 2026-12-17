export interface SchemaMigrationResult {
  addedTopics: string[];
  updatedTopics: string[];
  addedMetaFields: string[];
  addedColumns: number;
  wrappedColumns: number;
  removedTopics: string[];
  keptUnknownTopics: string[];
  layoutChanged: boolean;
}
