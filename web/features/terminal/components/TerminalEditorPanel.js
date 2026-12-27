"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { startWidthDrag } from "@/shared/utils/dragResize";
import { Save, X, ExternalLink, Eye, FileCode, Globe } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { PANEL_HEADER_HEIGHT } from "@/shared/constants/layout";
import { EDITOR_PANEL_WIDTH } from "../constants/terminalConfig";
import { resolveFileIcon } from "@/features/fileExplorer/constants/fileIcons";
import { isDiffPath, parseRepoDiffPath, makeDiffPath, resolveDiffFilePath, GIT_STATUS_COLORS, GIT_REFRESH_EVENT, getTextPreviewKind, FILE_WATCH, STORAGE_KEYS, EDITOR_FONT_DEFAULT, EDITOR_FONT_MIN, EDITOR_FONT_MAX } from "@/features/fileExplorer/constants/fileExplorer";
import { usePersistedState } from "@/shared/hooks/usePersistedState";
import { isPreviewable } from "@/features/fileExplorer/components/FilePreview";
import { useFileDocument } from "@/features/fileExplorer/hooks/useFileDocument";
import { useUnsavedGuard } from "@/features/fileExplorer/hooks/useUnsavedGuard";
import { useDirWatch, usePageVisible } from "@/features/fileExplorer/hooks/useDirWatch";
import UnsavedDialog from "@/features/fileExplorer/components/UnsavedDialog";
import CodeEditor from "@/features/fileExplorer/components/CodeEditor";
import FilePreview from "@/features/fileExplorer/components/FilePreview";
import TextPreview from "@/features/fileExplorer/components/TextPreview";
import DiffView from "@/features/fileExplorer/components/DiffView";
import { openHtmlPreviewInBrowser } from "@/features/fileExplorer/lib/previewInBrowser";

