import { spawn, type ChildProcess } from "node:child_process";
import { guardCommand } from "./commandGuard.js";

type Session = {
  projectId: string;
  cwd: string;
  output: string;
  running: boolean;
  lastExitCode: number | null;
  child: ChildProcess | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
};

const sessions = new Map<string, Session>();
const MAX_OUTPUT = 200_000;
/** Demo safety: kill commands that never exit (e.g. waiting for stdin). */
const COMMAND_TIMEOUT_MS = 120_000;

function appendOutput(session: Session, chunk: string) {
  session.output += chunk;
  if (session.output.length > MAX_OUTPUT) {
    session.output = `\n...[truncated]...\n${session.output.slice(-MAX_OUTPUT)}`;
  }
}

export function getOrCreateTerminalSession(projectId: string, cwd: string): Session {
  const existing = sessions.get(projectId);
  if (existing) {
    if (existing.cwd !== cwd) {
      existing.cwd = cwd;
    }
    return existing;
  }
  const created: Session = {
    projectId,
    cwd,
    output: "",
    running: false,
    lastExitCode: null,
    child: null,
    timeoutId: null,
  };
  sessions.set(projectId, created);
  return created;
}

export function getTerminalOutput(projectId: string, offset = 0) {
  const session = sessions.get(projectId);
  if (!session) {
    return {
      text: "",
      nextOffset: 0,
      running: false,
      lastExitCode: null as number | null,
      cwd: null as string | null,
    };
  }
  const safeOffset = Math.max(0, Math.min(offset, session.output.length));
  return {
    text: session.output.slice(safeOffset),
    nextOffset: session.output.length,
    running: session.running,
    lastExitCode: session.lastExitCode,
    cwd: session.cwd,
  };
}

export function executeTerminalCommand(
  projectId: string,
  workspaceRoot: string,
  command: string,
  options?: { confirmRisky?: boolean },
) {
  const session = getOrCreateTerminalSession(projectId, workspaceRoot);
  // Recover from stale lock state if a prior process already exited/crashed.
  if (session.running && !session.child) {
    session.running = false;
  }
  if (session.running) {
    throw new Error("A command is already running in this project terminal.");
  }

  const guard = guardCommand({
    command,
    workspaceRoot,
    cwd: session.cwd,
    confirmRisky: Boolean(options?.confirmRisky),
  });
  if (guard.kind === "deny") {
    console.warn("[terminal] blocked command", {
      projectId,
      command,
      cwd: session.cwd,
      reason: guard.message,
    });
    throw new Error(guard.message);
  }
  console.info("[terminal] executing command", {
    projectId,
    command,
    cwd: guard.resolvedCwd,
    riskReasons: guard.riskReasons,
    confirmed: Boolean(options?.confirmRisky),
  });

  session.running = true;
  appendOutput(session, `\n$ ${command}\n`);
  if (guard.riskReasons.length > 0) {
    appendOutput(session, `[risk confirmed: ${guard.riskReasons.join(", ")}]\n`);
  }

  let child: ChildProcess;
  try {
    child = spawn(guard.executable, guard.args, {
      cwd: guard.resolvedCwd,
      shell: false,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    session.running = false;
    const msg = e instanceof Error ? e.message : String(e);
    appendOutput(session, `\n[spawn error] ${msg}\n`);
    session.lastExitCode = 1;
    return;
  }

  session.child = child;
  let finished = false;

  const done = (code: number | null, note?: string) => {
    if (finished) return;
    finished = true;
    if (session.timeoutId) {
      clearTimeout(session.timeoutId);
      session.timeoutId = null;
    }
    if (session.child !== child) {
      return;
    }
    session.child = null;
    session.running = false;
    session.lastExitCode = code;
    if (note) {
      appendOutput(session, note);
    }
    appendOutput(session, `\n[exit ${code ?? 0}]\n`);
  };

  session.timeoutId = setTimeout(() => {
    if (finished || session.child !== child) return;
    appendOutput(session, `\n[timeout after ${COMMAND_TIMEOUT_MS / 1000}s — killing process]\n`);
    try {
      child.kill("SIGTERM");
    } catch {
      /* ignore */
    }
    setTimeout(() => {
      if (!finished && session.child === child) {
        try {
          child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }
    }, 5_000).unref?.();
  }, COMMAND_TIMEOUT_MS);
  session.timeoutId.unref?.();

  child.stdout?.on("data", (buf) => {
    appendOutput(session, String(buf));
  });
  child.stderr?.on("data", (buf) => {
    appendOutput(session, String(buf));
  });

  child.on("error", (err) => {
    if (session.child !== child) return;
    done(1, `\n[process error] ${err.message}\n`);
  });

  child.on("close", (code) => {
    done(code);
  });
}

/** Poll until the project terminal is idle or timeout (for agent/HTTP callers that need output). */
export async function waitForTerminalCommandCompletion(
  projectId: string,
  options?: { pollMs?: number; timeoutMs?: number },
): Promise<void> {
  const pollMs = options?.pollMs ?? 80;
  const timeoutMs = options?.timeoutMs ?? 130_000;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const s = sessions.get(projectId);
    if (!s || !s.running) return;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

