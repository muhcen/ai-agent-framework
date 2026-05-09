import { useEffect, useRef } from "react";
import type { Message } from "@ai-sdk/react";
import { MessageBubble } from "./MessageBubble";

interface MessageListProps {
  messages: Message[];
  isLoading: boolean;
  status?: "submitted" | "streaming" | "ready" | "error";
}

export function MessageList({ messages, isLoading, status }: MessageListProps) {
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

  return (
    <div className="flex flex-col gap-2 p-3">
      {messages.map((m) => (
        <MessageBubble key={m.id} message={m} />
      ))}
      {busy && (
        <div className="flex items-center gap-2 rounded border border-zinc-800 bg-zinc-900/70 px-2 py-1 text-[11px] text-zinc-500">
          <span className="inline-flex h-2 w-2 animate-pulse rounded-full bg-violet-400" />
          {status === "submitted"
            ? "Lead orchestrator is starting…"
            : "Lead orchestrator or specialists are working…"}
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
