import type { StructuredToolInterface } from "@langchain/core/tools";
import { tool } from "langchain";
import { z } from "zod";
import {
  deleteProjectPathFn,
  deleteProjectPathSchema,
  listDir,
  listProjectDirectorySchema,
  readFileLimited,
  readProjectFileSchema,
  searchFiles,
  searchProjectFilesSchema,
  writeProjectFileFn,
  writeProjectFileSchema,
} from "../../projectWorkspaceTools.js";

const MAX_READ_BYTES = 120_000;

export function createWorkspaceFileTools(ctx: {
  root: string;
  allowWrites: boolean;
  approveRiskyActions: boolean;
  onWriteProjectFile?: (payload: {
    relativePath: string;
    linesAdded: number;
    linesRemoved: number;
    unifiedDiff: string;
    previousContent: string | null;
  }) => Promise<string | void> | string | void;
}): StructuredToolInterface[] {
  const root = ctx.root;
  const tools: StructuredToolInterface[] = [
    tool(
      async (input: z.infer<typeof listProjectDirectorySchema>) =>
        listDir(root, input.relativePath),
      {
        name: "listProjectDirectory",
        description:
          "List files and subfolders in a directory of the user's open project. Use relative paths from project root (e.g. '.' or 'server/src').",
        schema: listProjectDirectorySchema,
      },
    ),
    tool(
      async (input: z.infer<typeof readProjectFileSchema>) =>
        readFileLimited(root, input.relativePath, input.maxBytes ?? MAX_READ_BYTES),
      {
        name: "readProjectFile",
        description:
          "Read the contents of a text file in the user's project. Path is relative to project root. Large files are truncated.",
        schema: readProjectFileSchema,
      },
    ),
    tool(
      async (input: z.infer<typeof searchProjectFilesSchema>) =>
        searchFiles(
          root,
          input.query,
          input.relativePath,
          input.caseSensitive ?? false,
        ),
      {
        name: "searchProjectFiles",
        description:
          "Search for a text substring across readable source files in the project. Use after listProjectDirectory when you need to locate symbols or strings.",
        schema: searchProjectFilesSchema,
      },
    ),
  ];

  if (ctx.allowWrites) {
    tools.push(
      tool(
        async (input: z.infer<typeof writeProjectFileSchema>) => {
          const result = await writeProjectFileFn(root, input.relativePath, input.content);
          let conversationDiffId: string | undefined;
          if (ctx.onWriteProjectFile) {
            const persisted = await ctx.onWriteProjectFile({
              relativePath: result.relativePath,
              linesAdded: result.diff.linesAdded,
              linesRemoved: result.diff.linesRemoved,
              unifiedDiff: result.diff.unifiedDiff,
              previousContent: result.previousContent,
            });
            if (typeof persisted === "string" && persisted) {
              conversationDiffId = persisted;
            }
          }
          return { ...result, conversationDiffId };
        },
        {
          name: "writeProjectFile",
          description:
            "Create or overwrite a text file in the project (Agent mode only). Path relative to project root. Creates parent directories if needed.",
          schema: writeProjectFileSchema,
        },
      ),
      tool(
        async (input: z.infer<typeof deleteProjectPathSchema>) => {
          if (!ctx.approveRiskyActions) {
            const approvalPayload = {
              type: "risky-action-required",
              tool: "deleteProjectPath",
              risk: "delete",
              input,
            };
            throw new Error(
              `RISKY_ACTION_REQUIRED::${JSON.stringify(approvalPayload)}\n` +
                "This action needs human approval in chat.",
            );
          }
          return deleteProjectPathFn(root, input.relativePath, input.recursive ?? false);
        },
        {
          name: "deleteProjectPath",
          description:
            "Delete a file or folder in the project (Agent mode only). Path relative to project root. Set recursive=true for folders.",
          schema: deleteProjectPathSchema,
        },
      ),
    );
  }

  return tools;
}
