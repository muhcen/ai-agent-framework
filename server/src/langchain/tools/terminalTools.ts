import type { StructuredToolInterface } from "@langchain/core/tools";
import { tool } from "langchain";
import { z } from "zod";
import {
  executeTerminalCommand,
  getOrCreateTerminalSession,
  getTerminalOutput,
  waitForTerminalCommandCompletion,
} from "../../terminalSessions.js";

function looksLongRunningCommand(command: string): boolean {
  const normalized = command.trim().toLowerCase();
  // Common dev-server commands that should not block on process exit.
  return (
    /\b(npm|pnpm|yarn)\s+(run\s+)?(dev|start|serve|watch)\b/.test(normalized) ||
    /\b(node|python|python3)\b/.test(normalized)
  );
}

function outputLooksHealthy(text: string): boolean {
  const normalized = text.toLowerCase();
  return (
    normalized.includes("listening on") ||
    normalized.includes("running on") ||
    normalized.includes("server started") ||
    normalized.includes("ready in") ||
    normalized.includes("compiled successfully")
  );
}

const runProjectShellCommandSchema = z.object({
  command: z.string().trim().min(1).max(500),
  confirmRisky: z.boolean().optional(),
});

/**
 * LangChain tools backed by the same in-process terminal sessions as the REST `/terminal/*` API.
 */
export function createTerminalSessionTools(ctx: {
  projectId: string;
  projectRoot: string;
  approveRiskyActions: boolean;
}): StructuredToolInterface[] {
  const { projectId, projectRoot, approveRiskyActions } = ctx;
  return [
    tool(
      async ({ command, confirmRisky }) => {
        getOrCreateTerminalSession(projectId, projectRoot);
        try {
          executeTerminalCommand(projectId, projectRoot, command, {
            confirmRisky: approveRiskyActions && Boolean(confirmRisky),
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (message.includes("requires explicit confirmation")) {
            const approvalPayload = {
              type: "risky-action-required",
              tool: "runProjectShellCommand",
              risk: "shell",
              input: { command, confirmRisky: true },
            };
            throw new Error(
              `RISKY_ACTION_REQUIRED::${JSON.stringify(approvalPayload)}\n` +
                "This command needs human approval in chat.",
            );
          }
          throw err;
        }
        const treatAsLongRunning = looksLongRunningCommand(command);
        if (!treatAsLongRunning) {
          await waitForTerminalCommandCompletion(projectId);
        } else {
          // Give servers a brief startup window, then return while still running.
          await waitForTerminalCommandCompletion(projectId, {
            timeoutMs: 6_000,
            pollMs: 80,
          });
          const startup = getTerminalOutput(projectId, 0);
          if (startup.running && !outputLooksHealthy(startup.text)) {
            // One short extra wait helps slower servers emit a readiness line.
            await waitForTerminalCommandCompletion(projectId, {
              timeoutMs: 4_000,
              pollMs: 100,
            });
          }
        }
        const { text, lastExitCode, running, cwd } = getTerminalOutput(projectId, 0);
        const maxChars = 24_000;
        const output =
          text.length > maxChars ? `…[truncated]\n${text.slice(-maxChars)}` : text;
        return {
          command,
          cwd,
          lastExitCode,
          stillRunning: running,
          output,
        };
      },
      {
        name: "runProjectShellCommand",
        description:
          "Run a single shell command in the project root (non-interactive). Waits for completion and returns stdout/stderr capture. Do not use for long-running servers unless the user asked.",
        schema: runProjectShellCommandSchema,
      },
    ),
  ];
}
