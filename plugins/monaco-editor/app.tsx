import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { Shell } from "@get-bb/plugin";
import { definePlugin, useService } from "@get-bb/plugin/app";
import {
  useCodeTheme,
  useFixedTabTarget,
  type FileOpenerProps,
  type JsonValue,
  type ThreadTabProps,
} from "@get-bb/plugin/ui";
import type * as MonacoNs from "monaco-editor";
import { Icon } from "@/components/ui/icon";
import type { z } from "zod";
import { MonacoEditor, type sourceSchema } from "./contract.js";
import {
  CLAIMED_EXTENSIONS,
  CLAIMED_FILENAMES,
  languageForPath,
} from "./lib/languages.js";
import {
  loadMonaco,
  overflowWidgetsNode,
  setOverflowWidgetsTheme,
} from "./lib/monaco-loader.js";
import { applyCodeTheme, editorBackground } from "./lib/monaco-theme.js";
import { cn } from "@/lib/utils";
import { FileToolbar, type SaveIndicator } from "./components/FileToolbar.js";
import { FileTreePanel } from "./components/FileTreePanel.js";
import { QuickOpen } from "./components/QuickOpen.js";
import {
  useBaseContent,
  useWorkspaceChanges,
  type WorkspaceChanges,
} from "./lib/git-changes.js";
import {
  absoluteTreePath,
  treeRelativePath,
  type FlatEntry,
} from "./lib/file-tree.js";
import { bindEditor, createFileModel } from "./lib/navigation.js";
import {
  EDITOR_COMMANDS,
  forgetEditor,
  isCommandAvailable,
  markEditorActive,
  runEditorCommand,
} from "./lib/editor-commands.js";

type SaveState =
  | { kind: "clean" }
  | {
      kind: "reloaded";
      discardedContent: string;
      discardedSha256: string | null;
    }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  | { kind: "conflict"; currentSha256: string | null };

function revealLineRange(
  editor: MonacoNs.editor.IStandaloneCodeEditor,
  lineRange: FileOpenerProps["lineRange"],
) {
  const model = editor.getModel();
  if (lineRange == null || model === null) return;
  const startLineNumber = Math.min(
    lineRange.startLineNumber,
    model.getLineCount(),
  );
  const endLineNumber = Math.min(lineRange.endLineNumber, model.getLineCount());
  const selection = {
    startLineNumber,
    startColumn: 1,
    endLineNumber,
    endColumn: model.getLineMaxColumn(endLineNumber),
  };
  editor.setSelection(selection);
  editor.revealRangeInCenter(selection);
}

type FileSource = z.infer<typeof sourceSchema>;

interface ActiveFile {
  path: string;
  source: FileSource;
  mode: "file" | "diff";
}

interface HistoryEntry {
  file: ActiveFile;
  range: MonacoNs.IRange | null;
}

const HISTORY_LIMIT = 50;

let diffBaseCounter = 0;

type EditorTabTarget = { kind: "quickOpen" };

const editorTabTarget = {
  validate(value: JsonValue): value is EditorTabTarget {
    return (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      value.kind === "quickOpen"
    );
  },
};

const EDITOR_TAB_REFERENCE = {
  id: "editor",
  context: { kind: "thread" },
  availability: "fixed",
  target: editorTabTarget,
} as const;

type LineRange = FileOpenerProps["lineRange"];

function rangeToLineRange(range: MonacoNs.IRange | null): LineRange {
  if (range === null) return null;
  return {
    startLineNumber: range.startLineNumber,
    endLineNumber: range.endLineNumber,
  };
}

function revealSelection(
  editor: MonacoNs.editor.ICodeEditor,
  range: MonacoNs.IRange,
) {
  editor.setSelection(range);
  editor.revealRangeInCenter(range);
}

function workspaceSourceOf(source: FileSource): FileSource {
  return source.kind === "host" ? { ...source, kind: "workspace" } : source;
}

function MonacoFileOpener({
  path,
  source: openedSource,
  Original,
  lineRange,
}: FileOpenerProps) {
  const source = useMemo<FileSource>(() => {
    const { hostId, ...rest } = openedSource;
    return hostId === undefined
      ? rest
      : { ...rest, experimental_hostId: hostId };
  }, [openedSource]);
  return (
    <WorkspaceEditor
      path={path}
      source={source}
      lineRange={lineRange}
      Original={Original}
      docked={false}
      environmentId={null}
      changes={null}
      quickOpenSequence={null}
    />
  );
}

