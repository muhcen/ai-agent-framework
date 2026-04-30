import { useEffect, useState, type ReactNode } from "react";
import { fetchModels, type AvailableModel } from "@/lib/api";
import { ChatView } from "@/components/ChatView";

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; models: AvailableModel[]; defaultId: string }
  | { kind: "empty"; models: AvailableModel[] };

export default function App() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchModels()
      .then((models) => {
        if (cancelled) return;
        const firstAvailable = models.find((m) => m.available);
        if (!firstAvailable) {
          setState({ kind: "empty", models });
          return;
        }
        setState({ kind: "ready", models, defaultId: firstAvailable.id });
        setSelectedModel(firstAvailable.id);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setState({ kind: "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.kind === "loading") {
    return <CenterMessage>Loading…</CenterMessage>;
  }

  if (state.kind === "error") {
    return (
      <CenterMessage>
        <p className="font-semibold text-red-300">Failed to load models</p>
        <p className="mt-1 text-sm text-zinc-400">{state.message}</p>
        <p className="mt-3 text-xs text-zinc-500">
          Make sure the server is running on port 4000.
        </p>
      </CenterMessage>
    );
  }

  if (state.kind === "empty") {
    return (
      <CenterMessage>
        <p className="font-semibold">No provider keys configured</p>
        <p className="mt-1 text-sm text-zinc-400">
          Add at least one of <code className="text-zinc-300">OPENAI_API_KEY</code>,{" "}
          <code className="text-zinc-300">ANTHROPIC_API_KEY</code>, or{" "}
          <code className="text-zinc-300">GOOGLE_GENERATIVE_AI_API_KEY</code> to{" "}
          <code className="text-zinc-300">.env</code> and restart the server.
        </p>
      </CenterMessage>
    );
  }

  return (
    <ChatView
      models={state.models}
      selectedModel={selectedModel ?? state.defaultId}
      onModelChange={setSelectedModel}
    />
  );
}

function CenterMessage({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-md text-center text-zinc-200">{children}</div>
    </div>
  );
}
