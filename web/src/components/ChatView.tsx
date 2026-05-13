import { useChat } from "@ai-sdk/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type FormEvent,
  useState,
  type ChangeEvent,
} from "react";
import {
  DefaultChatTransport,
  type UIMessage,
  getToolName,
  isToolUIPart,
} from "ai";
import {
  browseFolders,
  createProject,
  createProjectConversation,
  execProjectTerminalCommand,
  fetchConversationDiffs,
  keepConversationDiff,
  fetchProjectTerminalOutput,
  fetchProjectFiles,
  fetchConversationMessages,
  fetchProjectContext,
  fetchProjectConversations,
  fetchProjects,
  undoConversationDiff,
  type AvailableModel,
  type ConversationSummary,
  type ConversationDiff,
  type FolderEntry,
  type ProjectFileNode,
  type ProjectSummary,
  type ProjectContext,
} from "@/lib/api";
import { MessageList } from "./MessageList";
import { PromptInput } from "./PromptInput";
import { ModelSelect } from "./ModelSelect";
import {
  Circle,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderOpen,
  Play,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { Tree, type NodeRendererProps } from "react-arborist";
import * as Diff2Html from "diff2html";
import "diff2html/bundles/css/diff2html.min.css";

const PROJECT_SELECTION_KEY = "selected_project_id";
const CHAT_MODE_KEY = "chat_mode";

type ChatMode = "ask" | "agent";

/** Strip common SGR ANSI sequences so log output stays readable without xterm. */
function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;:]*m/g, "").replace(/\x1b\]8;;.*?\x1b\\/g, "");
}

function formatTerminalCwd(cwd: string | null, fallback: string | null): string {
  const raw = cwd ?? fallback;
  if (!raw) return "~";
  const normalized = raw.replace(/\\/g, "/");
  return normalized.length > 52 ? `…${normalized.slice(-50)}` : normalized;
}

interface DiffFile {
  id?: string;
  file: string;
  linesAdded: number;
  linesRemoved: number;
  unifiedDiff: string | null;
  canUndo?: boolean;
  lines: Array<{ type: "added" | "removed"; text: string }>;
  changesTruncated?: boolean;
  detailUnavailable?: boolean;
}