const LAST_FILE_KEY_PREFIX = "bb-plugin-monaco-editor:last-file:";

function readLastFile(threadId: string): string | null {
  try {
    return window.localStorage.getItem(`${LAST_FILE_KEY_PREFIX}${threadId}`);
  } catch {
    return null;
  }
}

function storeLastFile(threadId: string, file: ActiveFile) {
  if (file.source.kind !== "workspace") return;
  try {
    window.localStorage.setItem(
      `${LAST_FILE_KEY_PREFIX}${threadId}`,
      file.path,
    );
  } catch {}
}

function EditorTab({ threadId, environment }: ThreadTabProps) {
  const environmentId = environment?.id ?? null;
  const source = useMemo<FileSource>(
    () => ({ kind: "workspace", threadId, environmentId, projectId: null }),
    [threadId, environmentId],
  );
  const [initialPath] = useState(() => readLastFile(threadId));
  const onActiveFileChange = useCallback(
    (file: ActiveFile) => storeLastFile(threadId, file),
    [threadId],
  );
  const changes = useWorkspaceChanges(environmentId);
  const tabTarget = useFixedTabTarget(EDITOR_TAB_REFERENCE);
  const clearTabTarget = tabTarget?.clear;
  const quickOpenSequence =
    tabTarget?.target.kind === "quickOpen" ? tabTarget.sequence : null;
  useEffect(() => {
    if (quickOpenSequence !== null) clearTabTarget?.();
  }, [clearTabTarget, quickOpenSequence]);
  return (
    <WorkspaceEditor
      key={`${threadId}:${environmentId ?? ""}`}
      path={initialPath}
      source={source}
      docked
      onActiveFileChange={onActiveFileChange}
      environmentId={environmentId}
      changes={changes}
      quickOpenSequence={quickOpenSequence}
    />
  );
}

