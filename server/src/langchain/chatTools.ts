import type { StructuredToolInterface } from "@langchain/core/tools";
import { createTerminalSessionTools } from "./tools/terminalTools.js";
import { createWebSearchTools } from "./tools/webSearchTools.js";
import { createWorkspaceFileTools } from "./tools/workspaceFileTools.js";

export type ChatToolsContext = {
  projectId: string | null;
  projectRoot: string | null;
  allowWrites: boolean;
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
      }),
    );
  }

  if (ctx.projectId && ctx.projectRoot) {
    tools.push(
      ...createTerminalSessionTools({
        projectId: ctx.projectId,
        projectRoot: ctx.projectRoot,
      }),
    );
  }

  tools.push(...createWebSearchTools());

  return tools;
}
