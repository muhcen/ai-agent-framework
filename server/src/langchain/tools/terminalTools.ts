import type { StructuredToolInterface } from "@langchain/core/tools";
import { tool } from "langchain";
import { z } from "zod";
import {
  executeTerminalCommand,
  getOrCreateTerminalSession,
  getTerminalOutput,
  waitForTerminalCommandCompletion,
} from "../../terminalSessions.js";

const runProjectShellCommandSchema = z.object({
  command: z.string().trim().min(1).max(500),
});

function assertSafeShellCommand(command: string): void {
  const lowered = command.toLowerCase();
  if (lowered.includes("rm -rf /") || lowered.includes("mkfs")) {
    throw new Error("Command is blocked for safety.");
  }
}

/**
 * LangChain tools backed by the same in-process terminal sessions as the REST `/terminal/*` API.
 */
export function createTerminalSessionTools(ctx: {
  projectId: string;
  projectRoot: string;
}): StructuredToolInterface[] {
  const { projectId, projectRoot } = ctx;
  return [
    tool(
      async ({ command }) => {
        assertSafeShellCommand(command);
        getOrCreateTerminalSession(projectId, projectRoot);
        executeTerminalCommand(projectId, projectRoot, command);
        await waitForTerminalCommandCompletion(projectId);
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
