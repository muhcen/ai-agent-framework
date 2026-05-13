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
  hasOlderMessages?: boolean;
  isLoadingOlderMessages?: boolean;
  onLoadOlderMessages?: () => void;
}

export function MessageList({
  messages,
  isLoading,
  status,
  onRiskyActionDecision,
  hasOlderMessages = false,
  isLoadingOlderMessages = false,
  onLoadOlderMessages,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevLastIdRef = useRef<string | undefined>(undefined);
  const scrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (messages.length === 0) {
      prevLastIdRef.current = undefined;
      if (scrollRafRef.current != null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      return;
    }
    const lastId = messages[messages.length - 1]?.id;
    const busy =
      status === "submitted" || status === "streaming" || isLoading;
    if (!busy && lastId === prevLastIdRef.current) return;

    const scroll = () => {
      bottomRef.current?.scrollIntoView({
        behavior: busy ? "auto" : "smooth",
        block: "end",
      });
      prevLastIdRef.current = lastId;
    };

    if (busy) {
      if (scrollRafRef.current != null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        scroll();
      });
    } else {
      if (scrollRafRef.current != null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      scroll();
    }

    return () => {
      if (scrollRafRef.current != null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [messages, isLoading, status]);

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
      {hasOlderMessages && (
        <div className="flex justify-center pb-1">
          <button
            type="button"
            onClick={() => onLoadOlderMessages?.()}
            disabled={isLoadingOlderMessages || !onLoadOlderMessages}
            className="rounded border border-zinc-700 bg-zinc-900/70 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isLoadingOlderMessages ? "Loading…" : "Load older messages"}
          </button>
        </div>
      )}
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
