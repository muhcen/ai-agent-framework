import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import { getToolName, isTextUIPart, isToolUIPart } from "ai";
import { cn } from "@/lib/utils";
import { getToolMeta } from "@/lib/toolLabels";
import { AssistantMarkdown } from "@/components/AssistantMarkdown";
import { ChevronRight, Loader2 } from "lucide-react";

interface MessageBubbleProps {
  message: UIMessage;
  isActiveAssistantMessage?: boolean;
  streamStatus?: "submitted" | "streaming" | "ready" | "error";
  onRiskyActionDecision?: (
    payload: { tool: string; risk: string; input: Record<string, unknown> },
    allow: boolean,
  ) => void;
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

function parseRiskyApproval(errText: string | undefined): {
  tool: string;
  risk: string;
  input: Record<string, unknown>;
} | null {
  if (!errText) return null;
  const marker = "RISKY_ACTION_REQUIRED::";
  const idx = errText.indexOf(marker);
  if (idx < 0) return null;
  const after = errText.slice(idx + marker.length).trim();
  const jsonLine = after.split("\n")[0]?.trim();
  if (!jsonLine) return null;
  try {
    const parsed = JSON.parse(jsonLine) as Record<string, unknown>;
    const tool = typeof parsed.tool === "string" ? parsed.tool : null;
    const risk = typeof parsed.risk === "string" ? parsed.risk : null;
    const input =
      parsed.input && typeof parsed.input === "object" && !Array.isArray(parsed.input)
        ? (parsed.input as Record<string, unknown>)
        : null;
    if (!tool || !risk || !input) return null;
    return { tool, risk, input };
  } catch {
    return null;
  }
}

function extractRiskyApprovals(message: UIMessage): Array<{
  tool: string;
  risk: string;
  input: Record<string, unknown>;
}> {
  const out: Array<{ tool: string; risk: string; input: Record<string, unknown> }> = [];
  const seen = new Set<string>();
  for (const part of message.parts) {
    const toolPart = narrowToolPart(part);
    if (!toolPart) continue;
    let markerText: string | undefined;
    if (toolPart.state === "output-error" || toolPart.state === "output-denied") {
      markerText = toolPart.errorText;
    }
    if (!markerText && toolPart.state === "output-available" && typeof toolPart.output === "string") {
      markerText = toolPart.output;
    }
    const parsed = parseRiskyApproval(markerText);
    if (!parsed) continue;
    const key = JSON.stringify(parsed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed);
  }
  return out;
}

function parsePlanSteps(text: string): string[] {
  const planIdx = text.search(/(^|\n)PLAN:\s*/i);
  if (planIdx < 0) return [];
  const afterPlan = text.slice(planIdx);
  const steps: string[] = [];
  for (const line of afterPlan.split("\n")) {
    const normalized = line.trim();
    const m = normalized.match(/^(\d+)\s*[\).:-]\s+(.+)$/);
    if (!m) {
      if (steps.length > 0 && normalized.length === 0) break;
      continue;
    }
    const num = Number.parseInt(m[1]!, 10);
    if (!Number.isFinite(num) || num < 1) continue;
    const expected = steps.length + 1;
    // Only accept a strict 1..N plan. Stops when the model starts another numbered list
    // (e.g. "1. Bug …" under findings) which previously inflated the step count.
    if (num !== expected) break;
    steps.push(m[2]!.trim());
  }
  return steps;
}

function cleanAssistantText(text: string): string {
  let cleaned = text;
  // Remove duplicated UI-like prefixes from model output.
  cleaned = cleaned.replace(/^\s*Agent Response\s*\n?/i, "");
  cleaned = cleaned.replace(/^\s*step\s+[a-z0-9_-]{4,}\s*\n?/i, "");
  // Fix common token-join artifact: "....Step 3 complete" -> "...\n\nStep 3 complete".
  cleaned = cleaned.replace(/([.!?])\s*(Step\s+\d+\s+complete:)/g, "$1\n\n$2");
  // Collapse excessive blank lines but keep paragraph spacing.
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n");
  return cleaned.trim();
}

function toolProgress(message: UIMessage): { completed: number; hasRunningTool: boolean } {
  let completed = 0;
  let hasRunningTool = false;
  for (const part of message.parts) {
    const toolPart = narrowToolPart(part);
    if (!toolPart) continue;
    const state = toolPartDisplayState(toolPart);
    if (state === "result") completed += 1;
    if (state !== "result") hasRunningTool = true;
  }
  return { completed, hasRunningTool };
}

function ToolPartBlock({
  part,
}: {
  part: ToolUIPart | DynamicToolUIPart;
}) {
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
  const riskyAction = parseRiskyApproval(errText);
  const visibleErrText =
    riskyAction != null ? "Pending human approval for this risky action." : errText;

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
      {visibleErrText && (
        <pre className="mt-2 max-h-48 overflow-auto rounded border border-red-900/50 bg-red-950/20 p-2 font-mono text-[11px] text-red-200">
          {visibleErrText}
        </pre>
      )}
    </details>
  );
}

