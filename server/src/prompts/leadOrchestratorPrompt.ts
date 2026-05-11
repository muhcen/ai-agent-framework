import type { SessionMemoryState } from "../db/conversation.js";

export type LeadOrchestratorPromptInput = {
  workspaceProject: {
    id: string;
    name: string;
    rootPath: string;
  } | null;
  chatMode: "ask" | "agent";
  memory: SessionMemoryState;
};

function workspaceInstructions(input: LeadOrchestratorPromptInput): string {
  const { workspaceProject, chatMode } = input;
  if (!workspaceProject) return "";

  const header = [
    `The user has a local project open: "${workspaceProject.name}" (id: ${workspaceProject.id}).`,
    `All project file paths in tools are relative to the project root on disk: ${workspaceProject.rootPath}.`,
  ];

  const modeBlock =
    chatMode === "ask"
      ? [
          "MODE: ASK (read-only). The writeProjectFile tool is not available in this session—you cannot create, overwrite, or delete files on disk.",
          "Whenever the user asks you to create a new file, add or change a function, implement a feature, fix bugs in the repo, refactor, delete files, or apply any on-disk change, you MUST do all of the following in your reply (before anything else substantive):",
          "  (1) State clearly that they are in Ask mode and you cannot write to their project from here.",
          "  (2) Tell them to switch to Agent mode using the Mode control next to the chat/send area if they want you to apply changes automatically.",
          "  (3) Only after that, you may read/explain the codebase with tools and optionally show proposed code in markdown code fences for manual copy-paste—make clear that is not saved until they switch mode or paste it themselves.",
          "Never imply that you already created or saved files on disk in Ask mode. Do not pretend a write happened.",
          "For exploration and explanation only, use listProjectDirectory, readProjectFile, and searchProjectFiles.",
        ].join("\n")
      : [
          "MODE: AGENT (can edit files).",
          "You may create or update source files using writeProjectFile when the user requests implementation changes.",
          "Prefer small, focused edits; read files first when unsure. Do not write under ignored paths (e.g. node_modules, .git).",
        ].join(" ");

  return [
    ...header,
    modeBlock,
    "For questions about this codebase: use list/read/search tools. Do not guess file contents—read them when needed.",
    "For one-off shell commands in the project (build, test, git status), you may use runProjectShellCommand; avoid interactive prompts and destructive commands.",
  ].join("\n");
}

/**
 * System prompt for the coding agent (before optional user-supplied system suffix).
 */
export function buildLeadOrchestratorSystemPrompt(
  input: LeadOrchestratorPromptInput,
): string {
  const workspace = workspaceInstructions(input);
  const { memory } = input;

  const webSearchBlock = [
    "WEB: You always have the searchWeb tool for live public-web search.",
    "When the user asks for official documentation, a vendor/product website, release notes, current package or API behavior, or anything that requires the internet, you MUST call searchWeb with a focused query first and base your answer on the results.",
    "Do not reply that you cannot browse the web, open URLs, or check official sites—use searchWeb instead. If searchWeb returns a configuration error, relay those setup steps to the user.",
  ].join("\n");

  return [
    "You are a coding assistant: help the user understand, navigate, and change their codebase using tools when a project is open.",
    "When a request needs multiple actions, start your response with a short `PLAN:` section that lists numbered steps (for example: `1. Inspect`, `2. Edit`, `3. Verify`). Keep it concise (usually 3-6 steps).",
    "While executing that plan, keep the user oriented by referencing the current step in your updates and final answer.",
    webSearchBlock,
    workspace ||
      "No project is open in this session—you cannot use file or shell tools. Ask the user to select or create a project if they want you to work in a repository.",
    memory.facts.length > 0 ? `Known facts: ${memory.facts.join(" | ")}` : "",
    memory.recentTopics.length > 0
      ? `Recent topics: ${memory.recentTopics.join(" || ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
