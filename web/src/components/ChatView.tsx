import { useChat } from "@ai-sdk/react";
import { useMemo, useState, type ChangeEvent } from "react";
import type { AvailableModel } from "@/lib/api";
import { MessageList } from "./MessageList";
import { PromptInput } from "./PromptInput";
import { ModelSelect } from "./ModelSelect";
import { Circle, ChevronRight, Play, Square } from "lucide-react";

const PROJECT_CONVERSATIONS: ProjectConversations[] = [
  {
    project: "ai-agent-framework-demo",
    conversations: [
      { id: "conv-1", title: "Patch preview for PromptInput", updatedAt: "2m ago" },
      { id: "conv-2", title: "Audit SQL usage in server", updatedAt: "14m ago" },
      { id: "conv-3", title: "Plan streaming logs refactor", updatedAt: "1h ago" },
    ],
  },
  {
    project: "infra-playground",
    conversations: [
      { id: "conv-4", title: "Container startup failure", updatedAt: "Yesterday" },
      { id: "conv-5", title: "CI caching improvements", updatedAt: "2d ago" },
    ],
  },
];

const DIFF_CHANGES: DiffFile[] = [
  {
    file: "web/src/components/MessageBubble.tsx",
    lines: [
      { type: "removed", text: '<div className="rounded-2xl border border-zinc-700 bg-zinc-900/70 px-3 py-2">' },
      {
        type: "added",
        text: '<div className="rounded-md border border-zinc-700 bg-zinc-900/90 px-3 py-2 shadow-sm">',
      },
      { type: "added", text: '<span className="text-[11px] text-zinc-400">assistant</span>' },
    ],
  },
  {
    file: "web/src/components/PromptInput.tsx",
    lines: [
      { type: "removed", text: 'placeholder={placeholder ?? "Send a message…"}' },
      { type: "added", text: 'placeholder={placeholder ?? "Ask the agent to inspect, diff, or run tools..."}' },
    ],
  },
  {
    file: "server/src/index.ts",
    lines: [
      { type: "added", text: 'console.log("[server] API listening on http://localhost:4000");' },
      { type: "removed", text: 'console.log("server started");' },
    ],
  },
];

const TERMINAL_LINES = [
  "$ pnpm dev",
  "[web] Vite server ready at http://localhost:5173",
  "[server] API listening on http://localhost:4000",
  "[watch] web/src/components/ChatView.tsx changed",
  "[agent] tool:applyPatch completed (48ms)",
  "[agent] response streaming...",
];