function WorkspaceEditor({
  path,
  source,
  Original,
  lineRange,
  docked,
  onActiveFileChange,
  environmentId,
  changes,
  quickOpenSequence,
}: {
  path: string | null;
  source: FileSource;
  Original?: ComponentType;
  lineRange?: LineRange;
  docked: boolean;
  onActiveFileChange?: (file: ActiveFile) => void;
  environmentId: string | null;
  changes: WorkspaceChanges | null;
  quickOpenSequence: number | null;
}) {
  const service = useService(MonacoEditor);
  const codeTheme = useCodeTheme();
  const codeThemeRef = useRef(codeTheme);
  codeThemeRef.current = codeTheme;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const conflictNoticeRef = useRef<HTMLDivElement | null>(null);
  const monacoRef = useRef<typeof MonacoNs | null>(null);
  const editorRef = useRef<MonacoNs.editor.IStandaloneCodeEditor | null>(null);
  const diffEditorRef = useRef<MonacoNs.editor.IStandaloneDiffEditor | null>(
    null,
  );

  const navigationRef = useRef({ path, lineRange });
  const pendingRevealRef = useRef<{
    file: ActiveFile;
    range: MonacoNs.IRange;
  } | null>(null);

  const [activeFile, setActiveFile] = useState<ActiveFile | null>(
    path === null ? null : { path, source, mode: "file" },
  );
  useEffect(
    () =>
      setActiveFile((current) =>
        current?.path === path && current.source === source
          ? current
          : path === null
            ? null
            : { path, source, mode: "file" },
      ),
    [path, source],
  );
  const baseContent = useBaseContent(
    environmentId,
    changes,
    activeFile?.mode === "diff" ? activeFile.path : null,
  );
  const diffBase =
    activeFile?.mode !== "diff"
      ? null
      : baseContent.kind === "ready"
        ? baseContent.content
        : undefined;
  const changedPaths = useMemo(
    () => new Set(changes?.files.map((file) => file.path) ?? []),
    [changes],
  );

  const [history, setHistory] = useState<{
    back: readonly HistoryEntry[];
    forward: readonly HistoryEntry[];
  }>({ back: [], forward: [] });
  const selectionRef = useRef<MonacoNs.IRange | null>(null);
  const historyMoveRef = useRef(false);
  const previousFileRef = useRef<ActiveFile | null>(activeFile);
  const pushHistory = useCallback((entry: HistoryEntry) => {
    setHistory((current) => ({
      back: [...current.back, entry].slice(-HISTORY_LIMIT),
      forward: [],
    }));
  }, []);
  useEffect(() => {
    const previous = previousFileRef.current;
    previousFileRef.current = activeFile;
    if (previous === null || activeFile === null || previous === activeFile) {
      return;
    }
    if (historyMoveRef.current) {
      historyMoveRef.current = false;
      return;
    }
    pushHistory({ file: previous, range: selectionRef.current });
  }, [activeFile, pushHistory]);
  const [isQuickOpen, setIsQuickOpen] = useState(false);
  useEffect(() => {
    if (quickOpenSequence !== null) setIsQuickOpen(true);
  }, [quickOpenSequence]);
  useEffect(() => {
    if (activeFile !== null) onActiveFileChange?.(activeFile);
  }, [activeFile, onActiveFileChange]);

  const sha256Ref = useRef<string | null>(null);
  const saveStateRef = useRef<SaveState>({ kind: "clean" });

  const [saveState, setSaveStateValue] = useState<SaveState>({ kind: "clean" });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pendingDiscard, setPendingDiscard] = useState(false);
  const [isFilesOpen, setIsFilesOpen] = useState(docked);
  const [pendingOpen, setPendingOpen] = useState<ActiveFile | null>(null);
  const [tree, setTree] = useState<{
    entries: readonly FlatEntry[];
    root: string;
    truncated: boolean;
    isLoading: boolean;
    error: string | null;
  }>({
    entries: [],
    root: "",
    truncated: false,
    isLoading: false,
    error: null,
  });
  const [status, setStatus] = useState<
    | { kind: "loading" }
    | { kind: "ready" }
    | { kind: "delegate"; reason: string }
    | { kind: "error"; message: string }
  >({ kind: "loading" });

  const setSaveState = useCallback((next: SaveState) => {
    saveStateRef.current = next;
    setSaveStateValue(next);
  }, []);

  const writeEditorContent = useCallback(
    async (expectedSha256: string | null) => {
      const editor = editorRef.current;
      if (!editor || activeFile === null) return;
      setSaveState({ kind: "saving" });
      try {
        const result = await service.write({
          path: activeFile.path,
          source: activeFile.source,
          content: editor.getValue(),
          expectedSha256,
        });
        if (result.outcome === "conflict") {
          setSaveState({
            kind: "conflict",
            currentSha256: result.currentSha256,
          });
          return;
        }
        sha256Ref.current = result.sha256;
        setSaveState({ kind: "clean" });
      } catch (error) {
        setSaveState({
          kind: "error",
          message: error instanceof Error ? error.message : "Save failed",
        });
      }
    },
    [activeFile, service, setSaveState],
  );

  const save = useCallback(async () => {
    if (saveStateRef.current.kind === "saving") return;
    if (saveStateRef.current.kind === "conflict") {
      conflictNoticeRef.current?.focus();
      return;
    }
    await writeEditorContent(sha256Ref.current);
  }, [writeEditorContent]);

  const saveRef = useRef(save);
  saveRef.current = save;

  const reloadFromDisk = useCallback(async () => {
    const editor = editorRef.current;
    if (!editor || activeFile === null) return;
    setIsRefreshing(true);
    try {
      const file = await service.read({
        path: activeFile.path,
        source: activeFile.source,
      });
      if (file.kind !== "text" || editorRef.current !== editor) return;
      const discardedContent =
        saveStateRef.current.kind === "conflict" ? editor.getValue() : null;
      const discardedSha256 = sha256Ref.current;
      sha256Ref.current = file.sha256;
      editor.setValue(file.content);
      setSaveState(
        discardedContent === null
          ? { kind: "clean" }
          : { kind: "reloaded", discardedContent, discardedSha256 },
      );
    } catch (error) {
      if (editorRef.current !== editor) return;
      setSaveState({
        kind: "error",
        message: error instanceof Error ? error.message : "Reload failed",
      });
    } finally {
      if (editorRef.current === editor) setIsRefreshing(false);
    }
  }, [activeFile, service, setSaveState]);

  const undoReload = useCallback(() => {
    const current = saveStateRef.current;
    const editor = editorRef.current;
    if (current.kind !== "reloaded" || !editor) return;
    const currentSha256 = sha256Ref.current;
    sha256Ref.current = current.discardedSha256;
    editor.setValue(current.discardedContent);
    setSaveState({ kind: "conflict", currentSha256 });
    editor.focus();
  }, [setSaveState]);

  useEffect(() => {
    if (saveState.kind === "reloaded") conflictNoticeRef.current?.focus();
  }, [saveState.kind]);

  const treeKey = source.kind === "host" ? (path ?? "") : "";
  const treeRequestedRef = useRef<string | null>(null);
  const needsTree = isFilesOpen || isQuickOpen;
  useEffect(() => {
    if (!needsTree || treeRequestedRef.current === treeKey) return;
    treeRequestedRef.current = treeKey;
    let cancelled = false;
    let settled = false;
    setTree((current) => ({ ...current, isLoading: true, error: null }));
    void service
      .tree({ path: path ?? ".", source })
      .then((result) => {
        if (cancelled) return;
        settled = true;
        setTree({
          entries: result.entries,
          root: result.root,
          truncated: result.truncated,
          isLoading: false,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        settled = true;
        treeRequestedRef.current = null;
        setTree({
          entries: [],
          root: "",
          truncated: false,
          isLoading: false,
          error:
            error instanceof Error ? error.message : "Could not list files",
        });
      });
    return () => {
      cancelled = true;
      if (!settled) treeRequestedRef.current = null;
    };
  }, [needsTree, path, service, source, treeKey]);

  const requestOpen = useCallback(
    (next: ActiveFile) => {
      if (
        activeFile !== null &&
        next.path === activeFile.path &&
        next.source.kind === activeFile.source.kind &&
        next.mode === activeFile.mode
      ) {
        const pending = pendingRevealRef.current;
        const editor = editorRef.current;
        if (pending !== null && editor !== null) {
          pendingRevealRef.current = null;
          if (historyMoveRef.current) historyMoveRef.current = false;
          else pushHistory({ file: activeFile, range: selectionRef.current });
          revealSelection(editor, pending.range);
        }
        return;
      }
      if (saveStateRef.current.kind === "dirty") {
        setPendingOpen(next);
        return;
      }
      if (pendingRevealRef.current !== null) {
        pendingRevealRef.current = { ...pendingRevealRef.current, file: next };
      }
      setActiveFile(next);
    },
    [activeFile, pushHistory],
  );

  const openFromTree = useCallback(
    (entry: string) => {
      pendingRevealRef.current = null;
      requestOpen({
        path:
          source.kind === "host" ? absoluteTreePath(tree.root, entry) : entry,
        source,
        mode: "file",
      });
    },
    [requestOpen, source, tree.root],
  );

  const openChange = useCallback(
    (next: string) => {
      pendingRevealRef.current = null;
      requestOpen({ path: next, source, mode: "diff" });
    },
    [requestOpen, source],
  );

  const moveInHistory = useCallback(
    (direction: "back" | "forward") => {
      const from = direction === "back" ? history.back : history.forward;
      const entry = from.at(-1);
      if (entry === undefined || activeFile === null) return;
      const current = { file: activeFile, range: selectionRef.current };
      setHistory((state) =>
        direction === "back"
          ? {
              back: state.back.slice(0, -1),
              forward: [...state.forward, current],
            }
          : {
              back: [...state.back, current],
              forward: state.forward.slice(0, -1),
            },
      );
      historyMoveRef.current = true;
      pendingRevealRef.current =
        entry.range === null ? null : { file: entry.file, range: entry.range };
      requestOpen(entry.file);
    },
    [activeFile, history, requestOpen],
  );
  const moveInHistoryRef = useRef(moveInHistory);
  moveInHistoryRef.current = moveInHistory;

  const openLocationRef = useRef<
    (
      absolutePath: string,
      relativePath: string | null,
      range: MonacoNs.IRange | null,
    ) => void
  >(() => {});
  openLocationRef.current = (absolutePath, relativePath, range) => {
    const workspaceSource = workspaceSourceOf(source);
    const next: ActiveFile =
      relativePath === null
        ? {
            path: absolutePath,
            source: { ...workspaceSource, kind: "host" },
            mode: "file",
          }
        : {
            path: relativePath,
            source: workspaceSource,
            mode: activeFile?.path === relativePath ? activeFile.mode : "file",
          };
    pendingRevealRef.current = range === null ? null : { file: next, range };
    requestOpen(next);
  };

  const requestRefresh = useCallback(() => {
    if (saveStateRef.current.kind === "dirty") {
      setPendingDiscard(true);
      return;
    }
    void reloadFromDisk();
  }, [reloadFromDisk]);

  const overwrite = useCallback(async () => {
    const current = saveStateRef.current;
    if (current.kind !== "conflict") return;
    await writeEditorContent(current.currentSha256);
  }, [writeEditorContent]);

  useEffect(() => {
    if (activeFile === null || diffBase === undefined) return;
    let disposed = false;
    let unbind: (() => void) | null = null;
    setStatus({ kind: "loading" });
    setIsRefreshing(false);
    if (saveStateRef.current.kind === "reloaded") {
      setSaveState({ kind: "clean" });
    }

    void (async () => {
      try {
        const [{ baseUrl }, file] = await Promise.all([
          service.assets(),
          service.read({
            path: activeFile.path,
            source: activeFile.source,
          }),
        ]);
        if (disposed) return;
        if (file.kind === "unsupported") {
          setStatus({ kind: "delegate", reason: file.reason });
          return;
        }

        const monaco = await loadMonaco(baseUrl);
        if (disposed) return;
        const container = containerRef.current;
        if (!container) return;
        monacoRef.current = monaco;

        sha256Ref.current = file.sha256;
        const applied = applyCodeTheme(monaco, codeThemeRef.current);
        setOverflowWidgetsTheme(applied.base);
        const model = createFileModel(monaco, file.absolutePath, file.content);
        const options: MonacoNs.editor.IStandaloneEditorConstructionOptions = {
          automaticLayout: true,
          lineNumbers: "on",
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fontSize: 12,
          lineHeight: 20,
          fontFamily:
            getComputedStyle(document.documentElement).getPropertyValue(
              "--font-mono",
            ) || undefined,
          fixedOverflowWidgets: true,
          overflowWidgetsDomNode: overflowWidgetsNode(),
        };
        let editor: MonacoNs.editor.IStandaloneCodeEditor;
        if (diffBase === null) {
          editor = monaco.editor.create(container, {
            ...options,
            model,
            theme: applied.name,
          });
        } else {
          const diffEditor = monaco.editor.createDiffEditor(container, {
            ...options,
            theme: applied.name,
            renderSideBySide: false,
            originalEditable: false,
          });
          diffEditor.setModel({
            original: monaco.editor.createModel(
              diffBase,
              languageForPath(file.absolutePath),
              monaco.Uri.from({
                scheme: "git-base",
                path: file.absolutePath,
                query: String(++diffBaseCounter),
              }),
            ),
            modified: model,
          });
          diffEditorRef.current = diffEditor;
          editor = diffEditor.getModifiedEditor();
        }
        editorRef.current = editor;
        editor.onDidChangeCursorSelection((event) => {
          selectionRef.current = event.selection;
        });
        const workspaceSource = workspaceSourceOf(activeFile.source);
        const relativeByAbsolute = new Map<string, string | null>();
        const position = (content: string, at: MonacoNs.IPosition) => ({
          path: activeFile.path,
          source: activeFile.source,
          content,
          line: at.lineNumber,
          column: at.column,
        });
        unbind = bindEditor(editor, model, {
          async definitions(content, at) {
            const result = await service.definition(position(content, at));
            for (const target of result.definitions) {
              relativeByAbsolute.set(target.absolutePath, target.relativePath);
            }
            return result.definitions;
          },
          async hover(content, at) {
            return (await service.hover(position(content, at))).contents;
          },
          async readFile(absolutePath) {
            const relativePath = relativeByAbsolute.get(absolutePath) ?? null;
            const result = await service.read(
              relativePath === null
                ? {
                    path: absolutePath,
                    source: { ...workspaceSource, kind: "host" },
                  }
                : { path: relativePath, source: workspaceSource },
            );
            return result.kind === "text" ? result.content : null;
          },
          open(absolutePath, range) {
            openLocationRef.current(
              absolutePath,
              relativeByAbsolute.get(absolutePath) ?? null,
              range,
            );
          },
        });
        const pending = pendingRevealRef.current;
        if (pending !== null && pending.file === activeFile) {
          pendingRevealRef.current = null;
          revealSelection(editor, pending.range);
        } else if (activeFile.path === navigationRef.current.path) {
          revealLineRange(editor, navigationRef.current.lineRange);
        }
        const active = {
          editor,
          absolutePath: file.absolutePath,
          relativePath: file.relativePath,
        };
        markEditorActive(active);
        editor.onDidFocusEditorWidget(() => markEditorActive(active));
        setStatus({ kind: "ready" });

        editor.onDidChangeModelContent(() => {
          if (
            saveStateRef.current.kind === "clean" ||
            saveStateRef.current.kind === "reloaded"
          ) {
            setSaveState({ kind: "dirty" });
          }
        });
        editor.addCommand(
          monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
          () => void saveRef.current(),
        );
        editor.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.Minus, () =>
          moveInHistoryRef.current("back"),
        );
        editor.addCommand(
          monaco.KeyMod.WinCtrl | monaco.KeyMod.Shift | monaco.KeyCode.Minus,
          () => moveInHistoryRef.current("forward"),
        );
        if (docked) {
          editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () =>
            setIsQuickOpen(true),
          );
        }
      } catch (error) {
        if (disposed) return;
        setStatus({
          kind: "error",
          message:
            error instanceof Error ? error.message : "Could not open this file",
        });
      }
    })();

    return () => {
      disposed = true;
      unbind?.();
      if (editorRef.current) forgetEditor(editorRef.current);
      const diffEditor = diffEditorRef.current;
      if (diffEditor !== null) {
        const models = diffEditor.getModel();
        diffEditor.dispose();
        models?.original.dispose();
        models?.modified.dispose();
        diffEditorRef.current = null;
      } else {
        editorRef.current?.getModel()?.dispose();
        editorRef.current?.dispose();
      }
      editorRef.current = null;
    };
  }, [activeFile, diffBase, docked, service, setSaveState]);

  useEffect(() => {
    navigationRef.current = { path, lineRange };
    const editor = editorRef.current;
    if (editor !== null && activeFile?.path === path) {
      revealLineRange(editor, lineRange);
    }
  }, [activeFile, path, lineRange]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (monaco === null) return;
    const applied = applyCodeTheme(monaco, codeTheme);
    editorRef.current?.updateOptions({ theme: applied.name });
    setOverflowWidgetsTheme(applied.base);
  }, [codeTheme, status]);

  if (status.kind === "delegate" && Original !== undefined) return <Original />;

  const treeActivePath =
    activeFile === null || activeFile.source.kind !== source.kind
      ? ""
      : source.kind === "host"
        ? (treeRelativePath(tree.root, activeFile.path) ?? "")
        : activeFile.path;
  const fileTree = isFilesOpen ? (
    <FileTreePanel
      activePath={treeActivePath}
      background={editorBackground(codeTheme.theme)}
      docked={docked}
      entries={tree.entries}
      error={tree.error}
      isLoading={tree.isLoading}
      root={tree.root}
      onClose={() => setIsFilesOpen(false)}
      onOpenFile={openFromTree}
      truncated={tree.truncated}
      changes={changes?.files ?? []}
      activeChangePath={activeFile?.mode === "diff" ? activeFile.path : null}
      onOpenChange={openChange}
    />
  ) : null;
  const quickOpenPaths = isQuickOpen
    ? tree.entries
        .filter((entry) => entry.kind === "file")
        .map((entry) => entry.path)
    : [];

  const editorColumn = (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {isQuickOpen ? (
        <QuickOpen
          paths={quickOpenPaths}
          isLoading={tree.isLoading}
          onOpen={openFromTree}
          onClose={() => {
            setIsQuickOpen(false);
            editorRef.current?.focus();
          }}
        />
      ) : null}
      {activeFile === null ? (
        <>
          {isFilesOpen ? null : (
            <EmptyToolbar onShowFiles={() => setIsFilesOpen(true)} />
          )}
          <p className="px-4 py-3 text-sm text-muted-foreground">
            Pick a file from the tree to open it.
          </p>
        </>
      ) : (
        <>
          <FileToolbar
            path={activeFile.path}
            indicator={indicatorFor(saveState, status)}
            saveConflict={saveState.kind === "conflict"}
            saveDisabled={
              status.kind !== "ready" ||
              isRefreshing ||
              saveState.kind === "saving"
            }
            onSave={() => void save()}
            isRefreshing={isRefreshing}
            onRefresh={requestRefresh}
            isFilesOpen={isFilesOpen}
            onToggleFiles={() => setIsFilesOpen((open) => !open)}
            history={
              docked
                ? {
                    canGoBack: history.back.length > 0,
                    canGoForward: history.forward.length > 0,
                    onBack: () => moveInHistory("back"),
                    onForward: () => moveInHistory("forward"),
                  }
                : null
            }
            diffToggle={
              activeFile.source.kind === "workspace" &&
              changedPaths.has(activeFile.path)
                ? {
                    isDiff: activeFile.mode === "diff",
                    onToggle: () =>
                      requestOpen({
                        ...activeFile,
                        mode: activeFile.mode === "diff" ? "file" : "diff",
                      }),
                  }
                : null
            }
          />
          <Notice
            conflictNoticeRef={conflictNoticeRef}
            isRefreshing={isRefreshing}
            onDiscardCancel={() => setPendingDiscard(false)}
            onDiscardConfirm={() => {
              setPendingDiscard(false);
              void reloadFromDisk();
            }}
            onOpenCancel={() => {
              pendingRevealRef.current = null;
              historyMoveRef.current = false;
              setPendingOpen(null);
            }}
            onOpenConfirm={() => {
              const next = pendingOpen;
              setPendingOpen(null);
              if (next === null) return;
              if (pendingRevealRef.current !== null) {
                pendingRevealRef.current = {
                  ...pendingRevealRef.current,
                  file: next,
                };
              }
              setActiveFile(next);
            }}
            onOverwrite={() => void overwrite()}
            onReload={() => void reloadFromDisk()}
            onUndoReload={undoReload}
            pendingDiscard={pendingDiscard}
            pendingOpen={pendingOpen?.path ?? null}
            saveState={saveState}
            status={
              status.kind === "delegate"
                ? { kind: "error", message: status.reason }
                : status
            }
          />
        </>
      )}
      <div
        ref={containerRef}
        className={cn(
          "monaco-component min-h-0 flex-1",
          (activeFile === null || status.kind === "delegate") && "hidden",
        )}
      />
    </div>
  );

  if (docked) {
    return (
      <div
        className="flex min-h-0 flex-1 flex-row"
        onMouseUp={(event) => {
          if (event.button === 3) moveInHistory("back");
          else if (event.button === 4) moveInHistory("forward");
        }}
      >
        {fileTree}
        {editorColumn}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {fileTree}
      {editorColumn}
    </div>
  );
}

