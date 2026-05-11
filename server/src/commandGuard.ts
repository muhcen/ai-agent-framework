import path from "node:path";

type RiskReason = "delete" | "install";

export type CommandGuardResult =
  | {
      kind: "allow";
      executable: string;
      args: string[];
      resolvedCwd: string;
      riskReasons: RiskReason[];
    }
  | {
      kind: "deny";
      message: string;
    };

const SAFE_COMMANDS = new Set([
  "ls",
  "pwd",
  "echo",
  "cat",
  "head",
  "tail",
  "wc",
  "sort",
  "uniq",
  "cut",
  "sed",
  "awk",
  "rg",
  "rm",
  "rmdir",
  "git",
  "node",
  "python",
  "python3",
  "go",
  "cargo",
  "make",
  "npm",
  "pnpm",
  "yarn",
  "tsc",
  "tsx",
]);

const BLOCKED_CHARS = /[|&;<>{}`$\\\n]/;

function splitCommand(input: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === undefined) continue;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        parts.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (quote) {
    throw new Error("Unclosed quote in command.");
  }
  if (cur.length > 0) {
    parts.push(cur);
  }
  return parts;
}

function hasDeleteRisk(executable: string, args: string[]): boolean {
  if (executable === "rm" || executable === "rmdir") return true;
  if (executable === "git") {
    const joined = args.join(" ").toLowerCase();
    if (joined.includes("clean") || joined.includes("reset --hard")) return true;
  }
  return false;
}

function hasInstallRisk(executable: string, args: string[]): boolean {
  if (executable === "npm" && args[0] === "install") return true;
  if (executable === "pnpm" && (args[0] === "add" || args[0] === "install")) return true;
  if (executable === "yarn" && (args[0] === "add" || args[0] === "install")) return true;
  if ((executable === "python" || executable === "python3") && args[0] === "-m" && args[1] === "pip") {
    return args[2] === "install";
  }
  return false;
}

function looksLikePathArg(arg: string): boolean {
  if (arg === "." || arg === "..") return true;
  if (arg.startsWith("/") || arg.startsWith("./") || arg.startsWith("../") || arg.startsWith("~")) {
    return true;
  }
  return arg.includes("/");
}

function assertPathInsideWorkspace(workspaceRoot: string, cwd: string, arg: string): void {
  if (!looksLikePathArg(arg)) return;
  if (arg.startsWith("~")) {
    throw new Error("Home-relative paths are not allowed. Use paths inside the workspace.");
  }
  const base = path.resolve(cwd);
  const resolved = path.resolve(base, arg);
  const ws = path.resolve(workspaceRoot);
  const wsPrefix = ws.endsWith(path.sep) ? ws : `${ws}${path.sep}`;
  if (resolved !== ws && !resolved.startsWith(wsPrefix)) {
    throw new Error(`Path "${arg}" resolves outside the workspace.`);
  }
}

export function guardCommand(input: {
  command: string;
  workspaceRoot: string;
  cwd: string;
  confirmRisky: boolean;
}): CommandGuardResult {
  const raw = input.command.trim();
  if (!raw) {
    return { kind: "deny", message: "Command cannot be empty." };
  }
  if (BLOCKED_CHARS.test(raw)) {
    return {
      kind: "deny",
      message:
        "Command contains blocked shell control characters. Run a single simple command only.",
    };
  }

  let parts: string[];
  try {
    parts = splitCommand(raw);
  } catch (err) {
    return { kind: "deny", message: err instanceof Error ? err.message : String(err) };
  }
  if (parts.length === 0) {
    return { kind: "deny", message: "Command cannot be empty." };
  }

  const executable = parts[0];
  if (!executable) {
    return { kind: "deny", message: "Command cannot be empty." };
  }
  const args = parts.slice(1);
  if (!SAFE_COMMANDS.has(executable)) {
    return {
      kind: "deny",
      message: `Command "${executable}" is not in the safe allowlist.`,
    };
  }

  const resolvedCwd = path.resolve(input.cwd);
  const riskReasons: RiskReason[] = [];
  if (hasDeleteRisk(executable, args)) riskReasons.push("delete");
  if (hasInstallRisk(executable, args)) riskReasons.push("install");

  if (riskReasons.length > 0 && !input.confirmRisky) {
    return {
      kind: "deny",
      message:
        `Command requires explicit confirmation (${riskReasons.join(", ")} risk). ` +
        `Retry with confirmRisky=true.`,
    };
  }

  try {
    for (const arg of args) {
      if (arg.startsWith("-")) continue;
      assertPathInsideWorkspace(input.workspaceRoot, resolvedCwd, arg);
    }
  } catch (err) {
    return { kind: "deny", message: err instanceof Error ? err.message : String(err) };
  }

  return {
    kind: "allow",
    executable,
    args,
    resolvedCwd,
    riskReasons,
  };
}