export function MessageBubble({
  message,
  isActiveAssistantMessage,
  streamStatus,
  onRiskyActionDecision,
}: MessageBubbleProps) {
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
  const allVisibleText = textParts.map((p) => cleanAssistantText(p.text)).join("\n");
  const planSteps = parsePlanSteps(allVisibleText);
  const planTotal = planSteps.length;
  const { completed: completedToolSteps, hasRunningTool } = toolProgress(message);
  const showThinkingOnly =
    isActiveAssistantMessage && (streamStatus === "submitted" || streamStatus === "streaming");
  const floatingProgressClass = showThinkingOnly
    ? "sticky top-2 z-20 shadow-lg backdrop-blur-sm"
    : "";
  const showPlanProgress = planTotal >= 2 && (showThinkingOnly || completedToolSteps > 0);
  const boundedCompleted = Math.min(planTotal, completedToolSteps);
  const currentStep = showThinkingOnly
    ? Math.min(planTotal, Math.max(1, boundedCompleted + 1))
    : Math.max(1, planTotal);
  const progressPercent =
    planTotal > 0 ? Math.round((Math.min(currentStep, planTotal) / planTotal) * 100) : 0;
  const currentStepTitle =
    showPlanProgress && planTotal > 0 ? planSteps[Math.min(currentStep, planTotal) - 1] : null;
  const riskyApprovals = extractRiskyApprovals(message);
  const hasStructured = message.parts.some(
    (p) => (isTextUIPart(p) && p.text?.trim()) || isToolUIPart(p),
  );

  return (
    <div className="rounded border border-zinc-700 bg-zinc-900/90 px-3 py-2">
      {showPlanProgress ? (
        <div
          className={cn(
            "mb-2 rounded border border-violet-700/40 bg-violet-950/20 p-2",
            floatingProgressClass,
          )}
        >
          <div className="flex items-center justify-between text-[11px] text-violet-200">
            <span>
              Step {Math.min(currentStep, planTotal)}/{planTotal}
            </span>
            <span className="text-[10px] uppercase tracking-wide text-violet-300/80">
              {showThinkingOnly ? (hasRunningTool ? "running" : "planning") : "done"}
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-violet-900/40">
            <div
              className="h-full rounded bg-violet-400 transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          {currentStepTitle && (
            <div className="mt-1.5 truncate text-[11px] text-zinc-200">{currentStepTitle}</div>
          )}
        </div>
      ) : showThinkingOnly ? (
        <div
          className={cn(
            "mb-2 inline-flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-900/70 px-2 py-1 text-[11px] text-zinc-400",
            floatingProgressClass,
          )}
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Thinking...
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        {message.parts.map((part, i) => {
          if (isTextUIPart(part) && part.text?.trim()) {
            const visible = cleanAssistantText(part.text);
            if (!visible) return null;
            return (
              <div key={i} className="break-words text-sm">
                <AssistantMarkdown text={visible} deferMarkdown={showThinkingOnly} />
              </div>
            );
          }
          const toolPart = narrowToolPart(part);
          if (toolPart) {
            return (
              <ToolPartBlock
                key={i}
                part={toolPart}
              />
            );
          }
          return null;
        })}
        {riskyApprovals.length > 0 &&
          riskyApprovals.map((approval, idx) => (
            <div
              key={`${approval.tool}-${idx}`}
              className="rounded border border-amber-700/50 bg-amber-950/30 p-2"
            >
              <div className="mb-1 text-[11px] font-medium text-amber-200">
                Risky action needs your approval
              </div>
              <div className="text-[11px] text-amber-100/90">
                Tool: <span className="font-mono">{approval.tool}</span> ({approval.risk})
              </div>
              <pre className="mt-1 max-h-32 overflow-auto rounded border border-amber-900/40 bg-black/20 p-2 font-mono text-[11px] text-amber-100/90">
                {safeJson(approval.input, 1200)}
              </pre>
              {onRiskyActionDecision && (
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRiskyActionDecision(approval, true)}
                    className="rounded border border-emerald-700/50 bg-emerald-900/30 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-800/40"
                  >
                    Allow
                  </button>
                  <button
                    type="button"
                    onClick={() => onRiskyActionDecision(approval, false)}
                    className="rounded border border-red-700/50 bg-red-900/30 px-2 py-1 text-[11px] text-red-200 hover:bg-red-800/40"
                  >
                    Deny
                  </button>
                </div>
              )}
            </div>
          ))}
        {!hasStructured && (
          <span className="font-mono text-xs italic text-zinc-500">streaming...</span>
        )}
        {textParts.length === 0 && userVisibleText(message).trim() && (
          <div className="break-words text-sm">
            <AssistantMarkdown text={userVisibleText(message)} deferMarkdown={showThinkingOnly} />
          </div>
        )}
      </div>
    </div>
  );
}
