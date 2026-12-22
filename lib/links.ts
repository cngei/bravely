// URLs the server and the browser both build. No imports, so client components can use it.

/** Download link of one of a skill's explanatory PDFs (GET /api/skill-docs/:skillId/:documentId). */
export const skillDocumentUrl = (skillId: string, documentId: string) =>
  `/api/skill-docs/${encodeURIComponent(skillId)}/${encodeURIComponent(documentId)}`;
