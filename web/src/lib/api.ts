export interface AvailableModel {
  id: string;
  label: string;
  provider: "openai" | "anthropic" | "google";
  available: boolean;
}

export interface ProjectSummary {
  id: string;
  name: string;
  rootPath: string;
}

export interface ProjectContext {
  projectId: string;
  name: string;
  rootPath: string;
  branch: string | null;
  isGitRepo: boolean;
  workspaceStatus: "clean" | "dirty" | "unknown";
  lastUpdatedAt: string | null;
}

export interface ConversationSummary {
  id: string;
  projectId: string;
  title: string;
  sessionKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationMessage {
  id: string;
  role: "system" | "user" | "assistant";
  content: string;
  createdAt: string;
}

export interface ConversationDiff {
  id: string;
  relativePath: string;
  linesAdded: number;
  linesRemoved: number;
  unifiedDiff: string;
  status: "pending" | "kept" | "undone";
  canUndo: boolean;
  createdAt: string;
}

export async function fetchModels(): Promise<AvailableModel[]> {
  const res = await fetch("/api/models");
  if (!res.ok) {
    throw new Error(`Failed to load models (${res.status})`);
  }
  const data = (await res.json()) as { models: AvailableModel[] };
  return data.models;
}

export async function fetchProjects(): Promise<ProjectSummary[]> {
  const res = await fetch("/api/projects");
  if (!res.ok) {
    throw new Error(`Failed to load projects (${res.status})`);
  }
  const data = (await res.json()) as { projects: ProjectSummary[] };
  return data.projects;
}

export async function createProject(payload: {
  name: string;
  rootPath: string;
}): Promise<ProjectSummary> {
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const message = await res.text();
    throw new Error(message || `Failed to create project (${res.status})`);
  }
  const data = (await res.json()) as { project: ProjectSummary };
  return data.project;
}

export interface FolderEntry {
  name: string;
  path: string;
}

export interface FolderBrowseResult {
  currentPath: string;
  parentPath: string | null;
  directories: FolderEntry[];
}

export interface ProjectFileNode {
  name: string;
  kind: "file" | "folder";
  path: string;
  children?: ProjectFileNode[];
}

export async function browseFolders(pathValue?: string): Promise<FolderBrowseResult> {
  const query = pathValue
    ? `?path=${encodeURIComponent(pathValue)}`
    : "";
  const res = await fetch(`/api/folders${query}`);
  if (!res.ok) {
    throw new Error(`Failed to browse folders (${res.status})`);
  }
  return (await res.json()) as FolderBrowseResult;
}

export async function fetchProjectFiles(
  projectId: string,
  depth = 3,
): Promise<ProjectFileNode> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/files?depth=${depth}`,
  );
  if (!res.ok) {
    throw new Error(`Failed to load project files (${res.status})`);
  }
  const data = (await res.json()) as { root: ProjectFileNode };
  return data.root;
}

export interface ProjectExplorerFilePayload {
  relativePath: string;
  content: string;
  size: number;
  truncated: boolean;
  saveDisabled: boolean;
}

async function readApiError(res: Response): Promise<string> {
  try {
    const payload = (await res.json()) as { error?: unknown };
    if (typeof payload?.error === "string") return payload.error;
  } catch {
    /* ignore */
  }
  return `Request failed (${res.status})`;
}

export async function fetchProjectFileContent(
  projectId: string,
  relativePath: string,
): Promise<ProjectExplorerFilePayload> {
  const qs = new URLSearchParams({ path: relativePath });
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/file?${qs.toString()}`,
  );
  if (!res.ok) {
    throw new Error(await readApiError(res));
  }
  return (await res.json()) as ProjectExplorerFilePayload;
}

export async function saveProjectFileContent(
  projectId: string,
  relativePath: string,
  content: string,
): Promise<{ relativePath: string; bytesWritten: number; created: boolean }> {
  const qs = new URLSearchParams({ path: relativePath });
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/file?${qs.toString()}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    },
  );
  if (!res.ok) {
    throw new Error(await readApiError(res));
  }
  return (await res.json()) as { relativePath: string; bytesWritten: number; created: boolean };
}

