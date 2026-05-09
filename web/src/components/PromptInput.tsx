import { useRef, type ChangeEvent, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "./ui/Button";
import { cn } from "@/lib/utils";

interface PromptInputProps {
  value: string;
  onChange: (e: ChangeEvent<HTMLTextAreaElement>) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onStop: () => void;
  isLoading: boolean;
  disabled?: boolean;
  placeholder?: string;
}

export function PromptInput({
  value,
  onChange,
  onSubmit,
  onStop,
  isLoading,
  disabled,
  placeholder,
}: PromptInputProps) {
  const formRef = useRef<HTMLFormElement>(null);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  const canSubmit = value.trim().length > 0 && !isLoading && !disabled;

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className={cn(
        "flex w-full items-end gap-2 rounded border border-zinc-700 bg-zinc-900/90 p-2",
        "focus-within:border-blue-500/60 focus-within:ring-1 focus-within:ring-blue-500/40",
      )}
    >
      <textarea
        value={value}
        onChange={onChange}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        placeholder={placeholder ?? "Send a message…"}
        rows={1}
        className={cn(
          "flex-1 resize-none bg-transparent px-2 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500",
          "max-h-[200px] min-h-[44px] focus:outline-none disabled:cursor-not-allowed",
        )}
      />
      {isLoading ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onStop}
          aria-label="Stop generating"
        >
          <Square className="h-4 w-4" fill="currentColor" />
        </Button>
      ) : (
        <Button
          type="submit"
          size="icon"
          disabled={!canSubmit}
          aria-label="Send message"
        >
          <ArrowUp className="h-4 w-4" />
        </Button>
      )}
    </form>
  );
}