function EmptyToolbar({ onShowFiles }: { onShowFiles: () => void }) {
  return (
    <div className="flex h-9 shrink-0 items-center bg-surface-raised px-4">
      <button
        type="button"
        onClick={onShowFiles}
        className="cursor-pointer text-sm text-muted-foreground hover:text-foreground"
      >
        Show files
      </button>
    </div>
  );
}

function indicatorFor(
  saveState: SaveState,
  status: { kind: string },
): SaveIndicator {
  if (status.kind === "error") return "error";
  switch (saveState.kind) {
    case "saving":
      return "saving";
    case "dirty":
      return "dirty";
    case "error":
    case "conflict":
      return "error";
    default:
      return "clean";
  }
}

function Notice({
  conflictNoticeRef,
  isRefreshing,
  onDiscardCancel,
  onDiscardConfirm,
  onOpenCancel,
  onOpenConfirm,
  onOverwrite,
  onReload,
  onUndoReload,
  pendingDiscard,
  pendingOpen,
  saveState,
  status,
}: {
  conflictNoticeRef: React.RefObject<HTMLDivElement | null>;
  isRefreshing: boolean;
  onDiscardCancel: () => void;
  onDiscardConfirm: () => void;
  onOpenCancel: () => void;
  onOpenConfirm: () => void;
  onOverwrite: () => void;
  onReload: () => void;
  onUndoReload: () => void;
  pendingDiscard: boolean;
  pendingOpen: string | null;
  saveState: SaveState;
  status: { kind: string; message?: string };
}) {
  if (status.kind === "error") {
    return <NoticeRow tone="error">{status.message}</NoticeRow>;
  }
  if (saveState.kind === "conflict") {
    return (
      <NoticeRow
        tone="warning"
        compact
        focusRef={conflictNoticeRef}
        label="File changed on disk, edits not saved."
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2">
          <div className="flex min-w-0 max-w-full items-start gap-2">
            <Icon
              name="AlertTriangle"
              className="mt-1 size-4 shrink-0 text-warning-text"
              aria-hidden
            />
            <span className="min-w-0 text-left leading-6">
              File changed on disk, edits not saved.
            </span>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-6">
            <NoticeAction
              disabled={isRefreshing}
              onClick={onReload}
              title="Discard your edits and load the latest saved file"
            >
              Keep disk version
            </NoticeAction>
            <NoticeAction
              disabled={isRefreshing}
              onClick={onOverwrite}
              title="Replace the saved file with your edits"
            >
              Save my edits
            </NoticeAction>
          </div>
        </div>
      </NoticeRow>
    );
  }
  if (pendingOpen !== null) {
    return (
      <NoticeRow tone="neutral">
        Open {pendingOpen.split("/").at(-1)} and discard your unsaved changes?
        <NoticeAction onClick={onOpenConfirm}>Discard and open</NoticeAction>
        <NoticeAction onClick={onOpenCancel}>Cancel</NoticeAction>
      </NoticeRow>
    );
  }
  if (pendingDiscard) {
    return (
      <NoticeRow tone="neutral">
        Reload from disk and discard your unsaved changes?
        <NoticeAction onClick={onDiscardConfirm}>Discard</NoticeAction>
        <NoticeAction onClick={onDiscardCancel}>Cancel</NoticeAction>
      </NoticeRow>
    );
  }
  if (saveState.kind === "error") {
    return <NoticeRow tone="error">{saveState.message}</NoticeRow>;
  }
  if (saveState.kind === "reloaded") {
    return (
      <NoticeRow
        tone="neutral"
        compact
        focusRef={conflictNoticeRef}
        label="Disk version loaded."
      >
        <div className="flex min-w-0 flex-1 items-center justify-between gap-6 @min-[32rem]/file-conflict:justify-start">
          <span>Disk version loaded.</span>
          <NoticeAction disabled={isRefreshing} onClick={onUndoReload}>
            Undo
          </NoticeAction>
        </div>
      </NoticeRow>
    );
  }
  return null;
}

