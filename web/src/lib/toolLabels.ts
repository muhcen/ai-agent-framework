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
  };
  return map[toolName] ?? { label: toolName, kind: "utility" };
}
