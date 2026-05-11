import { useEffect, useRef } from "react";
import type { UIMessage } from "ai";
import { MessageBubble } from "./MessageBubble";

interface MessageListProps {
  messages: UIMessage[];
  isLoading: boolean;
  status?: "submitted" | "streaming" | "ready" | "error";
  onRiskyActionDecision?: (
    payload: { tool: string; risk: string; input: Record<string, unknown> },
    allow: boolean,
  ) => void;
}

export function MessageList({
  messages,
  isLoading,
  status,
  onRiskyActionDecision,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isLoading]);

  if (messages.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-4">
        <div className="w-full rounded border border-zinc-800 bg-zinc-900/60 p-4 text-center">
          <p className="font-mono text-xs uppercase tracking-wide text-zinc-500">Agent Session</p>
          <p className="mt-1 text-sm text-zinc-300">No messages yet. Start with a coding task.</p>
        </div>
      </div>
    );
  }

  const busy =
    status === "submitted" || status === "streaming" || isLoading;
  const lastAssistantIndex = messages.reduce(
    (last, msg, idx) => (msg.role === "assistant" ? idx : last),
    -1,
  );

  return (
    <div className="flex flex-col gap-2 p-3">
      {messages.map((m, idx) => (
        <MessageBubble
          key={m.id}
          message={m}
          isActiveAssistantMessage={m.role === "assistant" && idx === lastAssistantIndex}
          streamStatus={status}
          onRiskyActionDecision={onRiskyActionDecision}
        />
      ))}
      {busy && (
        <div className="flex items-center gap-2 rounded border border-zinc-800 bg-zinc-900/70 px-2 py-1 text-[11px] text-zinc-500">
          <span className="inline-flex h-2 w-2 animate-pulse rounded-full bg-violet-400" />
          {status === "submitted"
            ? "Assistant is starting…"
            : "Assistant is working…"}
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
