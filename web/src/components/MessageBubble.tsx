import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import { getToolName, isTextUIPart, isToolUIPart } from "ai";
import { cn } from "@/lib/utils";
import { getToolMeta } from "@/lib/toolLabels";
import { ChevronRight, Loader2 } from "lucide-react";

interface MessageBubbleProps {
  message: UIMessage;
}

function safeJson(value: unknown, max = 4000): string {
  try {
    const s = JSON.stringify(value, null, 2);
    return s.length > max ? `${s.slice(0, max)}…` : s;
  } catch {
    return String(value);
  }
}

function userVisibleText(message: UIMessage): string {
  return message.parts
    .filter(isTextUIPart)
    .map((p) => p.text)
    .join("\n");
}

type ToolDisplayState = "partial-call" | "call" | "result";

function toolPartDisplayState(part: ToolUIPart | DynamicToolUIPart): ToolDisplayState {
  if (
    part.state === "output-available" ||
    part.state === "output-error" ||
    part.state === "output-denied"
  ) {
    return "result";
  }
  if (part.state === "input-available" || part.state === "approval-requested") {
    return "call";
  }
  return "partial-call";
}

function narrowToolPart(
  part: UIMessage["parts"][number],
): ToolUIPart | DynamicToolUIPart | null {
  if (!isToolUIPart(part)) return null;
  return part;
}

function ToolPartBlock({ part }: { part: ToolUIPart | DynamicToolUIPart }) {
  const toolName = getToolName(part);
  const meta = getToolMeta(toolName);
  const state = toolPartDisplayState(part);

  const args =
    part.state === "input-streaming"
      ? part.input
      : "input" in part
        ? part.input
        : undefined;
  const result = part.state === "output-available" ? part.output : undefined;
  const errText = part.state === "output-error" ? part.errorText : undefined;

  return (
    <details
      className={cn(
        "rounded border border-zinc-700 bg-zinc-900/80 px-2.5 py-2 text-xs text-zinc-300",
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
      {args != null && typeof args === "object" && Object.keys(args as object).length > 0 && (
        <pre className="mt-2 max-h-32 overflow-auto rounded border border-zinc-800 bg-black/30 p-2 font-mono text-[11px] opacity-90">
          {safeJson(args, 1200)}
        </pre>
      )}
      {state === "result" && result !== undefined && (
        <pre className="mt-2 max-h-48 overflow-auto rounded border border-zinc-800 bg-black/30 p-2 font-mono text-[11px] text-zinc-200">
          {safeJson(result)}
        </pre>
      )}
      {errText && (
        <pre className="mt-2 max-h-48 overflow-auto rounded border border-red-900/50 bg-red-950/20 p-2 font-mono text-[11px] text-red-200">
          {errText}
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
          {userVisibleText(message)}
        </div>
      </div>
    );
  }

  const textParts = message.parts.filter(isTextUIPart).filter((p) => p.text?.trim());
  const hasStructured = message.parts.some(
    (p) => (isTextUIPart(p) && p.text?.trim()) || isToolUIPart(p),
  );

  return (
    <div className="rounded border border-zinc-700 bg-zinc-900/90 px-3 py-2">
      <div className="mb-2 flex items-center justify-between text-[10px] uppercase tracking-wide">
        <span className="text-zinc-400">Agent Response</span>
        <span className="text-zinc-500">step {message.id.slice(0, 6)}</span>
      </div>
      <div className="flex flex-col gap-2">
        {message.parts.map((part, i) => {
          if (isTextUIPart(part) && part.text?.trim()) {
            return (
              <div
                key={i}
                className="whitespace-pre-wrap break-words font-mono text-xs text-zinc-100"
              >
                {part.text}
              </div>
            );
          }
          const toolPart = narrowToolPart(part);
          if (toolPart) {
            return <ToolPartBlock key={i} part={toolPart} />;
          }
          return null;
        })}
        {!hasStructured && (
          <span className="font-mono text-xs italic text-zinc-500">streaming...</span>
        )}
        {textParts.length === 0 && userVisibleText(message).trim() && (
          <div className="whitespace-pre-wrap break-words font-mono text-xs text-zinc-100">
            {userVisibleText(message)}
          </div>
        )}
      </div>
    </div>
  );
}
