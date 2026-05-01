import type { AvailableModel } from "@/lib/api";
import { cn } from "@/lib/utils";

interface ModelSelectProps {
  models: AvailableModel[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}

const PROVIDER_LABEL: Record<AvailableModel["provider"], string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
};

export function ModelSelect({
  models,
  value,
  onChange,
  disabled,
}: ModelSelectProps) {
  const grouped = models.reduce<Record<string, AvailableModel[]>>(
    (acc, model) => {
      const key = PROVIDER_LABEL[model.provider];
      (acc[key] ??= []).push(model);
      return acc;
    },
    {},
  );

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className={cn(
        "h-9 w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-100",
        "focus:outline-none focus:ring-2 focus:ring-zinc-500",
        "disabled:cursor-not-allowed disabled:opacity-60",
      )}
    >
      {Object.entries(grouped).map(([provider, items]) => (
        <optgroup key={provider} label={provider}>
          {items.map((m) => (
            <option key={m.id} value={m.id} disabled={!m.available}>
              {m.label}
              {!m.available ? " (no API key)" : ""}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
