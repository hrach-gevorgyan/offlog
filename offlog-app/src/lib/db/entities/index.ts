// Entity CRUD, one module per entity. Imports between them run one way:
//   tombstone, taskMerge (no imports); projects, projectMeta, customFields, syncHost,
//   tasks, taskAttachments <- core only
//   spaces <- projects;  seed <- spaces;  taskLinks <- tasks, projects
//   trash <- tasks, projects;  focus <- taskLinks, projects
//   projectCascade <- projects, projectMeta, tasks
// Modules that share an internal helper with a sibling are listed by name, so
// the helper (moveProjectTasksToSpace, filterPrefix, noteDoc, updateTaskFrom,
// computeBlockedTaskIds) never reaches the db barrel.
export * from './tombstone';
export * from './seed';
export * from './spaces';
export { getProjects, getArchivedProjects, findProjectsByName, createProject, updateProject, mergeColumns, addColumn, renameColumn, reorderColumns } from './projects';
export * from './projectCascade';
export { getSavedFilterRecords, putSavedFilterRecord, NOTE_PREFIX, getProjectNote, putProjectNote, getProjectNotes } from './projectMeta';
export type { SavedFilterRecord } from './projectMeta';
export * from './syncHost';
export * from './focus';
export * from './customFields';
export { getTasksForProject, findTasksByTitleInProject, findSimilarNotes, createTask, skipRecurrence, updateTask, saveTaskEdits, saveTaskNote, addTaskTag, removeTaskTag, clearReminderIfUnchanged, duplicateTask, moveTaskToProject, getArchivedTasksForProject, unarchiveTask, archiveTask, archiveColumnTasks, getTaskById, positionFor } from './tasks';
export type { TaskPlace } from './tasks';
export { getRelatedTasks, getTaskIdsWithRelatedLinks, searchTasksForLinking, linkRelatedTask, unlinkRelatedTask, getBlockingTasks, isBlockerResolved, getTaskIdsBlocked, linkBlockedBy, unlinkBlockedBy } from './taskLinks';
export * from './taskAttachments';
export * from './trash';
export { mergeText, mergeSteps } from './taskMerge';
