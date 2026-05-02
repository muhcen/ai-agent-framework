import { useChat } from "@ai-sdk/react";
import { useMemo, type ChangeEvent } from "react";
import type { AvailableModel } from "@/lib/api";
import { MessageList } from "./MessageList";
import { PromptInput } from "./PromptInput";
import { ModelSelect } from "./ModelSelect";
import { Button } from "./ui/Button";
import {
  Bot,
  Clock3,
  Compass,
  Home,
  MessageSquare,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";

interface ChatViewProps {
  models: AvailableModel[];
  selectedModel: string;
  onModelChange: (id: string) => void;
}

export function ChatView({
  models,
  selectedModel,
  onModelChange,
}: ChatViewProps) {
  const sessionId = useMemo(() => {
    const key = "demo_chat_session_id";
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = `sess_${crypto.randomUUID()}`;
    window.localStorage.setItem(key, created);
    return created;
  }, []);

  const {
    messages,
    input,
    handleInputChange,
    handleSubmit,
    isLoading,
    status,
    stop,
    error,
    setMessages,
  } = useChat({
    api: "/api/chat",
    body: { model: selectedModel, sessionId },
    maxSteps: 5,
  });

  const currentModel = models.find((m) => m.id === selectedModel);
  const availableModels = models.filter((m) => m.available).length;
  const hasMessages = messages.length > 0;
  const quickPrompts = [
    "Summarize this meeting note",
    "Draft a professional email",
    "Write a SQL query for monthly sales",
    "Refactor this TypeScript function",
  ];

  return (
    <div className="mx-auto flex h-full max-w-7xl gap-3 px-3 py-3">
      <aside className="hidden w-64 shrink-0 flex-col overflow-hidden rounded-2xl border border-zinc-800/80 bg-zinc-950/80 lg:flex">
        <div className="border-b border-zinc-800/80 p-3">
          <Button className="w-full justify-start rounded-xl" onClick={() => setMessages([])}>
            <Plus className="h-4 w-4" />
            New chat
          </Button>
        </div>
        <div className="p-3">
          <button className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-zinc-300 transition-colors hover:bg-zinc-800/80">
            <Search className="h-4 w-4" />
            Search chats
          </button>
        </div>
        <div className="px-3 pb-2 text-xs uppercase tracking-wide text-zinc-500">Recent</div>
        <div className="flex-1 space-y-1 overflow-y-auto px-2 pb-3">
          <button className="w-full rounded-lg bg-zinc-800/80 px-3 py-2 text-left text-sm text-zinc-100">
            Current conversation
          </button>
          <button className="w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200">
            Project planning
          </button>
          <button className="w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200">
            API integration notes
          </button>
          <button className="w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200">
            Bug investigation
          </button>
        </div>
        <div className="border-t border-zinc-800/80 p-2">
          <button className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-zinc-300 hover:bg-zinc-800/70">
            <Settings className="h-4 w-4" />
            Settings
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-800/80 bg-zinc-900/70">
        <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              className="rounded-lg p-2 text-zinc-400 transition-colors hover:bg-zinc-800/80 hover:text-zinc-200 lg:hidden"
              aria-label="Toggle sidebar"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
            <div className="rounded-lg bg-zinc-100 p-1.5 text-zinc-900">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold text-zinc-100">AI Assistant</p>
              <p className="text-xs text-zinc-500">
                Lead model + specialist tools (multi-step)
              </p>
            </div>
          </div>
          <div className="hidden items-center gap-2 md:flex">
            <ModelSelect
              models={models}
              value={selectedModel}
              onChange={onModelChange}
              disabled={isLoading}
            />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMessages([])}
              disabled={!hasMessages || isLoading}
              aria-label="Clear conversation"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[1fr_280px]">
          <div className="flex min-h-0 flex-col">
            <main className="flex-1 overflow-y-auto">
              <MessageList
                messages={messages}
                isLoading={isLoading}
                status={status}
              />
              {!hasMessages && (
                <div className="mx-auto mb-6 grid max-w-3xl grid-cols-1 gap-2 px-4 md:grid-cols-2">
                  {quickPrompts.map((item) => (
                    <button
                      key={item}
                      className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-left text-sm text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800/60"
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
            </main>

            <footer className="border-t border-zinc-800 bg-zinc-950/40 px-4 py-3">
              {error && (
                <div className="mb-2 rounded-md border border-red-900 bg-red-950/40 px-3 py-2 text-sm text-red-300">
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
                    ? `Message ${currentModel.label}...`
                    : "No API key configured for this model"
                }
              />
              <div className="mt-2 flex items-center justify-center gap-2 text-xs text-zinc-500">
                <MessageSquare className="h-3.5 w-3.5" />
                Enter to send, Shift+Enter for new line
              </div>
            </footer>
          </div>

          <aside className="hidden border-l border-zinc-800/80 bg-zinc-950/60 xl:block">
            <div className="space-y-3 p-4">
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
                <p className="text-xs uppercase tracking-wide text-zinc-500">Workspace</p>
                <div className="mt-2 space-y-1">
                  <button className="flex w-full items-center gap-2 rounded-md bg-zinc-800/80 px-2 py-1.5 text-left text-sm text-zinc-200">
                    <Home className="h-4 w-4" />
                    Home
                  </button>
                  <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200">
                    <Compass className="h-4 w-4" />
                    Explore
                  </button>
                  <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200">
                    <Clock3 className="h-4 w-4" />
                    Activity
                  </button>
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
                <p className="text-xs uppercase tracking-wide text-zinc-500">Runtime</p>
                <div className="mt-2 text-sm text-zinc-300">
                  <div className="flex items-center justify-between">
                    <span>Backend</span>
                    <span className="text-zinc-400">/api/chat</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between">
                    <span>Available Models</span>
                    <span className="text-zinc-400">
                      {availableModels}/{models.length}
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-snug text-zinc-500">
                    Specialists use a smaller model when possible (override with{" "}
                    <code className="text-zinc-400">SPECIALIST_MODEL_ID</code> on
                    the server).
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
                <p className="text-xs uppercase tracking-wide text-zinc-500">Model</p>
                <div className="mt-2">
                  <ModelSelect
                    models={models}
                    value={selectedModel}
                    onChange={onModelChange}
                    disabled={isLoading}
                  />
                </div>
                <p className="mt-2 text-xs text-zinc-500">
                  Keys missing models are automatically disabled.
                </p>
              </div>
              <Button
                variant="ghost"
                className="w-full justify-start rounded-xl border border-zinc-800"
                onClick={() => setMessages([])}
                disabled={!hasMessages || isLoading}
              >
                <Bot className="h-4 w-4" />
                Reset current chat
              </Button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
