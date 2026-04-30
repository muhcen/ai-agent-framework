import { useChat } from "@ai-sdk/react";
import { useMemo } from "react";
import type { AvailableModel } from "@/lib/api";
import { MessageList } from "./MessageList";
import { PromptInput } from "./PromptInput";
import { ModelSelect } from "./ModelSelect";
import { Button } from "./ui/Button";
import { Trash2 } from "lucide-react";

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
    stop,
    error,
    setMessages,
  } = useChat({
    api: "/api/chat",
    body: { model: selectedModel, sessionId },
  });

  const currentModel = models.find((m) => m.id === selectedModel);

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-semibold text-zinc-200">AI Chat Demo</h1>
          <span className="text-xs text-zinc-500">
            built with Vercel AI SDK
          </span>
        </div>
        <div className="flex items-center gap-2">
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
            disabled={messages.length === 0 || isLoading}
            aria-label="Clear conversation"
            title="Clear conversation"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto">
        <MessageList messages={messages} isLoading={isLoading} />
      </main>

      <footer className="border-t border-zinc-800 px-4 py-3">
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
              ? `Message ${currentModel.label}…`
              : "No API key configured for this model"
          }
        />
        <p className="mt-2 text-center text-xs text-zinc-600">
          Press Enter to send, Shift+Enter for new line
        </p>
        <p className="mt-1 text-center text-xs text-zinc-600">
          For tickets, the assistant now requires an explicit confirmation before creation.
        </p>
      </footer>
    </div>
  );
}
