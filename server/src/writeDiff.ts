import { createTwoFilesPatch, diffLines } from "diff";

/** Max +/- lines stored in tool result for UI (counts stay exact). */
export const MAX_TOOL_DIFF_CHANGE_ROWS = 450;

export type LineChangeRow = { type: "added" | "removed"; text: string };

export function computeTextLineDiff(prev: string, next: string): {
  linesAdded: number;
  linesRemoved: number;
  changes: LineChangeRow[];
  changesTruncated: boolean;
} {
  const parts = diffLines(prev, next);
  let linesAdded = 0;
  let linesRemoved = 0;
  const changes: LineChangeRow[] = [];

  for (const part of parts) {
    if (!part.added && !part.removed) {
      continue;
    }
    const value = part.value;
    const lines =
      value === ""
        ? []
        : value.endsWith("\n")
          ? value.slice(0, -1).split("\n")
          : value.split("\n");

    for (const line of lines) {
      if (part.added) {
        linesAdded += 1;
        if (changes.length < MAX_TOOL_DIFF_CHANGE_ROWS) {
          changes.push({ type: "added", text: line });
        }
      } else if (part.removed) {
        linesRemoved += 1;
        if (changes.length < MAX_TOOL_DIFF_CHANGE_ROWS) {
          changes.push({ type: "removed", text: line });
        }
      }
    }
  }

  const total = linesAdded + linesRemoved;
  return {
    linesAdded,
    linesRemoved,
    changes,
    changesTruncated: total > MAX_TOOL_DIFF_CHANGE_ROWS,
  };
}

export function computeUnifiedDiff(
  relativePath: string,
  prev: string,
  next: string,
): string {
  return createTwoFilesPatch(
    `a/${relativePath}`,
    `b/${relativePath}`,
    prev,
    next,
    "before",
    "after",
    { context: 3 },
  );
}