function NoticeRow({
  children,
  tone,
  compact = false,
  focusRef,
  label,
}: {
  children: React.ReactNode;
  tone: "error" | "warning" | "neutral";
  compact?: boolean;
  focusRef?: React.Ref<HTMLDivElement>;
  label?: string;
}) {
  return (
    <div
      ref={focusRef}
      role="status"
      aria-label={label}
      tabIndex={focusRef ? 0 : undefined}
      className={cn(
        "flex shrink-0 items-center gap-2 px-4 text-xs",
        compact
          ? "@container/file-conflict py-0.5 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none [&_button]:min-h-6 [&_button]:shrink-0 [&_button]:whitespace-nowrap"
          : "py-1.5",
        tone === "error"
          ? "bg-destructive/10 text-destructive"
          : tone === "warning"
            ? "bg-warning/10 text-foreground"
            : "bg-surface-recessed text-foreground",
      )}
    >
      {children}
    </div>
  );
}

function NoticeAction({
  children,
  disabled,
  onClick,
  title,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      className="cursor-pointer rounded-sm font-medium underline underline-offset-2 hover:opacity-80 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export default definePlugin({
  inject: [MonacoEditor, Shell],
  apply(ctx) {
    ctx.shell.fileOpener.add({
      id: "monaco",
      title: "File Editor",
      extensions: CLAIMED_EXTENSIONS,
      filenames: CLAIMED_FILENAMES,
      component: MonacoFileOpener,
    });

    ctx.shell.tab.add({
      ...EDITOR_TAB_REFERENCE,
      title: "Code",
      icon: "Code",
      layout: "flush",
      component: EditorTab,
      useVisible: ({ environment }: ThreadTabProps) => environment !== null,
    });

    ctx.shell.command.add({
      id: "go-to-file",
      title: "Go to file",
      defaultShortcut: { key: "p", mod: true },
      isAvailable: (context) => context.threadId !== null,
      run(context) {
        context.panel.openTab({
          tab: EDITOR_TAB_REFERENCE,
          target: { kind: "quickOpen" },
        });
      },
    });

    for (const command of EDITOR_COMMANDS) {
      ctx.shell.command.add({
        id: command.id,
        title: command.title,
        isAvailable: () => isCommandAvailable(command),
        run: () => runEditorCommand(command),
      });
    }
  },
});
