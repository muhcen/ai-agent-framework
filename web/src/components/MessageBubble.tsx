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
    <details
      className={cn(
        "rounded border px-2.5 py-2 text-xs",
        isSpecialist
          ? "border-violet-500/30 bg-violet-500/5 text-violet-200"
          : "border-zinc-700 bg-zinc-900/80 text-zinc-300",
      )}
      open={state !== "result"}
    >
      <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
        <span>{meta.label}</span>
        {state !== "result" && (
          <Loader2 className="h-3.5 w-3.5 animate-spin opacity-70" aria-hidden />
        )}
        <span className="ml-auto font-normal text-[10px] uppercase tracking-wide opacity-60">
          {state === "partial-call" ? "preparing" : state === "call" ? "running" : "done"}
        </span>
      </summary>
      {"args" in inv && inv.args != null && Object.keys(inv.args as object).length > 0 && (
        <pre className="mt-2 max-h-32 overflow-auto rounded border border-zinc-800 bg-black/30 p-2 font-mono text-[11px] opacity-90">
          {safeJson(inv.args, 1200)}
        </pre>
      )}
      {state === "result" && "result" in inv && (
        <pre className="mt-2 max-h-48 overflow-auto rounded border border-zinc-800 bg-black/30 p-2 font-mono text-[11px] text-zinc-200">
          {safeJson(inv.result)}
        </pre>
      )}
    </details>
  );
}

export function MessageBubble({ message }: MessageBubbleProps) {
  const isUser = message.role === "user";

  if (isUser) {
    return (
      <div className="rounded border border-blue-500/30 bg-blue-500/5 px-3 py-2">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-blue-300">Prompt</div>
        <div className="whitespace-pre-wrap break-words font-mono text-xs text-zinc-100">
          {message.content}
        </div>
      </div>
    )
  }

  const parts = getMessageParts(message);
  const hasStructured = parts.some((p) => p.type !== "text" || (p.type === "text" && p.text));

  return (
    <div className="rounded border border-zinc-700 bg-zinc-900/90 px-3 py-2">
      <div className="mb-2 flex items-center justify-between text-[10px] uppercase tracking-wide">
        <span className="text-zinc-400">Agent Response</span>
        <span className="text-zinc-500">step {message.id.slice(0, 6)}</span>
      </div>
      <div className="flex flex-col gap-2">
        {parts.map((part, i) => {
          if (part.type === "text" && part.text?.trim()) {
            return (
              <div key={i} className="whitespace-pre-wrap break-words font-mono text-xs text-zinc-100">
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
          <span className="font-mono text-xs italic text-zinc-500">streaming...</span>
        )}
        {!parts.some((p) => p.type === "text" && p.text?.trim()) &&
          message.content?.trim() && (
            <div className="whitespace-pre-wrap break-words font-mono text-xs text-zinc-100">
              {message.content}
            </div>
          )}
      </div>
    </div>
  );
}