export interface TerminalOutput {
  text: string;
  nextOffset: number;
  running: boolean;
  lastExitCode: number | null;
  cwd: string | null;
}

export async function execProjectTerminalCommand(
  projectId: string,
  command: string,
  options?: { confirmRisky?: boolean },
): Promise<void> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/terminal/exec`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command, confirmRisky: options?.confirmRisky === true }),
  });
  if (!res.ok) {
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      /* ignore */
    }
    const rec =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : null;
    const error = typeof rec?.error === "string" ? rec.error : `Failed to execute command (${res.status})`;
    const requiresConfirmation = rec?.requiresConfirmation === true;
    if (requiresConfirmation) {
      const e = new Error(error) as Error & { requiresConfirmation?: boolean };
      e.requiresConfirmation = true;
      throw e;
    }
    throw new Error(error);
  }
}

export async function fetchProjectTerminalOutput(
  projectId: string,
  offset = 0,
): Promise<TerminalOutput> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/terminal/output?offset=${offset}`,
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch terminal output (${res.status})`);
  }
  return (await res.json()) as TerminalOutput;
}

export async function fetchProjectContext(projectId: string): Promise<ProjectContext> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/context`);
  if (!res.ok) {
    throw new Error(`Failed to load project context (${res.status})`);
  }
  const data = (await res.json()) as { context: ProjectContext };
  return data.context;
}

export async function fetchProjectConversations(
  projectId: string,
  options?: { limit?: number; offset?: number },
): Promise<{ conversations: ConversationSummary[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  if (options?.limit != null) params.set("limit", String(options.limit));
  if (options?.offset != null) params.set("offset", String(options.offset));
  const qs = params.toString();
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/conversations${qs ? `?${qs}` : ""}`,
  );
  if (!res.ok) {
    throw new Error(`Failed to load conversations (${res.status})`);
  }
  return (await res.json()) as { conversations: ConversationSummary[]; hasMore: boolean };
}

export async function createProjectConversation(
  projectId: string,
  payload?: { title?: string; sessionKey?: string },
): Promise<ConversationSummary> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/conversations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
  if (!res.ok) {
    throw new Error(`Failed to create conversation (${res.status})`);
  }
  const data = (await res.json()) as { conversation: ConversationSummary };
  return data.conversation;
}

export async function fetchConversationMessages(
  conversationId: string,
  options?: { limit?: number; beforeMessageId?: string },
): Promise<{ messages: ConversationMessage[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  if (options?.limit != null) params.set("limit", String(options.limit));
  if (options?.beforeMessageId) params.set("beforeMessageId", options.beforeMessageId);
  const qs = params.toString();
  const res = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ""}`,
  );
  if (!res.ok) {
    throw new Error(`Failed to load conversation messages (${res.status})`);
  }
  return (await res.json()) as { messages: ConversationMessage[]; hasMore: boolean };
}

export async function fetchConversationDiffs(
  conversationId: string,
): Promise<ConversationDiff[]> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/diffs`);
  if (!res.ok) {
    throw new Error(`Failed to load conversation diffs (${res.status})`);
  }
  const data = (await res.json()) as { diffs: ConversationDiff[] };
  return data.diffs;
}

export async function keepConversationDiff(
  conversationId: string,
  diffId: string,
): Promise<void> {
  const res = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/diffs/${encodeURIComponent(diffId)}/keep`,
    { method: "POST" },
  );
  if (!res.ok) {
    let message = `Failed to keep diff (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (typeof payload?.error === "string") message = payload.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
}

export async function undoConversationDiff(
  conversationId: string,
  diffId: string,
): Promise<void> {
  const res = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/diffs/${encodeURIComponent(diffId)}/undo`,
    { method: "POST" },
  );
  if (!res.ok) {
    let message = `Failed to undo diff (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
}
