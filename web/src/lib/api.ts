export interface AvailableModel {
  id: string;
  label: string;
  provider: "openai" | "anthropic" | "google";
  available: boolean;
}

export async function fetchModels(): Promise<AvailableModel[]> {
  const res = await fetch("/api/models");
  if (!res.ok) {
    throw new Error(`Failed to load models (${res.status})`);
  }
  const data = (await res.json()) as { models: AvailableModel[] };
  return data.models;
}