function toolResultToRecord(result: unknown): Record<string, unknown> | null {
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return result as Record<string, unknown>;
  }
  if (typeof result === "string") {
    try {
      const v = JSON.parse(result) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        return v as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/** Builds diff review data from assistant tool results (live session; DB history may not include tool parts). */
function extractDiffFilesFromMessages(messages: UIMessage[]): DiffFile[] {
  const byPath = new Map<string, DiffFile>();
  for (const msg of messages) {
    if (msg.role !== "assistant") continue;
    for (const part of msg.parts) {
      if (!isToolUIPart(part)) continue;
      if (getToolName(part) !== "writeProjectFile") continue;
      if (part.state !== "output-available") continue;
      const rec = toolResultToRecord(part.output);
      if (!rec) continue;
      const rel = typeof rec.relativePath === "string" ? rec.relativePath : null;
      if (!rel) continue;
      const diffIdRaw = rec.conversationDiffId;
      const diffId =
        typeof diffIdRaw === "string" && diffIdRaw.trim().length > 0 ? diffIdRaw.trim() : undefined;
      const diffRaw = rec.diff;
      if (!diffRaw || typeof diffRaw !== "object" || Array.isArray(diffRaw)) continue;
      const d = diffRaw as Record<string, unknown>;
      const linesAdded = typeof d.linesAdded === "number" ? d.linesAdded : 0;
      const linesRemoved = typeof d.linesRemoved === "number" ? d.linesRemoved : 0;
      const changesTruncated = d.changesTruncated === true;
      const detailUnavailable = d.detailUnavailable === true;
      const unifiedDiff = typeof d.unifiedDiff === "string" && d.unifiedDiff.trim() ? d.unifiedDiff : null;
      const lines: Array<{ type: "added" | "removed"; text: string }> = [];
      const changesIn = d.changes;
      if (Array.isArray(changesIn)) {
        for (const row of changesIn) {
          if (!row || typeof row !== "object") continue;
          const r = row as Record<string, unknown>;
          const t = r.type === "added" || r.type === "removed" ? r.type : null;
          const text = typeof r.text === "string" ? r.text : "";
          if (t) lines.push({ type: t, text });
        }
      }
      byPath.set(rel, {
        file: rel,
        ...(diffId ? { id: diffId, canUndo: true } : {}),
        linesAdded,
        linesRemoved,
        unifiedDiff,
        lines,
        changesTruncated,
        detailUnavailable,
      });
    }
  }
  return Array.from(byPath.values()).sort((a, b) => a.file.localeCompare(b.file));
}

function mapStoredDiffsToFiles(diffs: ConversationDiff[]): DiffFile[] {
  return diffs
    .map((d) => ({
      id: d.id,
      file: d.relativePath,
      linesAdded: d.linesAdded,
      linesRemoved: d.linesRemoved,
      unifiedDiff: d.unifiedDiff,
      canUndo: d.canUndo,
      lines: [],
      changesTruncated: false,
      detailUnavailable: false,
    }))
    .sort((a, b) => a.file.localeCompare(b.file));
}

/** Overlay live tool output on stored rows so preview updates without dropping DB `id` / `canUndo`. */
function mergeStoredAndLiveDiffFiles(stored: DiffFile[], live: DiffFile[]): DiffFile[] {
  const byPath = new Map<string, DiffFile>();
  for (const row of stored) {
    byPath.set(row.file, { ...row });
  }
  for (const row of live) {
    const existing = byPath.get(row.file);
    if (existing) {
      byPath.set(row.file, {
        ...existing,
        ...row,
        id: row.id ?? existing.id,
        canUndo: row.canUndo ?? existing.canUndo ?? Boolean(row.id ?? existing.id),
      });
    } else {
      byPath.set(row.file, { ...row });
    }
  }
  return Array.from(byPath.values()).sort((a, b) => a.file.localeCompare(b.file));
}

type SidebarPendingConversation = {
  projectId: string;
  conversationId: string;
  sessionKey: string;
  title: string;
};

function resolveConversationSelection(
  selectedProjectId: string,
  nextMap: Record<string, ConversationSummary[]>,
  currentId: string,
  pending: SidebarPendingConversation | null,
): string {
  if (!selectedProjectId) return "";
  const rows = nextMap[selectedProjectId] ?? [];
  if (currentId && rows.some((r) => r.id === currentId)) return currentId;
  if (
    pending &&
    pending.projectId === selectedProjectId &&
    pending.conversationId === currentId
  ) {
    return currentId;
  }
  return rows[0]?.id ?? "";
}

const RIGHT_TABS = ["Diff review", "Terminal", "Project files"] as const;
type RightTab = (typeof RIGHT_TABS)[number];

export function ChatView({ models, selectedModel, onModelChange }: ChatViewProps) {
  const [activeRightTab, setActiveRightTab] = useState<RightTab>("Diff review");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const [conversationsByProject, setConversationsByProject] = useState<
    Record<string, ConversationSummary[]>
  >({});
  const [conversationsHasMoreByProject, setConversationsHasMoreByProject] = useState<
    Record<string, boolean>
  >({});
  const [loadingMoreConversationsForProjectId, setLoadingMoreConversationsForProjectId] =
    useState<string | null>(null);
  const [messageHistoryHasMore, setMessageHistoryHasMore] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [isCreatingConversation, setIsCreatingConversation] = useState(false);
  const [autoInitAttempted, setAutoInitAttempted] = useState<Record<string, boolean>>(
    {},
  );
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [isAddingProject, setIsAddingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [selectedFolderPath, setSelectedFolderPath] = useState("");
  const [folderBrowserPath, setFolderBrowserPath] = useState<string>("");
  const [folderEntries, setFolderEntries] = useState<FolderEntry[]>([]);
  const [folderParentPath, setFolderParentPath] = useState<string | null>(null);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [projectContext, setProjectContext] = useState<ProjectContext | null>(null);
  const [projectFilesRoot, setProjectFilesRoot] = useState<ProjectFileNode | null>(null);
  const [isLoadingProjectFiles, setIsLoadingProjectFiles] = useState(false);
  const [projectFilesError, setProjectFilesError] = useState<string | null>(null);
  const [terminalOutput, setTerminalOutput] = useState("");
  const terminalOffsetRef = useRef(0);
  const terminalPollInFlight = useRef(false);
  const [terminalCommand, setTerminalCommand] = useState("");
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [isTerminalRunning, setIsTerminalRunning] = useState(false);
  const [terminalCwd, setTerminalCwd] = useState<string | null>(null);
  const [terminalLastExitCode, setTerminalLastExitCode] = useState<number | null>(null);
  const terminalScrollRef = useRef<HTMLDivElement>(null);
  const [chatMode, setChatMode] = useState<ChatMode>(() => {
    const stored = window.localStorage.getItem(CHAT_MODE_KEY);
    return stored === "agent" ? "agent" : "ask";
  });
  const [input, setInput] = useState("");
  const [storedDiffFiles, setStoredDiffFiles] = useState<DiffFile[]>([]);
  const [diffActionInFlight, setDiffActionInFlight] = useState<string | null>(null);
  const [diffReviewError, setDiffReviewError] = useState<string | null>(null);

  /** Conversation row exists in DB but may be omitted from sidebar until it has ≥1 message. */
  const sidebarPendingConvRef = useRef<SidebarPendingConversation | null>(null);
  /**
   * After Keep/Undo, useChat still holds assistant tool parts with the old writeProjectFile output
   * (including conversationDiffId). Merging those back in re-showed resolved diffs and invited
   * double-undo / confusing UI. We hide tool rows for diff ids resolved in this session per conversation.
   */
  const suppressedDiffIdsByConversationRef = useRef<Record<string, string[]>>({});
  const [resolvedDiffUiEpoch, setResolvedDiffUiEpoch] = useState(0);

  /**
   * useChat keeps the first ChatTransport forever unless `id` changes. We refresh request fields here
   * so projectId / session / model stay in sync when the user picks a project after mount.
   */
  const chatApiContextRef = useRef({
    model: selectedModel,
    sessionKey: "anonymous",
    conversationId: "",
    projectId: "",
    mode: chatMode,
  });
  const oneShotRiskApprovalRef = useRef(false);

  const selectedConversations = conversationsByProject[selectedProjectId] ?? [];
  const selectedConversation: ConversationSummary | undefined =
    selectedConversations.find((conv) => conv.id === selectedConversationId) ??
    (() => {
      const p = sidebarPendingConvRef.current;
      if (
        p &&
        p.conversationId === selectedConversationId &&
        p.projectId === selectedProjectId
      ) {
        return {
          id: p.conversationId,
          projectId: p.projectId,
          title: p.title,
          sessionKey: p.sessionKey,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }
      return undefined;
    })();

  chatApiContextRef.current = {
    model: selectedModel,
    sessionKey: selectedConversation?.sessionKey ?? "anonymous",
    conversationId: selectedConversationId,
    projectId: selectedProjectId,
    mode: chatMode,
  };

  const reloadConversations = useCallback(
    async (options?: { quiet?: boolean }) => {
      const projectList = projects;
      if (projectList.length === 0) return;
      const quiet = options?.quiet === true;
      if (!quiet) {
        setIsLoadingConversations(true);
      }
      setConversationsError(null);
      try {
        const grouped = await Promise.all(
          projectList.map(async (project) => {
            const page = await fetchProjectConversations(project.id);
            return [project.id, page.conversations, page.hasMore] as const;
          }),
        );
        const nextMap: Record<string, ConversationSummary[]> = {};
        const nextHasMore: Record<string, boolean> = {};
        grouped.forEach(([projectId, rows, hasMore]) => {
          nextMap[projectId] = rows;
          nextHasMore[projectId] = hasMore;
        });
        setConversationsByProject(nextMap);
        setConversationsHasMoreByProject(nextHasMore);

        const pending = sidebarPendingConvRef.current;
        if (pending && selectedProjectId) {
          const projRows = nextMap[selectedProjectId] ?? [];
          if (projRows.some((r) => r.id === pending.conversationId)) {
            sidebarPendingConvRef.current = null;
          }
        }

        if (selectedProjectId) {
          setSelectedConversationId((current) =>
            resolveConversationSelection(
              selectedProjectId,
              nextMap,
              current,
              sidebarPendingConvRef.current,
            ),
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setConversationsError(message);
      } finally {
        if (!quiet) {
          setIsLoadingConversations(false);
        }
      }
    },
    [projects, selectedProjectId],
  );

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        prepareSendMessagesRequest: ({
          body,
          id,
          messages,
          trigger,
          messageId,
        }) => {
          const ctx = chatApiContextRef.current;
          const request = {
            body: {
              ...body,
              model: ctx.model,
              sessionId: ctx.sessionKey,
              ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}),
              ...(ctx.projectId ? { projectId: ctx.projectId } : {}),
              mode: ctx.mode,
              approveRiskyActions: oneShotRiskApprovalRef.current,
              id,
              messages,
              trigger,
              messageId,
            },
          };
          oneShotRiskApprovalRef.current = false;
          return request;
        },
      }),
    [],
  );

  const { messages, sendMessage, status, stop, error, setMessages } = useChat({
    transport,
    onFinish: () => {
      void reloadConversations({ quiet: true });
    },
  });

  const isLoading = status === "submitted" || status === "streaming";

  const loadMoreConversationsForProject = useCallback(
    async (projectId: string) => {
      if (loadingMoreConversationsForProjectId) return;
      if (!conversationsHasMoreByProject[projectId]) return;
      const current = conversationsByProject[projectId] ?? [];
      setLoadingMoreConversationsForProjectId(projectId);
      setConversationsError(null);
      try {
        const { conversations: nextRows, hasMore } = await fetchProjectConversations(projectId, {
          offset: current.length,
        });
        setConversationsByProject((prev) => {
          const existing = prev[projectId] ?? [];
          const seen = new Set(existing.map((c) => c.id));
          const merged = [...existing];
          for (const c of nextRows) {
            if (!seen.has(c.id)) {
              merged.push(c);
              seen.add(c.id);
            }
          }
          return { ...prev, [projectId]: merged };
        });
        setConversationsHasMoreByProject((prev) => ({ ...prev, [projectId]: hasMore }));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setConversationsError(message);
      } finally {
        setLoadingMoreConversationsForProjectId(null);
      }
    },
    [
      conversationsByProject,
      conversationsHasMoreByProject,
      loadingMoreConversationsForProjectId,
    ],
  );

  const loadOlderMessages = useCallback(async () => {
    if (!selectedConversationId || !messageHistoryHasMore || isLoadingOlderMessages) return;
    const oldest = messages[0];
    if (!oldest?.id) return;
    setIsLoadingOlderMessages(true);
    setHistoryError(null);
    try {
      const { messages: rows, hasMore } = await fetchConversationMessages(selectedConversationId, {
        beforeMessageId: oldest.id,
      });
      setMessageHistoryHasMore(hasMore);
      const olderParsed: UIMessage[] = rows
        .filter((row) => row.role === "user" || row.role === "assistant")
        .map((row) => ({
          id: row.id,
          role: row.role as "user" | "assistant",
          parts: [{ type: "text" as const, text: row.content }],
        }));
      setMessages((prev) => [...olderParsed, ...prev]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setHistoryError(message);
    } finally {
      setIsLoadingOlderMessages(false);
    }
  }, [
    selectedConversationId,
    messageHistoryHasMore,
    isLoadingOlderMessages,
    messages,
    setMessages,
  ]);

  const handleInputChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
  }, []);

  const handleRiskyActionDecision = useCallback(
    (payload: { tool: string; risk: string; input: Record<string, unknown> }, allow: boolean) => {
      if (allow) {
        // Apply approval for this immediate follow-up turn only.
        oneShotRiskApprovalRef.current = true;
        const instruction =
          `Human approved risky action. Execute exactly this now:\n` +
          `${JSON.stringify(payload, null, 2)}`;
        void sendMessage({ text: instruction });
        return;
      }
      void sendMessage({
        text:
          `Human denied risky action. Do not execute it.\n` +
          `Denied action:\n${JSON.stringify(payload, null, 2)}`,
      });
    },
    [sendMessage],
  );

  const liveDiffFiles = useMemo(() => {
    const extracted = extractDiffFilesFromMessages(messages);
    const conv = selectedConversationId;
    if (!conv) return extracted;
    const suppressed = suppressedDiffIdsByConversationRef.current[conv] ?? [];
    if (suppressed.length === 0) return extracted;
    return extracted.filter((d) => !d.id || !suppressed.includes(d.id));
  }, [messages, selectedConversationId, resolvedDiffUiEpoch]);
  const diffFiles = useMemo(
    () => mergeStoredAndLiveDiffFiles(storedDiffFiles, liveDiffFiles),
    [storedDiffFiles, liveDiffFiles],
  );
  const diffTotals = useMemo(
    () => ({
      added: diffFiles.reduce((s, f) => s + f.linesAdded, 0),
      removed: diffFiles.reduce((s, f) => s + f.linesRemoved, 0),
      fileCount: diffFiles.length,
    }),
    [diffFiles],
  );

  const loadStoredDiffs = useCallback(async (conversationId: string) => {
    const rows = await fetchConversationDiffs(conversationId);
    setStoredDiffFiles(mapStoredDiffsToFiles(rows));
  }, []);

  const handleKeepDiff = useCallback(
    async (diff: DiffFile) => {
      if (!selectedConversationId || !diff.id) return;
      setDiffReviewError(null);
      setDiffActionInFlight(diff.id);
      try {
        await keepConversationDiff(selectedConversationId, diff.id);
        const conv = selectedConversationId;
        const map = suppressedDiffIdsByConversationRef.current;
        const prev = map[conv] ?? [];
        if (!prev.includes(diff.id)) {
          map[conv] = [...prev, diff.id];
          setResolvedDiffUiEpoch((n) => n + 1);
        }
        await loadStoredDiffs(selectedConversationId);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setDiffReviewError(message);
      } finally {
        setDiffActionInFlight(null);
      }
    },
    [loadStoredDiffs, selectedConversationId],
  );

  const handleUndoDiff = useCallback(
    async (diff: DiffFile) => {
      if (!selectedConversationId || !diff.id) return;
      setDiffReviewError(null);
      setDiffActionInFlight(diff.id);
      try {
        await undoConversationDiff(selectedConversationId, diff.id);
        const conv = selectedConversationId;
        const map = suppressedDiffIdsByConversationRef.current;
        const prev = map[conv] ?? [];
        if (!prev.includes(diff.id)) {
          map[conv] = [...prev, diff.id];
          setResolvedDiffUiEpoch((n) => n + 1);
        }
        await loadStoredDiffs(selectedConversationId);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setDiffReviewError(message);
      } finally {
        setDiffActionInFlight(null);
      }
    },
    [loadStoredDiffs, selectedConversationId],
  );

  useEffect(() => {
    setDiffReviewError(null);
    if (!selectedConversationId) {
      setStoredDiffFiles([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const rows = await fetchConversationDiffs(selectedConversationId);
        if (!cancelled) {
          setStoredDiffFiles(mapStoredDiffsToFiles(rows));
        }
      } catch {
        if (!cancelled) {
          setStoredDiffFiles([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedConversationId]);

  const activeProjectId = selectedProjectId;
  const activeBranch = projectContext?.branch ?? "unknown";

  useEffect(() => {
    let cancelled = false;
    const loadProjects = async () => {
      setProjectsError(null);
      try {
        const rows = await fetchProjects();
        if (cancelled) return;
        setProjects(rows);
        const stored = window.localStorage.getItem(PROJECT_SELECTION_KEY);
        const nextSelected = stored && rows.some((row) => row.id === stored) ? stored : "";
        setSelectedProjectId(nextSelected);
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setProjectsError(message);
      }
    };
    void loadProjects();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedProjectId) return;
    window.localStorage.setItem(PROJECT_SELECTION_KEY, selectedProjectId);
  }, [selectedProjectId]);

  useEffect(() => {
    const p = sidebarPendingConvRef.current;
    if (p && p.projectId !== selectedProjectId) {
      sidebarPendingConvRef.current = null;
    }
  }, [selectedProjectId]);

  useEffect(() => {
    window.localStorage.setItem(CHAT_MODE_KEY, chatMode);
  }, [chatMode]);

  useEffect(() => {
    if (!selectedProjectId) {
      setProjectContext(null);
      return;
    }
    let cancelled = false;
    const loadProjectContext = async () => {
      try {
        const context = await fetchProjectContext(selectedProjectId);
        if (!cancelled) {
          setProjectContext(context);
        }
      } catch {
        if (!cancelled) {
          setProjectContext(null);
        }
      }
    };
    void loadProjectContext();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId]);

  useEffect(() => {
    if (projects.length === 0) {
      setConversationsByProject({});
      setSelectedConversationId("");
      setIsLoadingConversations(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      setIsLoadingConversations(true);
      setConversationsError(null);
      try {
        const grouped = await Promise.all(
          projects.map(async (project) => {
            const page = await fetchProjectConversations(project.id);
            return [project.id, page.conversations, page.hasMore] as const;
          }),
        );
        if (cancelled) return;
        const nextMap: Record<string, ConversationSummary[]> = {};
        const nextHasMore: Record<string, boolean> = {};
        grouped.forEach(([projectId, rows, hasMore]) => {
          nextMap[projectId] = rows;
          nextHasMore[projectId] = hasMore;
        });
        setConversationsByProject(nextMap);
        setConversationsHasMoreByProject(nextHasMore);

        const pending = sidebarPendingConvRef.current;
        if (pending && selectedProjectId) {
          const projRows = nextMap[selectedProjectId] ?? [];
          if (projRows.some((r) => r.id === pending.conversationId)) {
            sidebarPendingConvRef.current = null;
          }
        }

        if (selectedProjectId) {
          setSelectedConversationId((current) =>
            resolveConversationSelection(
              selectedProjectId,
              nextMap,
              current,
              sidebarPendingConvRef.current,
            ),
          );
        }
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setConversationsError(message);
      } finally {
        if (!cancelled) {
          setIsLoadingConversations(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projects, selectedProjectId]);

  useEffect(() => {
    setSelectedConversationId((current) =>
      resolveConversationSelection(
        selectedProjectId,
        conversationsByProject,
        current,
        sidebarPendingConvRef.current,
      ),
    );
  }, [conversationsByProject, selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId) return;
    if (isLoadingConversations || isCreatingConversation) return;
    const rows = conversationsByProject[selectedProjectId] ?? [];
    if (rows.length > 0) return;
    if (autoInitAttempted[selectedProjectId]) return;
    setAutoInitAttempted((prev) => ({ ...prev, [selectedProjectId]: true }));
    void createConversation();
  }, [
    autoInitAttempted,
    conversationsByProject,
    isCreatingConversation,
    isLoadingConversations,
    selectedProjectId,
  ]);

  useEffect(() => {
    if (!selectedConversationId) {
      setMessages([]);
      setMessageHistoryHasMore(false);
      return;
    }
    let cancelled = false;
    const loadHistory = async () => {
      setHistoryError(null);
      setMessageHistoryHasMore(false);
      try {
        const { messages: rows, hasMore } = await fetchConversationMessages(selectedConversationId);
        if (cancelled) return;
        setMessageHistoryHasMore(hasMore);
        const parsed: UIMessage[] = rows
          .filter((row) => row.role === "user" || row.role === "assistant")
          .map((row) => ({
            id: row.id,
            role: row.role as "user" | "assistant",
            parts: [{ type: "text" as const, text: row.content }],
          }));
        setMessages(parsed);
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setHistoryError(message);
        setMessages([]);
        setMessageHistoryHasMore(false);
      }
    };
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [selectedConversationId, setMessages]);

  useEffect(() => {
    if (activeRightTab !== "Project files") return;
    if (!selectedProjectId) {
      setProjectFilesRoot(null);
      return;
    }
    let cancelled = false;
    const loadProjectFiles = async () => {
      setIsLoadingProjectFiles(true);
      setProjectFilesError(null);
      try {
        const root = await fetchProjectFiles(selectedProjectId, 3);
        if (!cancelled) {
          setProjectFilesRoot(root);
        }
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : String(err);
          setProjectFilesError(message);
          setProjectFilesRoot(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingProjectFiles(false);
        }
      }
    };
    void loadProjectFiles();
    return () => {
      cancelled = true;
    };
  }, [activeRightTab, selectedProjectId]);

  useEffect(() => {
    setTerminalOutput("");
    terminalOffsetRef.current = 0;
    setTerminalError(null);
    setIsTerminalRunning(false);
    setTerminalCwd(null);
    setTerminalLastExitCode(null);
  }, [selectedProjectId]);

  useEffect(() => {
    if (activeRightTab !== "Terminal") return;
    if (!selectedProjectId) return;
    let cancelled = false;
    const tick = async () => {
      if (terminalPollInFlight.current) return;
      terminalPollInFlight.current = true;
      try {
        const offset = terminalOffsetRef.current;
        const out = await fetchProjectTerminalOutput(selectedProjectId, offset);
        if (cancelled) return;
        if (out.text) {
          setTerminalOutput((prev) => prev + out.text);
        }
        terminalOffsetRef.current = out.nextOffset;
        setIsTerminalRunning(out.running);
        setTerminalCwd(out.cwd);
        setTerminalLastExitCode(out.lastExitCode);
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setTerminalError(message);
      } finally {
        terminalPollInFlight.current = false;
      }
    };
    void tick();
    const id = window.setInterval(() => {
      void tick();
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [activeRightTab, selectedProjectId]);

  useEffect(() => {
    if (activeRightTab !== "Terminal") return;
    const el = terminalScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeRightTab, terminalOutput, isTerminalRunning]);

  const createConversation = async () => {
    if (!activeProjectId) return;
    if (isCreatingConversation) return;
    setIsCreatingConversation(true);
    setConversationsError(null);
    try {
      const created = await createProjectConversation(activeProjectId, {
        title: "New conversation",
      });
      sidebarPendingConvRef.current = {
        projectId: activeProjectId,
        conversationId: created.id,
        sessionKey: created.sessionKey,
        title: created.title,
      };
      setSelectedConversationId(created.id);
      setMessages([]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setConversationsError(message);
    } finally {
      setIsCreatingConversation(false);
    }
  };

  const handleSubmitWithTitle = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nextTitle = deriveConversationTitle(input);
    if (nextTitle && selectedConversationId) {
      const pend = sidebarPendingConvRef.current;
      if (pend && pend.conversationId === selectedConversationId) {
        pend.title = nextTitle;
      }
      setConversationsByProject((prev) => ({
        ...prev,
        [selectedProjectId]: (prev[selectedProjectId] ?? []).map((item) =>
          item.id === selectedConversationId
            ? { ...item, title: nextTitle, updatedAt: new Date().toISOString() }
            : item,
        ),
      }));
    }
    const text = input.trim();
    if (!text) return;
    void sendMessage({ text });
    setInput("");
  };

  const loadFolders = async (nextPath?: string) => {
    setIsLoadingFolders(true);
    setFolderError(null);
    try {
      const result = await browseFolders(nextPath);
      setFolderBrowserPath(result.currentPath);
      setFolderEntries(result.directories);
      setFolderParentPath(result.parentPath);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setFolderError(message);
    } finally {
      setIsLoadingFolders(false);
    }
  };

  const openAddProject = () => {
    setIsAddingProject(true);
    setFolderError(null);
    setSelectedFolderPath("");
    setNewProjectName("");
    void loadFolders();
  };

  const addProject = async () => {
    if (!newProjectName.trim() || !selectedFolderPath.trim()) return;
    setIsSavingProject(true);
    setProjectsError(null);
    try {
      const created = await createProject({
        name: newProjectName.trim(),
        rootPath: selectedFolderPath.trim(),
      });
      setProjects((prev) => [...prev, created]);
      setSelectedProjectId(created.id);
      setConversationsByProject((prev) => ({ ...prev, [created.id]: [] }));
      setNewProjectName("");
      setSelectedFolderPath("");
      setIsAddingProject(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setProjectsError(message);
    } finally {
      setIsSavingProject(false);
    }
  };

  const pickWithNativeDialog = async () => {
    type WindowWithDirectoryPicker = Window & {
      showDirectoryPicker?: () => Promise<{ name?: string }>;
    };
    const w = window as WindowWithDirectoryPicker;
    if (!w.showDirectoryPicker) {
      setFolderError("Native folder picker is not supported in this browser.");
      return;
    }
    try {
      const handle = await w.showDirectoryPicker();
      const pickedName = handle?.name?.trim() ?? "";
      if (pickedName && !newProjectName.trim()) {
        setNewProjectName(pickedName);
      }
      if (!pickedName) return;

      const directMatch = folderEntries.find((entry) => entry.name === pickedName);
      if (directMatch) {
        setSelectedFolderPath(directMatch.path);
        setFolderError(null);
        return;
      }

      const discovered = await findFolderPathByName(
        folderBrowserPath || undefined,
        pickedName,
      );
      if (discovered) {
        setSelectedFolderPath(discovered);
        setFolderError(null);
        return;
      }

      setFolderError(
        "Could not auto-resolve absolute path. Use the folder list once for this folder.",
      );
    } catch {
      // cancelled by user
    }
  };

  const findFolderPathByName = async (
    startPath: string | undefined,
    folderName: string,
    maxDepth = 3,
  ): Promise<string | null> => {
    const visited = new Set<string>();
    const queue: Array<{ path?: string; depth: number }> = [{ path: startPath, depth: 0 }];
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) continue;
      const key = current.path || "__home__";
      if (visited.has(key)) continue;
      visited.add(key);

      const result = await browseFolders(current.path);
      const match = result.directories.find((entry) => entry.name === folderName);
      if (match) {
        return match.path;
      }
      if (current.depth >= maxDepth) continue;
      result.directories.slice(0, 40).forEach((entry) => {
        queue.push({ path: entry.path, depth: current.depth + 1 });
      });
    }
    return null;
  };

  const currentModel = models.find((m) => m.id === selectedModel);
  const availableModels = models.filter((m) => m.available).length;
  const hasMessages = messages.length > 0;
  const projectConversations = useMemo<ProjectConversations[]>(() => {
    type Row = { id: string; title: string; updatedAt: string };
    const groups: Array<{
      project: string;
      projectId: string;
      conversations: Row[];
      _projectSort: number;
    }> = [];

    for (const project of projects) {
      const raw = conversationsByProject[project.id] ?? [];
      if (raw.length === 0) continue;

      const sorted = [...raw].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      );
      const _projectSort = new Date(sorted[0]!.updatedAt).getTime();
      groups.push({
        project: project.name,
        projectId: project.id,
        conversations: sorted.map((item) => ({
          id: item.id,
          title: item.title,
          updatedAt: formatUpdatedAt(item.updatedAt),
        })),
        _projectSort,
      });
    }

    groups.sort((a, b) => b._projectSort - a._projectSort);
    return groups.map(({ _projectSort: _s, ...g }) => g);
  }, [conversationsByProject, projects]);
  const selectedProjectName =
    projects.find((p) => p.id === selectedProjectId)?.name ?? "project";
  const terminalPromptPath = formatTerminalCwd(terminalCwd, projectContext?.rootPath ?? null);
  const terminalDisplayText = stripAnsi(terminalOutput);

  const quickPrompts = [
    "Audit this repository for risky SQL usage",
    "Create a patch preview for PromptInput improvements",
    "Plan a minimal frontend refactor for streaming logs",
    "Generate tests for schema validation edge cases",
  ];

  const runTerminalCommand = async () => {
    if (!selectedProjectId) return;
    const cmd = terminalCommand.trim();
    if (!cmd) return;
    setTerminalError(null);
    try {
      await execProjectTerminalCommand(selectedProjectId, cmd);
      setTerminalCommand("");
    } catch (err) {
      const requiresConfirmation =
        typeof err === "object" &&
        err !== null &&
        "requiresConfirmation" in err &&
        (err as { requiresConfirmation?: boolean }).requiresConfirmation === true;
      if (requiresConfirmation) {
        const approved = window.confirm(
          `This command is high risk and needs your approval:\n\n${cmd}\n\nDo you want to run it?`,
        );
        if (!approved) {
          setTerminalError("Command cancelled by user.");
          return;
        }
        try {
          await execProjectTerminalCommand(selectedProjectId, cmd, { confirmRisky: true });
          setTerminalCommand("");
          return;
        } catch (retryErr) {
          const retryMessage = retryErr instanceof Error ? retryErr.message : String(retryErr);
          setTerminalError(retryMessage);
          return;
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      setTerminalError(message);
    }
  };

  return (
    <div className="h-full bg-[#111318] text-zinc-200">
      <header className="flex h-11 items-center justify-between border-b border-zinc-800/90 bg-[#171a21] px-3 text-xs">
        <div className="flex items-center gap-3">
          <span className="font-medium tracking-wide text-zinc-300">Agent Chat</span>
          <span className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-400">
            {activeBranch}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <ModelSelect
            models={models}
            value={selectedModel}
            onChange={onModelChange}
            disabled={isLoading}
          />
          <button className="inline-flex h-8 items-center gap-1 rounded border border-emerald-600/40 bg-emerald-500/10 px-2 text-emerald-300 hover:bg-emerald-500/20">
            <Play className="h-3.5 w-3.5" />
            Run
          </button>
          <button
            className="inline-flex h-8 items-center gap-1 rounded border border-zinc-700 bg-zinc-900/70 px-2 hover:bg-zinc-800"
            onClick={stop}
            disabled={!isLoading}
          >
            <Square className="h-3.5 w-3.5" />
            Stop
          </button>
          <span className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-zinc-400">
            <Circle className="h-2.5 w-2.5 fill-emerald-400 text-emerald-400" />
            Connected
          </span>
        </div>
      </header>

      <div className="grid h-[calc(100%-2.75rem)] min-h-0 grid-cols-[280px_minmax(0,1fr)_360px]">
        <aside className="min-h-0 overflow-auto border-r border-zinc-800 bg-[#141821]">
          <div className="sticky top-0 flex items-center justify-between border-b border-zinc-800 bg-[#171a21] px-3 py-2 text-[11px] uppercase tracking-wide text-zinc-500">
            <span>Conversations by project</span>
            <button
              className="rounded border border-zinc-700 bg-zinc-900/80 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
              onClick={() => void createConversation()}
              disabled={isCreatingConversation || !selectedProjectId}
            >
              {isCreatingConversation ? "..." : "+ Chat"}
            </button>
          </div>
          <div className="space-y-4 p-3">
            {projectsError && (
              <div className="rounded border border-red-900/70 bg-red-950/30 px-2 py-1.5 text-[11px] text-red-300">
                {projectsError}
              </div>
            )}
            {conversationsError && (
              <div className="rounded border border-red-900/70 bg-red-950/30 px-2 py-1.5 text-[11px] text-red-300">
                {conversationsError}
              </div>
            )}
            {isLoadingConversations && (
              <div className="rounded border border-zinc-800 bg-zinc-900/60 px-2 py-1.5 text-[11px] text-zinc-500">
                Loading conversations...
              </div>
            )}
            {projectConversations.map((group) => (
              <section key={group.projectId}>
                <div className="mb-2 text-[11px] uppercase tracking-wide text-zinc-500">{group.project}</div>
                <div className="space-y-1">
                  {group.conversations.map((conversation) => (
                    <button
                      key={conversation.id}
                      className={`w-full rounded border px-2 py-1.5 text-left ${
                        conversation.id === selectedConversationId
                          ? "border-blue-500/40 bg-blue-500/10 text-zinc-100"
                          : "border-zinc-800 bg-zinc-900/50 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900/80"
                      }`}
                      onClick={() => {
                        sidebarPendingConvRef.current = null;
                        setSelectedProjectId(group.projectId);
                        setSelectedConversationId(conversation.id);
                      }}
                    >
                      <div className="truncate text-xs font-medium">{conversation.title}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">{conversation.updatedAt}</div>
                    </button>
                  ))}
                  {conversationsHasMoreByProject[group.projectId] && (
                    <button
                      type="button"
                      className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900/40 px-2 py-1 text-[11px] text-zinc-400 hover:border-zinc-700 hover:bg-zinc-900/70 disabled:opacity-40"
                      disabled={loadingMoreConversationsForProjectId === group.projectId}
                      onClick={() => void loadMoreConversationsForProject(group.projectId)}
                    >
                      {loadingMoreConversationsForProjectId === group.projectId
                        ? "Loading…"
                        : "Load more conversations"}
                    </button>
                  )}
                </div>
              </section>
            ))}
          </div>
        </aside>

        <section className="flex min-h-0 flex-col bg-[#0f1218]">
          <div className="flex h-9 items-center justify-between border-b border-zinc-800 bg-[#171a21] px-3">
            <div className="text-xs font-medium text-zinc-200">{selectedConversation?.title ?? "Chat"}</div>
            <div className="text-[11px] text-zinc-500">
              {status === "streaming"
                ? "Streaming"
                : status === "submitted"
                  ? "Running"
                  : isLoading
                    ? "Busy"
                    : "Idle"}
            </div>
          </div>
          <div className="flex h-8 items-center justify-between border-b border-zinc-800 px-3 text-[11px] text-zinc-500">
            <div className="flex items-center gap-1.5">
              <Circle className="h-2.5 w-2.5 fill-emerald-400 text-emerald-400" />
              {availableModels}/{models.length} models configured
            </div>
            <button
              className="rounded border border-zinc-700 bg-zinc-900/80 px-2 py-1 text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
              onClick={() => {
                setMessages([]);
                setMessageHistoryHasMore(false);
              }}
              disabled={!hasMessages}
            >
              Clear chat
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <MessageList
              messages={messages}
              isLoading={isLoading}
              status={status}
              onRiskyActionDecision={handleRiskyActionDecision}
              hasOlderMessages={messageHistoryHasMore}
              isLoadingOlderMessages={isLoadingOlderMessages}
              onLoadOlderMessages={() => void loadOlderMessages()}
            />
          </div>
          <div className="border-t border-zinc-800 px-3 py-3">
            {error && (
              <div className="mb-2 rounded border border-red-800 bg-red-950/30 px-2 py-1.5 text-xs text-red-300">
                {error.message}
              </div>
            )}
            {historyError && (
              <div className="mb-2 rounded border border-amber-800 bg-amber-950/30 px-2 py-1.5 text-xs text-amber-300">
                {historyError}
              </div>
            )}
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">Mode</span>
              <div
                className="inline-flex rounded-md border border-zinc-700 bg-zinc-900/80 p-0.5"
                role="group"
                aria-label="Chat mode"
              >
                <button
                  type="button"
                  onClick={() => setChatMode("ask")}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    chatMode === "ask"
                      ? "bg-zinc-700 text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Ask
                </button>
                <button
                  type="button"
                  onClick={() => setChatMode("agent")}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    chatMode === "agent"
                      ? "bg-amber-900/50 text-amber-100 ring-1 ring-amber-700/50"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Agent
                </button>
              </div>
              <span className="text-[10px] text-zinc-500">
                {chatMode === "ask"
                  ? "Read-only: explore and explain the project"
                  : "Can write files under the project (path rules apply)"}
              </span>
            </div>
            {diffFiles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActiveRightTab("Diff review");
                  requestAnimationFrame(() => {
                    const el = document.getElementById(`diff-file-${encodeURIComponent(diffFiles[0]!.file)}`);
                    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                  });
                }}
                className="mb-2 flex w-full items-center gap-2 rounded-md border border-zinc-600 bg-zinc-900/90 px-2.5 py-2 text-left transition-colors hover:border-zinc-500 hover:bg-zinc-800/80"
              >
                <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">Changes</span>
                <span className="text-[11px] text-zinc-400">
                  {diffTotals.fileCount} file{diffTotals.fileCount === 1 ? "" : "s"}
                </span>
                <span className="ml-auto flex items-center gap-2 font-mono text-[11px]">
                  <span className="text-emerald-400">+{diffTotals.added}</span>
                  <span className="text-zinc-600">/</span>
                  <span className="text-red-400">−{diffTotals.removed}</span>
                </span>
                <span className="text-[10px] text-zinc-500">Open diff →</span>
              </button>
            )}
            <PromptInput
              value={input}
              onChange={handleInputChange}
              onSubmit={handleSubmitWithTitle}
              onStop={stop}
              isLoading={isLoading}
              disabled={!currentModel?.available || !selectedProjectId || !selectedConversation}
              placeholder={
                currentModel?.available
                  ? selectedProjectId
                    ? selectedConversation
                      ? chatMode === "ask"
                        ? `${currentModel.label} — Ask mode: questions and read-only exploration…`
                        : `${currentModel.label} — Agent mode: can apply file changes…`
                      : "Create a conversation first"
                    : "Select a project first"
                  : "No API key configured for this model"
              }
            />
            <div className="mt-2 flex items-center gap-2">
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="h-8 min-w-44 rounded border border-zinc-700 bg-zinc-900 px-2 text-xs text-zinc-200"
              >
                <option value="">Select project...</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <button
                className="inline-flex h-8 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 text-xs text-zinc-200 hover:bg-zinc-800"
                onClick={openAddProject}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Add project
              </button>
              {projectContext?.rootPath && (
                <span className="truncate text-[10px] text-zinc-500">{projectContext.rootPath}</span>
              )}
            </div>
            {!selectedProjectId && (
              <div className="mt-2 rounded border border-amber-900/60 bg-amber-950/20 px-2 py-1.5 text-[11px] text-amber-300">
                Select a project to start chatting.
              </div>
            )}
            {!hasMessages && selectedProjectId && (
              <div className="mt-2 grid grid-cols-1 gap-1.5">
                {quickPrompts.map((item) => (
                  <button
                    key={item}
                    className="rounded border border-zinc-800 bg-zinc-900/70 px-2 py-1.5 text-left text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    onClick={() => setInput(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <aside className="flex min-h-0 flex-col border-l border-zinc-800 bg-[#141821]">
          <div className="flex h-9 items-center gap-1 border-b border-zinc-800 px-2">
            {RIGHT_TABS.map((tab) => (
              <button
                key={tab}
                className={`rounded px-2 py-1 text-xs ${
                  activeRightTab === tab
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300"
                }`}
                onClick={() => setActiveRightTab(tab)}
              >
                {tab}
                {tab === "Diff review" && diffFiles.length > 0 ? (
                  <span className="ml-1 rounded bg-emerald-900/40 px-1 text-[10px] font-medium text-emerald-300">
                    {diffFiles.length}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <div
            className={`min-h-0 flex-1 p-3 ${
              activeRightTab === "Terminal"
                ? "flex flex-col overflow-hidden"
                : "overflow-auto"
            }`}
          >
            {activeRightTab === "Diff review" && (
              <div className="space-y-3">
                {diffReviewError && (
                  <div className="rounded border border-red-900/60 bg-red-950/40 px-2 py-1.5 text-[11px] text-red-200">
                    {diffReviewError}
                  </div>
                )}
                <div className="rounded border border-zinc-800 bg-zinc-900/50 px-2 py-1 text-[11px] text-zinc-500">
                  Shows <span className="text-zinc-400">writeProjectFile</span> results from this chat session.
                  Reloading or opening old threads may not include tool details until history stores them.
                </div>
                {diffFiles.length === 0 ? (
                  <div className="rounded border border-zinc-800 bg-zinc-900/40 px-2 py-2 text-[11px] text-zinc-500">
                    No file changes yet. Switch to Agent mode and ask the model to edit a file.
                  </div>
                ) : (
                  diffFiles.map((change, idx) => (
                    <details
                      key={change.file}
                      id={`diff-file-${encodeURIComponent(change.file)}`}
                      className="group rounded border border-zinc-800 bg-zinc-900/60"
                      open={idx === 0}
                    >
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 border-b border-zinc-800 px-2 py-1 text-xs font-mono text-zinc-300">
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-open:rotate-90" />
                        <span className="min-w-0 flex-1 truncate">{change.file}</span>
                        <span className="shrink-0 text-[10px] font-sans text-emerald-400">+{change.linesAdded}</span>
                        <span className="shrink-0 text-[10px] font-sans text-red-400">−{change.linesRemoved}</span>
                        {change.id && (
                          <span className="ml-1 inline-flex items-center gap-1">
                            <button
                              type="button"
                              className="rounded border border-zinc-700 bg-zinc-900/80 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                              disabled={diffActionInFlight === change.id}
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                void handleKeepDiff(change);
                              }}
                            >
                              Keep
                            </button>
                            <button
                              type="button"
                              className="rounded border border-amber-700/50 bg-amber-900/20 px-1.5 py-0.5 text-[10px] text-amber-200 hover:bg-amber-800/30 disabled:opacity-50"
                              disabled={diffActionInFlight === change.id || !change.canUndo}
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                void handleUndoDiff(change);
                              }}
                            >
                              Undo
                            </button>
                          </span>
                        )}
                      </summary>
                      {(change.detailUnavailable || change.changesTruncated) && (
                        <div className="border-b border-zinc-800/80 px-2 py-1 text-[10px] text-amber-300/90">
                          {change.detailUnavailable
                            ? "Previous file was too large to load; counts may be incomplete. Open the file locally for a full diff."
                            : "Diff preview truncated; totals above are complete."}
                        </div>
                      )}
                      <div className="max-h-72 space-y-1 overflow-auto p-2 font-mono text-[11px]">
                        {change.unifiedDiff ? (
                          <Diff2HtmlView unifiedDiff={change.unifiedDiff} />
                        ) : change.lines.length === 0 ? (
                          <div className="text-[10px] text-zinc-500">
                            {change.detailUnavailable
                              ? "No inline preview."
                              : "No line-level changes recorded (empty patch)."}
                          </div>
                        ) : (
                          change.lines.map((line, index) => (
                            <div
                              key={`${change.file}-${index}`}
                              className={`rounded px-2 py-1 ${
                                line.type === "added"
                                  ? "bg-emerald-950/30 text-emerald-300"
                                  : "bg-red-950/30 text-red-300"
                              }`}
                            >
                              <span className="mr-2 inline-block w-3 font-bold">
                                {line.type === "added" ? "+" : "-"}
                              </span>
                              {line.text}
                            </div>
                          ))
                        )}
                      </div>
                    </details>
                  ))
                )}
              </div>
            )}
            {activeRightTab === "Terminal" && (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                {terminalError && (
                  <div className="shrink-0 rounded border border-red-900/70 bg-red-950/30 px-2 py-1.5 font-mono text-[11px] text-red-300">
                    {terminalError}
                  </div>
                )}
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[#3c3c3c] bg-[#1e1e1e] shadow-[0_12px_40px_rgba(0,0,0,0.45)] ring-1 ring-black/30">
                  <div className="flex h-8 shrink-0 items-center gap-2 border-b border-[#2d2d2d] bg-[#2d2d2d] px-2">
                    <span className="flex gap-1.5 pl-1" aria-hidden>
                      <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                      <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                      <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                    </span>
                    <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5 text-[11px] text-[#cccccc]">
                      <Terminal className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                      <span className="truncate font-medium">
                        {selectedProjectId ? selectedProjectName : "Shell"}
                      </span>
                      <span className="shrink-0 text-[10px] text-[#858585]">— bash</span>
                    </div>
                    <button
                      type="button"
                      title="Copy output"
                      className="shrink-0 rounded p-1 text-[#cccccc] hover:bg-[#3c3c3c] disabled:opacity-30"
                      disabled={!terminalDisplayText.trim()}
                      onClick={() => {
                        void navigator.clipboard.writeText(terminalDisplayText);
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                  <div
                    ref={terminalScrollRef}
                    className="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[12px] leading-[1.45] text-[#d4d4d4]"
                  >
                    <pre className="whitespace-pre-wrap break-words">
                      {terminalDisplayText ? (
                        terminalDisplayText
                      ) : (
                        <span className="text-[#6a9955]">
                          {selectedProjectId
                            ? "# Output from shell commands appears here. Type below and press Enter."
                            : "# Select a project to run commands in its root directory."}
                        </span>
                      )}
                    </pre>
                  </div>
                  <div className="shrink-0 border-t border-[#2d2d2d] bg-[#252526] px-2 py-1.5">
                    <div className="mb-1 flex items-center gap-2 font-mono text-[10px] text-[#858585]">
                      <span
                        className="min-w-0 truncate"
                        title={terminalCwd ?? projectContext?.rootPath ?? ""}
                      >
                        {selectedProjectId ? terminalPromptPath : "—"}
                      </span>
                      <span className="shrink-0">·</span>
                      <span className="shrink-0">
                        {isTerminalRunning ? (
                          <span className="text-[#cca700]">running…</span>
                        ) : terminalLastExitCode !== null ? (
                          <span
                            className={
                              terminalLastExitCode === 0
                                ? "text-[#89d185]"
                                : "text-[#f48771]"
                            }
                          >
                            exit {terminalLastExitCode}
                          </span>
                        ) : (
                          "idle"
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 font-mono text-[12px]">
                      <span className="shrink-0 select-none text-[#c586c0]">$</span>
                      <input
                        className="min-w-0 flex-1 border-0 bg-transparent text-[#d4d4d4] outline-none placeholder:text-[#6a6a6a] disabled:opacity-50"
                        placeholder={selectedProjectId ? "" : "Select a project first…"}
                        value={terminalCommand}
                        onChange={(e) => setTerminalCommand(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void runTerminalCommand();
                          }
                        }}
                        disabled={!selectedProjectId || isTerminalRunning}
                        spellCheck={false}
                        autoComplete="off"
                        aria-label="Shell command"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}
            {activeRightTab === "Project files" && (
              <div className="space-y-1 text-xs">
                <div className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">Project explorer</div>
                {isLoadingProjectFiles && (
                  <div className="rounded border border-zinc-800 bg-zinc-900/60 px-2 py-1 text-[11px] text-zinc-500">
                    Loading project files...
                  </div>
                )}
                {projectFilesError && (
                  <div className="rounded border border-red-900/70 bg-red-950/30 px-2 py-1.5 text-[11px] text-red-300">
                    {projectFilesError}
                  </div>
                )}
                {!isLoadingProjectFiles && !projectFilesError && (
                  <ProjectFilesTree nodes={projectFilesRoot?.children ?? []} />
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
      {isAddingProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-2xl rounded-lg border border-zinc-700 bg-[#171a21] p-3 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-medium text-zinc-200">Select project folder</div>
              <button
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                onClick={() => setIsAddingProject(false)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              className="mb-2 w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-200"
              placeholder="Project name"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
            />
            <div className="mb-2 flex items-center gap-2">
              <button
                className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                onClick={() => void pickWithNativeDialog()}
              >
                Native picker
              </button>
              <button
                className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
                onClick={() => void loadFolders(folderParentPath ?? undefined)}
                disabled={!folderParentPath || isLoadingFolders}
              >
                Up
              </button>
              <span className="truncate text-xs text-zinc-500">{folderBrowserPath || "Loading..."}</span>
            </div>
            {folderError && (
              <div className="mb-2 rounded border border-red-900/70 bg-red-950/30 px-2 py-1 text-xs text-red-300">
                {folderError}
              </div>
            )}
            <div className="max-h-72 space-y-1 overflow-auto rounded border border-zinc-700 bg-zinc-950/60 p-2">
              {folderEntries.map((entry) => (
                <button
                  key={entry.path}
                  className={`w-full rounded border px-2 py-1.5 text-left text-sm ${
                    selectedFolderPath === entry.path
                      ? "border-blue-500/40 bg-blue-500/10 text-zinc-100"
                      : "border-zinc-800 bg-zinc-900/50 text-zinc-300 hover:bg-zinc-800"
                  }`}
                  onClick={() => {
                    setSelectedFolderPath(entry.path);
                    if (!newProjectName.trim()) setNewProjectName(entry.name);
                  }}
                  onDoubleClick={() => void loadFolders(entry.path)}
                >
                  {entry.name}
                </button>
              ))}
              {!isLoadingFolders && folderEntries.length === 0 && (
                <div className="px-1 text-xs text-zinc-500">No folders found.</div>
              )}
            </div>
            {selectedFolderPath && (
              <div className="mt-2 rounded border border-zinc-800 bg-zinc-950/60 px-2 py-1 text-xs text-zinc-400">
                {selectedFolderPath}
              </div>
            )}
            <div className="mt-3 flex justify-end gap-2">
              <button
                className="rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                onClick={() => setIsAddingProject(false)}
              >
                Cancel
              </button>
              <button
                className="rounded border border-emerald-700/60 bg-emerald-600/10 px-3 py-1.5 text-xs text-emerald-200 disabled:opacity-40"
                onClick={() => void addProject()}
                disabled={isSavingProject || !newProjectName.trim() || !selectedFolderPath.trim()}
              >
                {isSavingProject ? "Adding..." : "Add project"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectFilesTree({ nodes }: { nodes: ProjectFileNode[] }) {
  if (nodes.length === 0) {
    return (
      <div className="rounded border border-zinc-800 bg-zinc-900/40 px-2 py-2 text-[11px] text-zinc-500">
        No files found.
      </div>
    );
  }

  return (
    <div className="h-[520px] rounded border border-zinc-800 bg-zinc-900/30">
      <Tree<ProjectFileNode>
        data={nodes}
        idAccessor="path"
        childrenAccessor={(node) => (node.kind === "folder" ? node.children ?? null : null)}
        rowHeight={28}
        indent={16}
        overscanCount={8}
        openByDefault={false}
        disableMultiSelection
        disableDrag
        disableDrop
        disableEdit
        paddingTop={4}
        paddingBottom={4}
      >
        {ProjectFileNodeRow}
      </Tree>
    </div>
  );
}

function ProjectFileNodeRow({ node, style }: NodeRendererProps<ProjectFileNode>) {
  const isFolder = node.data.kind === "folder";

  return (
    <div style={style} className="px-1">
      <div
        className="flex h-7 items-center rounded px-1.5 text-zinc-300 hover:bg-zinc-800/60"
        onClick={() => {
          if (isFolder) {
            node.toggle();
          }
        }}
      >
        {isFolder ? (
          <>
            {node.isOpen ? (
              <ChevronDown className="mr-1 h-3 w-3 shrink-0 text-zinc-500" />
            ) : (
              <ChevronRight className="mr-1 h-3 w-3 shrink-0 text-zinc-500" />
            )}
            <span className="truncate font-medium text-zinc-200">{node.data.name}</span>
          </>
        ) : (
          <>
            <span className="mr-2 inline-block w-3 text-zinc-500">•</span>
            <span className="truncate font-mono text-[11px] text-zinc-400">{node.data.name}</span>
          </>
        )}
      </div>
    </div>
  );
}

interface ConversationItem {
  id: string;
  title: string;
  updatedAt: string;
}

interface ProjectConversations {
  project: string;
  projectId: string;
  conversations: ConversationItem[];
}

interface ChatViewProps {
  models: AvailableModel[];
  selectedModel: string;
  onModelChange: (id: string) => void;
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const deltaMs = Date.now() - date.getTime();
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (deltaMs < hour) {
    const m = Math.max(1, Math.round(deltaMs / minute));
    return `${m}m ago`;
  }
  if (deltaMs < day) {
    const h = Math.round(deltaMs / hour);
    return `${h}h ago`;
  }
  const d = Math.round(deltaMs / day);
  return `${d}d ago`;
}

function deriveConversationTitle(text: string): string | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  return normalized.slice(0, 60);
}

function Diff2HtmlView({ unifiedDiff }: { unifiedDiff: string }) {
  const diffHtml = useMemo(
    () =>
      Diff2Html.html(unifiedDiff, {
        drawFileList: false,
        matching: "none",
        outputFormat: "line-by-line",
      }),
    [unifiedDiff],
  );

  return (
    <div
      className="diff2html-wrapper overflow-x-auto rounded bg-zinc-950/70 p-2"
      dangerouslySetInnerHTML={{ __html: diffHtml }}
    />
  );
}
