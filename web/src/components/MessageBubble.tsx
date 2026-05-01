import type { Message } from "@ai-sdk/react";
import { cn } from "@/lib/utils";

interface MessageBubbleProps {
  message: Message;
}

export function MessageBubble({ message }: MessageBubbleProps) {
  const isUser = message.role === "user";

  return (
    <div className={cn("flex gap-3", isUser ? "justify-end" : "justify-start")}>
      {!isUser && (
        <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-800 text-xs font-medium text-zinc-300">
          AI
        </div>
      )}
      <div
        className={cn(
          "max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm",
          isUser
            ? "bg-zinc-100 text-zinc-900"
            : "border border-zinc-800 bg-zinc-900 text-zinc-100",
        )}
      >
        <div className="whitespace-pre-wrap break-words">
          {message.content || (
            <span className="text-zinc-500 italic">…</span>
          )}
        </div>
      </div>
    </div>
  );
}
