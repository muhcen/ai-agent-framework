export function getToolMeta(toolName: string): { label: string } {
  const map: Record<string, string> = {
    listProjectDirectory: "List project folder",
    readProjectFile: "Read project file",
    searchProjectFiles: "Search project files",
    writeProjectFile: "Write project file",
    runProjectShellCommand: "Project shell",
    searchWeb: "Web search",
  };
  return { label: map[toolName] ?? toolName };
}
