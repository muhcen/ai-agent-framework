import type { StructuredToolInterface } from "@langchain/core/tools";
import { createTerminalSessionTools } from "./tools/terminalTools.js";
import { createWebSearchTools } from "./tools/webSearchTools.js";
import { createWorkspaceFileTools } from "./tools/workspaceFileTools.js";

export type ChatToolsContext = {
  projectId: string | null;
  projectRoot: string | null;
  allowWrites: boolean;
  approveRiskyActions: boolean;
  onWriteProjectFile?: (payload: {
    relativePath: string;
    linesAdded: number;
    linesRemoved: number;
    unifiedDiff: string;
    previousContent: string | null;
  }) => Promise<string | void> | string | void;
};

export function createChatLangchainTools(
  ctx: ChatToolsContext,
): StructuredToolInterface[] {
  const tools: StructuredToolInterface[] = [];

  if (ctx.projectRoot) {
    tools.push(
      ...createWorkspaceFileTools({
        root: ctx.projectRoot,
        allowWrites: ctx.allowWrites,
        approveRiskyActions: ctx.approveRiskyActions,
        onWriteProjectFile: ctx.onWriteProjectFile,
      }),
    );
  }

  if (ctx.projectId && ctx.projectRoot) {
    tools.push(
      ...createTerminalSessionTools({
        projectId: ctx.projectId,
        projectRoot: ctx.projectRoot,
        approveRiskyActions: ctx.approveRiskyActions,
      }),
    );
  }

  tools.push(...createWebSearchTools());

  return tools;
}
