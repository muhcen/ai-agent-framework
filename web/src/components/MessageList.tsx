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
      <div className="flex h-full items-center justify-center px-6">
        <div className="max-w-md rounded-2xl border border-zinc-800 bg-zinc-950/60 p-6 text-center text-zinc-500">
          <p className="text-lg font-medium text-zinc-200">Start a conversation</p>
          <p className="mt-1 text-sm">
            Choose a model and send your first message.
          </p>
        </div>
      </div>
    );
  }

  const busy =
    status === "submitted" || status === "streaming" || isLoading;

  return (
    <div className="flex flex-col gap-5 px-4 py-6 md:px-6">
      {messages.map((m) => (
        <MessageBubble key={m.id} message={m} />
      ))}
      {busy && (
        <div className="flex items-center gap-2 px-2 text-xs text-zinc-500">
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
