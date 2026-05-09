export type ToolKind = "specialist" | "utility";

export function getToolMeta(toolName: string): { label: string; kind: ToolKind } {
  const map: Record<string, { label: string; kind: ToolKind }> = {
    consultKnowledgeSpecialist: {
      label: "Knowledge specialist",
      kind: "specialist",
    },
    consultAnalystSpecialist: {
      label: "Analyst specialist",
      kind: "specialist",
    },
    searchDocs: { label: "Document search", kind: "utility" },
    getWeather: { label: "Weather", kind: "utility" },
    calculate: { label: "Calculator", kind: "utility" },
    createTicketDraft: { label: "Ticket draft", kind: "utility" },
    confirmTicketDraft: { label: "Confirm ticket", kind: "utility" },
    listProjectDirectory: { label: "List project folder", kind: "utility" },
    readProjectFile: { label: "Read project file", kind: "utility" },
    searchProjectFiles: { label: "Search project files", kind: "utility" },
    writeProjectFile: { label: "Write project file", kind: "utility" },
  };
  return map[toolName] ?? { label: toolName, kind: "utility" };
}