// A file opened from the tree, edited without leaving the terminal. Narrow on purpose —
// this is for a quick read or fix, not a replacement for the full editor view.
export default function TerminalEditorPanel({
  filePath, workspace, fileBus, width, onResize, onClose, onOpenFull, onOpenFile, isDesktop = true,
  previewSeq = 0, artifactTitle = null, jump = null
}) {
  const { t } = useI18n();

  // The Git tab opens a "git-diff:…" tab id, not a path on disk — reading it as one is
  // what produced "file not found". It carries the repo the path belongs to, since the
  // panel lists nested repos and worktrees alongside the workspace root.
  const isDiff = isDiffPath(filePath);
  const diff = isDiff ? parseRepoDiffPath(filePath) : null;
  const diffRepo = diff?.repoPath || workspace;
  const displayPath = isDiff ? diff.filePath : filePath;
  // What the editor or preview would open for this diff.
  const diffAbsPath = diff ? resolveDiffFilePath(filePath, workspace) : "";
  const editable = !!filePath && !isDiff && !isPreviewable(filePath);


  // The docked panel steps down from the shared editor font (CodeEditor compact), so
  // the +/- bar adjusts the same persisted size the full editor and settings use.
  const [fontSize, setFontSize] = usePersistedState(STORAGE_KEYS.editorFontSize, EDITOR_FONT_DEFAULT);
  const bumpFont = (delta) => setFontSize((v) =>
    Math.max(EDITOR_FONT_MIN, Math.min(EDITOR_FONT_MAX, (v || EDITOR_FONT_DEFAULT) + delta)));
  // Text files with rendered forms (html, markdown, mermaid) can flip between source and preview.
  const previewKind = !editable ? null : getTextPreviewKind(filePath);
  // HTML renders in the remote browser pane, not in-place: its "preview" hands a
  // loopback preview URL to the browser view instead of swapping this panel.
  const isHtmlPreview = previewKind === "html";
  // A diff over an html file can still be previewed — on its resolved disk path,
  // not the diff tab id. Deleted files have nothing on disk to serve.
  const diffHtmlPreview = isDiff && diff.status !== "D" && getTextPreviewKind(diff.filePath) === "html";
  // A non-zero previewSeq is the opener saying "show this rendered" — the tree's Preview
  // action, and every artifact the AI opens. Read at mount too, not only on a later
  // change: the panel is mounted BY that first open, so a seq compared against its own
  // initial value never fires and the first artifact would land on its source.
  const wantsRendered = previewSeq > 0;
  const [showRendered, setShowRendered] = useState(wantsRendered);
  const [previewError, setPreviewError] = useState("");
  const [saveSeq, setSaveSeq] = useState(0);
  const [lastPath, setLastPath] = useState(filePath);
  const [prevSaved, setPrevSaved] = useState(false);
  const [lastPreviewSeq, setLastPreviewSeq] = useState(previewSeq);
  const doc = useFileDocument({ filePath: editable ? filePath : "", fileBus, preview: showRendered && !isHtmlPreview });
  // The watch callback must not be rebuilt on every keystroke — doc is a new object each
  // render, so it is read through a ref instead of captured. Synced in an effect, the
  // same shape useDirWatch uses for its own callback ref.
  const docRef = useRef(doc);
  useEffect(() => { docRef.current = doc; }, [doc]);
  const guard = useUnsavedGuard({ dirty: editable && doc.dirty, onSave: doc.save });

  // Adjust during render (not in an effect) — the sanctioned reset-on-prop pattern.
  // Either a new file or a fresh request re-reads the opener's intent, so manually
  // flipping to the source lasts until the next open rather than forever.
  if (lastPath !== filePath || lastPreviewSeq !== previewSeq) {
    setLastPath(filePath);
    setLastPreviewSeq(previewSeq);
    setShowRendered(wantsRendered);
    setPreviewError("");
  }
  // Edge-trigger justSaved into a counter the preview can reload on.
  if (doc.justSaved !== prevSaved) {
    setPrevSaved(doc.justSaved);
    if (doc.justSaved) setSaveSeq((s) => s + 1);
  }

  // Escape closes, but goes through the guard so it cannot throw away unsaved edits.
  // Only keydowns born inside the panel: an Esc typed into a terminal (vim) or
  // another tab belongs to that surface, not to this file.
  const rootRef = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (!rootRef.current?.contains(e.target)) return;
      guard.guard(onClose);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [guard, onClose]);

  // Follow the file on disk. An artifact is usually a file the AI is still working on,
  // and a panel showing yesterday's render while the terminal reports a rewrite is worse
  // than no panel at all. The watcher reports the whole directory, so the file is picked
  // out here; a rendered preview reloads outright, while the code view defers to
  // useFileDocument, which protects unsaved edits.
  const fileDir = filePath && !isDiff ? filePath.slice(0, filePath.lastIndexOf("/")) : "";
  const watchDirs = useMemo(() => (fileDir ? [fileDir] : []), [fileDir]);
  const pageVisible = usePageVisible();
  const onDiskChanged = useCallback(() => {
    setSaveSeq((seq) => seq + 1);
    docRef.current?.onChangedOnDisk();
    // An AI rewrite on disk moved git state too — broadcast so the badges/SCM refresh.
    window.dispatchEvent(new Event(GIT_REFRESH_EVENT));
  }, []);
  useDirWatch({
    dirs: watchDirs,
    fileBus,
    enabled: !!fileDir && pageVisible,
    debounceMs: FILE_WATCH.PREVIEW_DEBOUNCE_MS,
    onDirsChanged: onDiskChanged
  });

  // HTML preview opens in the remote browser pane; this panel stays on source.
  const openBrowserPreview = useCallback((path) => {
    openHtmlPreviewInBrowser(fileBus, path).then((r) => {
      if (!r.ok) setPreviewError(r.error || t("editor.previewFailed"));
    });
  }, [fileBus, t]);
  // An artifact or Preview open takes HTML straight to the browser pane.
  useEffect(() => {
    if (!isHtmlPreview || previewSeq <= 0) return;
    let cancelled = false;
    openHtmlPreviewInBrowser(fileBus, filePath).then((r) => {
      if (!cancelled && !r.ok) setPreviewError(r.error || t("editor.previewFailed"));
    });
    return () => { cancelled = true; };
  // t is stable enough for an error string: a locale dict landing late must not
  // re-run the open (it would spawn a duplicate tab).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHtmlPreview, previewSeq, fileBus, filePath]);

  if (!filePath) return null;

  const name = displayPath.split("/").pop();
  // Path relative to its own repo reads better than the absolute one in a tooltip.
  const relPath = workspace && displayPath.startsWith(workspace)
    ? displayPath.slice(workspace.length).replace(/^\//, "")
    : displayPath;

  const startResize = (e) =>
    startWidthDrag(e, { startWidth: width, axis: -1, onWidth: (w) => onResize?.(w) });

  return (
    <div
      ref={rootRef}
      className="h-full flex flex-col bg-bg border-l border-border-subtle relative shrink min-w-0"
      style={isDesktop ? { width, flexBasis: width, minWidth: EDITOR_PANEL_WIDTH.min } : undefined}
    >
      <div style={{ height: PANEL_HEADER_HEIGHT }}
        className="px-2 flex items-center gap-1.5 border-b border-border-subtle flex-shrink-0">
        <span className="flex-shrink-0">{resolveFileIcon({ name, type: "file" }, 14)}</span>
        <span className="flex-1 min-w-0 truncate text-[12px] text-text" title={relPath}>{name}</span>

        {/* The AI opened this one — say so, otherwise a panel appearing on its own reads as a glitch */}
        {artifactTitle && (
          <span className="flex-shrink-0 px-1.5 py-px rounded-[3px] text-[9px] font-medium uppercase tracking-wide bg-brand-500/15 text-brand-500">
            {t("editor.artifact")}
          </span>
        )}

        {isDiff && (
          <span className={`text-[10px] font-bold flex-shrink-0 ${GIT_STATUS_COLORS[diff.status] || "text-text-muted"}`}>
            {diff.status}
          </span>
        )}

        {diffHtmlPreview && (
          <button
            onClick={() => { vibrate(); openBrowserPreview(diffAbsPath); }}
            title={t("editor.previewInBrowser")}
            className="p-1 text-text-muted hover:text-text rounded-[3px] hover:bg-surface-2 transition-colors"
          >
            <Globe size={13} />
          </button>
        )}

        {previewKind && (
          isHtmlPreview ? (
            <button
              onClick={() => { vibrate(); openBrowserPreview(filePath); }}
              title={t("editor.previewInBrowser")}
              className="p-1 text-text-muted hover:text-text rounded-[3px] hover:bg-surface-2 transition-colors"
            >
              <Globe size={13} />
            </button>
          ) : (
            <button
              onClick={() => { vibrate(); setShowRendered((v) => !v); }}
              title={showRendered ? t("editor.editCode") : t("editor.preview")}
              className="p-1 text-text-muted hover:text-text rounded-[3px] hover:bg-surface-2 transition-colors"
            >
              {showRendered ? <FileCode size={13} /> : <Eye size={13} />}
            </button>
          )
        )}

        {editable && (
          <button
            onClick={() => { vibrate(); doc.save(); }}
            disabled={!doc.dirty || doc.saving}
            title={t("editor.save")}
            className={`p-1 rounded-[3px] transition-colors disabled:opacity-30 ${
              doc.dirty ? "text-brand-500 hover:bg-surface-2" : "text-text-muted"
            }`}
          >
            <Save size={13} />
          </button>
        )}

        {/* A diff is a tab id, not a path — it opens here as the file itself, not in the
            full editor, so reading the change and fixing it stay in one place. */}
        {(isDiff ? !!onOpenFile : (onOpenFull && isDesktop)) && (
          <button
            onClick={() => {
              vibrate();
              if (isDiff) onOpenFile(diffAbsPath);
              else guard.guard(() => onOpenFull(filePath));
            }}
            title={isDiff ? t("git.openFile") : t("editor.openFull")}
            className="p-1 text-text-muted hover:text-text rounded-[3px] hover:bg-surface-2 transition-colors"
          >
            {isDiff ? <FileCode size={13} /> : <ExternalLink size={13} />}
          </button>
        )}

        <button
          onClick={() => { vibrate(); guard.guard(onClose); }}
          className="p-1 text-text-muted hover:text-text rounded-[3px] hover:bg-surface-2 transition-colors"
        >
          <X size={13} />
        </button>
      </div>

      {doc.error && editable && (
        <div className="px-3 py-1.5 text-[11px] text-red-500 bg-red-500/10 border-b border-border-subtle break-words">
          {doc.error}
        </div>
      )}
      {previewError && (
        <div className="px-3 py-1.5 text-[11px] text-red-500 bg-red-500/10 border-b border-border-subtle break-words">
          {previewError}
        </div>
      )}

      {/* Something else rewrote the file while edits were in progress. The choice is the
          user's: taking the new text automatically would throw their work away. */}
      {doc.staleOnDisk && (
        <div className="px-3 py-1.5 flex items-center gap-2 text-[11px] text-amber-500 bg-amber-500/10 border-b border-border-subtle">
          <span className="flex-1 min-w-0 truncate">{t("editor.changedOnDisk")}</span>
          <button
            onClick={() => { vibrate(); doc.reload(); }}
            className="shrink-0 px-1.5 py-0.5 rounded-[3px] hover:bg-amber-500/20 font-medium transition-colors"
          >
            {t("editor.reloadFromDisk")}
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-hidden">
        {isDiff ? (
          <DiffView diffPath={makeDiffPath(diff.status, diff.filePath)} workspace={diffRepo} fileBus={fileBus} compact />
        ) : isPreviewable(filePath) ? (
          <FilePreview filePath={filePath} fileBus={fileBus} />
        ) : doc.loading ? (
          <div className="h-full flex items-center justify-center text-text-muted text-xs">{t("common.loading")}</div>
        ) : showRendered && previewKind && !isHtmlPreview ? (
          <TextPreview anchor={jump?.anchor} previewSeq={previewSeq} kind={previewKind} filePath={filePath} workspace={workspace} onOpenFile={(path, opts) => guard.guard(() => onOpenFile(path, opts))} content={doc.content} onContentChange={doc.saving ? undefined : doc.updatePreview} reloadKey={saveSeq} />
        ) : (
          <CodeEditor
            filePath={filePath}
            content={doc.content}
            onTextChanged={doc.onTextChanged}
            onSave={doc.save}
            line={jump?.line}
            column={jump?.column}
            compact
          />
        )}
      </div>

      {/* Font size bar — only on the source view, where the compact editor renders. */}
      {editable && (!showRendered || isHtmlPreview) && (
        <div className="h-7 px-1.5 flex items-center justify-end gap-0.5 border-t border-border-subtle flex-shrink-0">
          <button
            onClick={() => { vibrate(); bumpFont(-1); }}
            className="w-6 h-6 flex items-center justify-center text-[14px] leading-none text-text-muted hover:text-text rounded-[3px] hover:bg-surface-2 transition-colors"
          >
            −
          </button>
          <span className="min-w-[26px] text-center text-[10px] tabular-nums text-text-subtle" title={t("fileExplorer.fontSize")}>
            {fontSize}
          </span>
          <button
            onClick={() => { vibrate(); bumpFont(1); }}
            className="w-6 h-6 flex items-center justify-center text-[14px] leading-none text-text-muted hover:text-text rounded-[3px] hover:bg-surface-2 transition-colors"
          >
            +
          </button>
        </div>
      )}

      <UnsavedDialog
        isOpen={guard.asking}
        fileName={name}
        onSave={guard.saveThenLeave}
        onDiscard={guard.discardAndLeave}
        onCancel={guard.cancel}
      />

      {isDesktop && (
        <div
          onPointerDown={startResize}
          className="absolute top-0 left-0 bottom-0 w-1 cursor-col-resize hover:bg-brand-500/40 transition-colors z-20"
        />
      )}
    </div>
  );
}
