import type { Message } from "@ai-sdk/react";
import { getMessageParts } from "@ai-sdk/ui-utils";
import type { ToolInvocation } from "@ai-sdk/ui-utils";
import { cn } from "@/lib/utils";
import { getToolMeta } from "@/lib/toolLabels";
import { ChevronRight, Loader2 } from "lucide-react";

interface MessageBubbleProps {
  message: Message;
}

function safeJson(value: unknown, max = 4000): string {
  try {
    const s = JSON.stringify(value, null, 2);
    return s.length > max ? `${s.slice(0, max)}…` : s;
  } catch {
    return String(value);
  }
}

function ToolInvocationBlock({ inv }: { inv: ToolInvocation }) {
  const meta = getToolMeta(inv.toolName);
  const isSpecialist = meta.kind === "specialist";
  const state = inv.state;

  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2 text-xs",
        isSpecialist
          ? "border-violet-500/40 bg-violet-950/35 text-violet-100"
          : "border-zinc-600/60 bg-zinc-800/50 text-zinc-300",
      )}
    >
      <div className="flex items-center gap-1.5 font-medium">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
        <span>{meta.label}</span>
        {state !== "result" && (
          <Loader2 className="h-3.5 w-3.5 animate-spin opacity-70" aria-hidden />
        )}
        <span className="ml-auto font-normal text-[10px] uppercase tracking-wide opacity-60">
          {state === "partial-call" ? "preparing" : state === "call" ? "running" : "done"}
        </span>
      </div>
      {"args" in inv && inv.args != null && Object.keys(inv.args as object).length > 0 && (
        <pre className="mt-2 max-h-32 overflow-auto rounded bg-black/20 p-2 font-mono text-[11px] opacity-90">
          {safeJson(inv.args, 1200)}
        </pre>
      )}
      {state === "result" && "result" in inv && (
        <pre className="mt-2 max-h-48 overflow-auto rounded bg-black/25 p-2 font-mono text-[11px] text-zinc-200">
          {safeJson(inv.result)}
        </pre>
      )}
    </div>
  );
}

export function MessageBubble({ message }: MessageBubbleProps) {
  const isUser = message.role === "user";

  if (isUser) {
    return (
      <div className={cn("flex gap-3 justify-end")}>
        <div
          className={cn(
            "max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm",
            "bg-zinc-100 text-zinc-900",
          )}
        >
          <div className="whitespace-pre-wrap break-words">{message.content}</div>
        </div>
      </div>
    );
  }

  const parts = getMessageParts(message);
  const hasStructured = parts.some((p) => p.type !== "text" || (p.type === "text" && p.text));

  return (
    <div className={cn("flex gap-3 justify-start")}>
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-800 text-xs font-medium text-zinc-300">
        AI
      </div>
      <div
        className={cn(
          "flex max-w-[88%] flex-col gap-2 rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm leading-relaxed text-zinc-100 shadow-sm",
        )}
      >
        {parts.map((part, i) => {
          if (part.type === "text" && part.text?.trim()) {
            return (
              <div key={i} className="whitespace-pre-wrap break-words">
                {part.text}
              </div>
            );
          }
          if (part.type === "tool-invocation") {
            return (
              <ToolInvocationBlock key={i} inv={part.toolInvocation} />
            );
          }
          return null;
        })}
        {!hasStructured && !message.content && (
          <span className="text-zinc-500 italic">…</span>
        )}
        {!parts.some((p) => p.type === "text" && p.text?.trim()) &&
          message.content?.trim() && (
            <div className="whitespace-pre-wrap break-words">{message.content}</div>
          )}
      </div>
    </div>
  );
}
