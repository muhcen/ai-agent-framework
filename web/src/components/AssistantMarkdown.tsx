import { useDeferredValue } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Components } from "react-markdown";

const markdownComponents: Components = {
  a: ({ href, children, ...rest }) => (
    <a
      href={href ?? undefined}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-blue-400 underline-offset-2 hover:underline"
      {...rest}
    >
      {children}
    </a>
  ),
  img: ({ alt, ...rest }) => (
    <img
      alt={alt ?? ""}
      className="max-h-96 max-w-full rounded border border-zinc-700"
      {...rest}
    />
  ),
};

const wrapperClass =
  "prose prose-invert prose-sm max-w-none text-zinc-100 " +
  "prose-headings:font-semibold prose-headings:text-zinc-100 prose-h3:text-base " +
  "prose-p:leading-relaxed prose-p:text-zinc-200 " +
  "prose-li:marker:text-zinc-500 prose-li:text-zinc-200 " +
  "prose-strong:text-zinc-50 " +
  "prose-code:rounded prose-code:bg-zinc-800/90 prose-code:px-1 prose-code:py-0.5 prose-code:font-mono prose-code:text-[0.9em] prose-code:text-emerald-200 prose-code:before:content-none prose-code:after:content-none " +
  "prose-pre:bg-zinc-950 prose-pre:border prose-pre:border-zinc-800 prose-pre:text-zinc-200 " +
  "prose-blockquote:border-zinc-600 prose-blockquote:text-zinc-300 " +
  "prose-hr:border-zinc-700 " +
  "prose-table:text-xs prose-th:border prose-th:border-zinc-700 prose-td:border prose-td:border-zinc-700";

export function AssistantMarkdown({
  text,
  /** During live streaming, defer markdown work so the thread stays responsive on long PLAN / tool output. */
  deferMarkdown = false,
}: {
  text: string;
  deferMarkdown?: boolean;
}) {
  const deferred = useDeferredValue(text);
  const markdownSource = deferMarkdown ? deferred : text;
  return (
    <div className={wrapperClass}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {markdownSource}
      </ReactMarkdown>
    </div>
  );
}