const PROJECT_FILE_TREE: FileNode[] = [
  {
    name: "server",
    kind: "folder",
    children: [
      {
        name: "src",
        kind: "folder",
        children: [
          { name: "index.ts", kind: "file" },
          { name: "models.ts", kind: "file" },
          {
            name: "db",
            kind: "folder",
            children: [
              { name: "client.ts", kind: "file" },
              { name: "conversation.ts", kind: "file" },
              { name: "schema.ts", kind: "file" },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "web",
    kind: "folder",
    children: [
      {
        name: "src",
        kind: "folder",
        children: [
          { name: "App.tsx", kind: "file" },
          {
            name: "components",
            kind: "folder",
            children: [
              { name: "ChatView.tsx", kind: "file" },
              { name: "MessageList.tsx", kind: "file" },
              { name: "PromptInput.tsx", kind: "file" },
            ],
          },
        ],
      },
      { name: "index.html", kind: "file" },
    ],
  },
  { name: "README.md", kind: "file" },
  { name: "package.json", kind: "file" },
];

const RIGHT_TABS = ["Diff review", "Terminal", "Project files"] as const;
type RightTab = (typeof RIGHT_TABS)[number];
const DEFAULT_CONVERSATION_ID = PROJECT_CONVERSATIONS[0]?.conversations[0]?.id ?? "";

export function ChatView({ models, selectedModel, onModelChange }: ChatViewProps) {
  const [activeRightTab, setActiveRightTab] = useState<RightTab>("Diff review");
  const [selectedConversationId, setSelectedConversationId] = useState(DEFAULT_CONVERSATION_ID);

  const sessionId = useMemo(() => {
    const key = "demo_chat_session_id";
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = `sess_${crypto.randomUUID()}`;
    window.localStorage.setItem(key, created);
    return created;
  }, []);

  const { messages, input, handleInputChange, handleSubmit, isLoading, status, stop, error, setMessages } =
    useChat({
      api: "/api/chat",
      body: { model: selectedModel, sessionId },
      maxSteps: 5,
    });

  const currentModel = models.find((m) => m.id === selectedModel);
  const availableModels = models.filter((m) => m.available).length;
  const hasMessages = messages.length > 0;
  const selectedConversation = PROJECT_CONVERSATIONS.flatMap((group) => group.conversations).find(
    (conv) => conv.id === selectedConversationId,
  );
  const quickPrompts = [
    "Audit this repository for risky SQL usage",
    "Create a patch preview for PromptInput improvements",
    "Plan a minimal frontend refactor for streaming logs",
    "Generate tests for schema validation edge cases",
  ];

  return (
    <div className="h-full bg-[#111318] text-zinc-200">
      <header className="flex h-11 items-center justify-between border-b border-zinc-800/90 bg-[#171a21] px-3 text-xs">
        <div className="flex items-center gap-3">
          <span className="font-medium tracking-wide text-zinc-300">ai-agent-framework-demo</span>
          <span className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-400">
            main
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
          <div className="sticky top-0 border-b border-zinc-800 bg-[#171a21] px-3 py-2 text-[11px] uppercase tracking-wide text-zinc-500">
            Conversations by project
          </div>
          <div className="space-y-4 p-3">
            {PROJECT_CONVERSATIONS.map((group) => (
              <section key={group.project}>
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
                      onClick={() => setSelectedConversationId(conversation.id)}
                    >
                      <div className="truncate text-xs font-medium">{conversation.title}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">{conversation.updatedAt}</div>
                    </button>
                  ))}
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
              onClick={() => setMessages([])}
              disabled={!hasMessages}
            >
              Clear chat
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <MessageList messages={messages} isLoading={isLoading} status={status} />
          </div>
          <div className="border-t border-zinc-800 px-3 py-3">
            {error && (
              <div className="mb-2 rounded border border-red-800 bg-red-950/30 px-2 py-1.5 text-xs text-red-300">
                {error.message}
              </div>
            )}
            <PromptInput
              value={input}
              onChange={handleInputChange}
              onSubmit={handleSubmit}
              onStop={stop}
              isLoading={isLoading}
              disabled={!currentModel?.available}
              placeholder={
                currentModel?.available
                  ? `Ask ${currentModel.label} to edit, diff, or run tools...`
                  : "No API key configured for this model"
              }
            />
            {!hasMessages && (
              <div className="mt-2 grid grid-cols-1 gap-1.5">
                {quickPrompts.map((item) => (
                  <button
                    key={item}
                    className="rounded border border-zinc-800 bg-zinc-900/70 px-2 py-1.5 text-left text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    onClick={() =>
                      handleInputChange({
                        target: { value: item },
                      } as ChangeEvent<HTMLTextAreaElement>)
                    }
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
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-3">
            {activeRightTab === "Diff review" && (
              <div className="space-y-3">
                <div className="rounded border border-zinc-800 bg-zinc-900/50 px-2 py-1 text-[11px] text-zinc-500">
                  Read-only review mode
                </div>
                {DIFF_CHANGES.map((change) => (
                  <section key={change.file} className="rounded border border-zinc-800 bg-zinc-900/60">
                    <header className="border-b border-zinc-800 px-2 py-1 text-xs font-mono text-zinc-300">
                      {change.file}
                    </header>
                    <div className="space-y-1 p-2 font-mono text-[11px]">
                      {change.lines.map((line, index) => (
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
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
            {activeRightTab === "Terminal" && (
              <div className="rounded border border-zinc-800 bg-zinc-950/60 p-2 font-mono text-[11px] text-zinc-300">
                {TERMINAL_LINES.map((line) => (
                  <div key={line} className="mb-1 last:mb-0">
                    {line}
                  </div>
                ))}
              </div>
            )}
            {activeRightTab === "Project files" && (
              <div className="space-y-1 text-xs">
                <div className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">Project explorer</div>
                {PROJECT_FILE_TREE.map((node) => (
                  <TreeNode key={node.name} node={node} depth={0} />
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function TreeNode({ node, depth }: { node: FileNode; depth: number }) {
  const indent = depth * 12;
  const hasChildren = node.kind === "folder" && node.children && node.children.length > 0;

  return (
    <div>
      <div
        className="mb-0.5 flex items-center rounded px-1.5 py-1 text-zinc-300 hover:bg-zinc-800/60"
        style={{ paddingLeft: `${indent + 8}px` }}
      >
        {node.kind === "folder" ? (
          <>
            <ChevronRight className="mr-1 h-3 w-3 shrink-0 text-zinc-500" />
            <span className="font-medium text-zinc-200">{node.name}</span>
          </>
        ) : (
          <>
            <span className="mr-2 inline-block w-3 text-zinc-500">•</span>
            <span className="font-mono text-[11px] text-zinc-400">{node.name}</span>
          </>
        )}
      </div>
      {hasChildren &&
        node.children?.map((child) => (
          <TreeNode key={`${node.name}-${child.name}`} node={child} depth={depth + 1} />
        ))}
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
  conversations: ConversationItem[];
}

interface DiffFile {
  file: string;
  lines: Array<{ type: "added" | "removed"; text: string }>;
}

interface FileNode {
  name: string;
  kind: "file" | "folder";
  children?: FileNode[];
}

interface ChatViewProps {
  models: AvailableModel[];
  selectedModel: string;
  onModelChange: (id: string) => void;
}
