import { useCallback, useEffect, useRef, useState, Suspense, lazy } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Tree, type NodeRendererProps } from "react-arborist";
import {
  fetchProjectFileContent,
  fetchProjectFiles,
  saveProjectFileContent,
  type ProjectFileNode,
} from "@/lib/api";

const MonacoEditor = lazy(() =>
  import("@monaco-editor/react").then((m) => ({ default: m.default })),
);

function monacoLanguage(filePath: string): string | undefined {
  const dot = filePath.lastIndexOf(".");
  if (dot < 0) return undefined;
  const ext = filePath.slice(dot + 1).toLowerCase();
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    mts: "typescript",
    cts: "typescript",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    json: "json",
    md: "markdown",
    css: "css",
    scss: "scss",
    less: "less",
    html: "html",
    yml: "yaml",
    yaml: "yaml",
    xml: "xml",
    sql: "sql",
    sh: "shell",
    py: "python",
    rs: "rust",
    go: "go",
    toml: "ini",
    env: "shell",
  };
  return map[ext];
}

export interface ProjectFileExplorerPanelProps {
  projectId: string;
}

export function ProjectFileExplorerPanel({ projectId }: ProjectFileExplorerPanelProps) {
  const [treeRoot, setTreeRoot] = useState<ProjectFileNode | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const baselineRef = useRef("");
  const [saveDisabledByServer, setSaveDisabledByServer] = useState(false);
  const [fileMeta, setFileMeta] = useState<{ size: number; truncated: boolean } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const saveActionRef = useRef<() => void>(() => {});
  const dirtyRef = useRef(false);

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    if (!projectId.trim()) {
      setTreeRoot(null);
      setTreeError(null);
      setTreeLoading(false);
      setSelectedPath(null);
      setEditorContent("");
      baselineRef.current = "";
      dirtyRef.current = false;
      setDirty(false);
      setSaveDisabledByServer(false);
      setFileMeta(null);
      setFileError(null);
      setSaveNotice(null);
      return;
    }
    setSelectedPath(null);
    setEditorContent("");
    baselineRef.current = "";
    dirtyRef.current = false;
    setDirty(false);
    setSaveDisabledByServer(false);
    setFileMeta(null);
    setFileError(null);
    setSaveNotice(null);

    let cancelled = false;
    const run = async () => {
      setTreeLoading(true);
      setTreeError(null);
      try {
        const root = await fetchProjectFiles(projectId, 3);
        if (!cancelled) setTreeRoot(root);
      } catch (err) {
        if (!cancelled) {
          setTreeRoot(null);
          setTreeError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setTreeLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const selectFile = useCallback(
    async (nextPath: string) => {
      if (!projectId.trim()) return;
      setSaveNotice(null);
      setFileError(null);
      if (dirtyRef.current) {
        if (!window.confirm("Discard unsaved changes and open another file?")) return;
      }
      setFileLoading(true);
      setSelectedPath(nextPath);
      try {
        const data = await fetchProjectFileContent(projectId, nextPath);
        baselineRef.current = data.content;
        setEditorContent(data.content);
        setDirty(false);
        setSaveDisabledByServer(data.saveDisabled);
        setFileMeta({ size: data.size, truncated: data.truncated });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setFileError(message);
        setEditorContent("");
        baselineRef.current = "";
        setDirty(false);
        setSaveDisabledByServer(true);
        setFileMeta(null);
      } finally {
        setFileLoading(false);
      }
    },
    [projectId],
  );

  const handleSave = useCallback(async () => {
    if (
      !projectId.trim() ||
      !selectedPath ||
      saving ||
      saveDisabledByServer ||
      fileLoading
    )
      return;
    setSaveNotice(null);
    setFileError(null);
    setSaving(true);
    try {
      await saveProjectFileContent(projectId, selectedPath, editorContent);
      baselineRef.current = editorContent;
      setDirty(false);
      setSaveNotice("Saved");
      window.setTimeout(() => setSaveNotice(null), 2500);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setFileError(message);
    } finally {
      setSaving(false);
    }
  }, [projectId, selectedPath, editorContent, saving, saveDisabledByServer, fileLoading]);

  useEffect(() => {
    saveActionRef.current = () => {
      void handleSave();
    };
  }, [handleSave]);

  const onEditorChange = useCallback((value: string | undefined) => {
    const next = value ?? "";
    setEditorContent(next);
    setDirty(next !== baselineRef.current);
  }, []);

  if (!projectId.trim()) {
    return (
      <div className="rounded border border-zinc-800 bg-zinc-900/40 px-2 py-6 text-center text-[11px] text-zinc-500">
        Select a project to browse files.
      </div>
    );
  }

  return (
    <div className="flex h-[520px] min-h-0 gap-2">
      <div className="flex h-full min-h-0 w-[40%] flex-col rounded border border-zinc-800 bg-zinc-900/30">
        {treeLoading && (
          <div className="p-2 text-[11px] text-zinc-500">Loading project files…</div>
        )}
        {treeError && (
          <div className="m-2 rounded border border-red-900/70 bg-red-950/30 px-2 py-1.5 text-[11px] text-red-300">
            {treeError}
          </div>
        )}
        {!treeLoading && !treeError && (
          <ProjectFilesTree
            nodes={treeRoot?.children ?? []}
            selectedPath={selectedPath}
            onSelectFile={(p) => void selectFile(p)}
          />
        )}
      </div>
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded border border-zinc-800 bg-zinc-950/40">
        {!selectedPath && (
          <div className="flex flex-1 items-center justify-center px-3 text-center text-[11px] text-zinc-500">
            Click a file in the tree to load and edit it here.
          </div>
        )}
        {selectedPath && (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 px-2 py-1.5">
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-zinc-400" title={selectedPath}>
                {selectedPath}
              </span>
              {fileMeta && (
                <span className="shrink-0 text-[10px] text-zinc-500">
                  {fileMeta.size.toLocaleString()} bytes
                  {fileMeta.truncated ? " · truncated" : ""}
                </span>
              )}
              <button
                type="button"
                className="shrink-0 rounded border border-emerald-800/60 bg-emerald-950/30 px-2 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-900/40 disabled:opacity-40"
                disabled={saving || fileLoading || !dirty || saveDisabledByServer}
                onClick={() => void handleSave()}
              >
                {saving ? "Saving…" : "Save"}
              </button>
              {saveNotice && <span className="text-[10px] text-emerald-400">{saveNotice}</span>}
            </div>
            {saveDisabledByServer && (
              <div className="shrink-0 border-b border-amber-900/50 bg-amber-950/20 px-2 py-1 text-[10px] text-amber-200/90">
                This file is too large to load fully in the explorer. Saving is disabled until you use another
                tool or editor for the full file.
              </div>
            )}
            {fileError && (
              <div className="shrink-0 border-b border-red-900/50 bg-red-950/25 px-2 py-1 text-[10px] text-red-300">
                {fileError}
              </div>
            )}
            {fileLoading && (
              <div className="shrink-0 px-2 py-1 text-[10px] text-zinc-500">Loading file…</div>
            )}
            <div className="min-h-0 flex-1">
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center text-[11px] text-zinc-500">
                    Loading editor…
                  </div>
                }
              >
                <MonacoEditor
                  key={selectedPath}
                  height="100%"
                  theme="vs-dark"
                  path={selectedPath}
                  language={monacoLanguage(selectedPath)}
                  value={editorContent}
                  onChange={onEditorChange}
                  onMount={(editor, monaco) => {
                    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
                      saveActionRef.current();
                    });
                  }}
                  options={{
                    readOnly: fileLoading,
                    minimap: { enabled: false },
                    fontSize: 12,
                    wordWrap: "on",
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: 2,
                  }}
                />
              </Suspense>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ProjectFilesTree({
  nodes,
  selectedPath,
  onSelectFile,
}: {
  nodes: ProjectFileNode[];
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
}) {
  if (nodes.length === 0) {
    return (
      <div className="p-2 text-[11px] text-zinc-500">No files found.</div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-hidden">
      <Tree<ProjectFileNode>
        data={nodes}
        idAccessor="path"
        childrenAccessor={(node) => (node.kind === "folder" ? node.children ?? null : null)}
        rowHeight={28}
        indent={16}
        overscanCount={8}
        openByDefault={false}
        disableMultiSelection
        disableDrag
        disableDrop
        disableEdit
        paddingTop={4}
        paddingBottom={4}
      >
        {(props) => (
          <ProjectFileNodeRow {...props} selectedPath={selectedPath} onSelectFile={onSelectFile} />
        )}
      </Tree>
    </div>
  );
}

function ProjectFileNodeRow({
  node,
  style,
  selectedPath,
  onSelectFile,
}: NodeRendererProps<ProjectFileNode> & {
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
}) {
  const isFolder = node.data.kind === "folder";
  const isSelected = !isFolder && selectedPath === node.data.path;

  return (
    <div style={style} className="px-1">
      <div
        className={`flex h-7 cursor-pointer items-center rounded px-1.5 text-zinc-300 hover:bg-zinc-800/60 ${
          isSelected ? "bg-zinc-800/80 ring-1 ring-zinc-600/50" : ""
        }`}
        onClick={() => {
          if (isFolder) {
            node.toggle();
            return;
          }
          onSelectFile(node.data.path);
        }}
      >
        {isFolder ? (
          <>
            {node.isOpen ? (
              <ChevronDown className="mr-1 h-3 w-3 shrink-0 text-zinc-500" />
            ) : (
              <ChevronRight className="mr-1 h-3 w-3 shrink-0 text-zinc-500" />
            )}
            <span className="truncate font-medium text-zinc-200">{node.data.name}</span>
          </>
        ) : (
          <>
            <span className="mr-2 inline-block w-3 text-zinc-500">•</span>
            <span className="truncate font-mono text-[11px] text-zinc-400">{node.data.name}</span>
          </>
        )}
      </div>
    </div>
  );
}
