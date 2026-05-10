import {
  MODEL_SPECS,
  getModelSpec,
  type ModelId,
  type ModelSpec,
  type Provider,
} from "./modelRegistry.js";

export type { ModelId, Provider, ModelSpec };
export { MODEL_SPECS, getModelSpec };

export interface AvailableModel {
  id: ModelId;
  label: string;
  provider: Provider;
  available: boolean;
}

export function listModels(): AvailableModel[] {
  return MODEL_SPECS.map((m) => ({
    id: m.id,
    label: m.label,
    provider: m.provider,
    available: Boolean(process.env[m.envKey]),
  }));
}

export class ModelError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ModelError";
  }
}
