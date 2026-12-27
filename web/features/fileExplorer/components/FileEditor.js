"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, Copy, GitBranch, Loader2, Save, X, Eye, FileCode, Globe } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import CodeEditor from "./CodeEditor.js";
import DiffBody from "./DiffBody.js";
import FilePreview, { isPreviewable } from "./FilePreview.js";
import ImageDiffView from "./ImageDiffView.js";
import TextPreview from "./TextPreview.js";
import UnsavedDialog from "./UnsavedDialog.js";
import { getTextPreviewKind, isImageFile } from "../constants/fileExplorer.js";
import { openHtmlPreviewInBrowser } from "../lib/previewInBrowser.js";
import { useFileDocument } from "../hooks/useFileDocument.js";
import { useUnsavedGuard } from "../hooks/useUnsavedGuard.js";
import EditorKeyBar from "./EditorKeyBar.js";

// Mobile full-screen editor. The editing itself is CodeEditor + useFileDocument, the same
// pair the desktop tabs and the terminal panel use; what is special here is the chrome —
// a key bar, because a phone keyboard has no Esc, Tab or arrows.
export default function FileEditor({ filePath, fileBus, onBack, onOpenFile, line, column, workspace, diffStatus, preview = false, anchor }) {
  const { t } = useI18n();
  const previewOnly = isPreviewable(filePath);
  // Opened from a git entry — this overlay exists to show the diff, not the file.
  const diffOnly = !!diffStatus;
  const fileName = filePath.split("/").pop();


  const viewRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [gitStatus, setGitStatus] = useState(null);
  const [diff, setDiff] = useState(null);   // null = hidden
  const [diffLoading, setDiffLoading] = useState(false);

  // Text files with rendered forms (html, markdown, mermaid) can flip between source and preview.
  const previewKind = !diffOnly && !previewOnly ? getTextPreviewKind(filePath) : null;
  // HTML renders in the remote browser pane, not in-place: its "preview" hands a
  // loopback preview URL to the browser view instead of swapping this editor.
  const isHtmlPreview = previewKind === "html";
  // Opened by a Preview click, this starts rendered; every other open starts as source.
  const [showRendered, setShowRendered] = useState(preview && !!previewKind);
  const [previewError, setPreviewError] = useState("");
  const [saveSeq, setSaveSeq] = useState(0);
  const [lastPath, setLastPath] = useState(filePath);
  const [prevSaved, setPrevSaved] = useState(false);
  const doc = useFileDocument({ filePath: !diffOnly && !previewOnly ? filePath : "", fileBus, preview: showRendered && !isHtmlPreview });
  const guard = useUnsavedGuard({ dirty: !diffOnly && !previewOnly && doc.dirty, onSave: doc.save });

  // Adjust during render (not in an effect) — the sanctioned reset-on-prop pattern.
  if (lastPath !== filePath) {
    setLastPath(filePath);
    setShowRendered(preview && !!previewKind);
    setPreviewError("");
  }
  // Edge-trigger justSaved into a counter the preview can reload on.
  if (doc.justSaved !== prevSaved) {
    setPrevSaved(doc.justSaved);
    if (doc.justSaved) setSaveSeq((s) => s + 1);
  }

  // HTML preview opens in the remote browser pane; this editor stays on source.
  const openBrowserPreview = useCallback(() => {
    openHtmlPreviewInBrowser(fileBus, filePath).then((r) => {
      if (!r.ok) setPreviewError(r.error || t("editor.previewFailed"));
    });
  }, [fileBus, filePath, t]);
  // A Preview open takes HTML straight to the browser pane.
  useEffect(() => {
    if (!isHtmlPreview || !preview) return;
    let cancelled = false;
    openHtmlPreviewInBrowser(fileBus, filePath).then((r) => {
      if (!cancelled && !r.ok) setPreviewError(r.error || t("editor.previewFailed"));
    });
    return () => { cancelled = true; };
  // t is stable enough for an error string: a locale dict landing late must not
  // re-run the open (it would spawn a duplicate tab).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHtmlPreview, preview, fileBus, filePath]);

  const registerView = useCallback((readText, view) => { viewRef.current = view; }, []);

  useEffect(() => {
    if (diffOnly || !workspace || !filePath) return;
    let cancelled = false;
    fileBus.gitFileStatus(workspace, filePath).then((r) => {
      if (cancelled) return;
      setGitStatus(r?.success && r.status ? r : null);
    });
    return () => { cancelled = true; };
  }, [filePath, workspace, fileBus]);

  const showDiff = async () => {
    if (!gitStatus || !workspace) return;
    if (isImageFile(filePath)) {
      setDiff("image");
      return;
    }
    setDiffLoading(true);
    const r = await fileBus.gitDiff(workspace, gitStatus.file, gitStatus.status);
    setDiffLoading(false);
    if (r?.success) setDiff(r.diff || "");
  };

  // Opened from a git entry with its status known — show the diff overlay straight away
  // instead of waiting for the GitBranch tap. X reveals the editor underneath.
  useEffect(() => {
    if (!diffStatus || !workspace || !filePath) return;
    let cancelled = false;
    // Deferred a tick so the loading flag is not set synchronously inside the effect.
    const id = setTimeout(async () => {
      if (isImageFile(filePath)) {
        setDiff("image");
        return;
      }
      setDiffLoading(true);
      const r = await fileBus.gitDiff(workspace, filePath, diffStatus);
      if (cancelled) return;
      setDiffLoading(false);
      if (r?.success) setDiff(r.diff || "");
    }, 0);
    return () => { cancelled = true; clearTimeout(id); };
  }, [diffStatus, workspace, filePath, fileBus]);

  const copyContent = async () => {
    const text = viewRef.current?.state.doc.toString();
    if (text == null) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  return (
    <div className="h-full bg-bg flex flex-col">
      <div className="bg-surface px-4 py-3 flex items-center gap-2 flex-shrink-0">
        <button
          onClick={() => { vibrate(); guard.guard(onBack); }}
          className="p-2 bg-surface-2 hover:bg-surface-3 text-text rounded-brand transition-all duration-150 ease-out active:scale-[0.96]"
        >
          <ChevronLeft size={20} />
        </button>

        <div className="flex-1 flex items-center gap-2 min-w-0">
          <span className="text-text font-medium truncate">{fileName}</span>
          {doc.dirty && (
            <span className="w-2 h-2 bg-yellow-400 rounded-full flex-shrink-0" title={t("editor.unsaved")} />
          )}
          {doc.justSaved && <span className="text-green-400 text-xs flex-shrink-0">{t("editor.saved")}</span>}
          {copied && <span className="text-green-400 text-xs flex-shrink-0">{t("editor.copied", { defaultValue: "Copied" })}</span>}
        </div>

        {gitStatus && (
          <button
            onClick={() => { vibrate(); showDiff(); }}
            disabled={diffLoading}
            className="p-2 bg-surface-2 hover:bg-surface-3 text-orange-400 rounded-brand transition-all duration-150 ease-out active:scale-[0.96]"
            title={t("editor.gitDiff")}
          >
            {diffLoading ? <Loader2 className="animate-spin" size={16} /> : <GitBranch size={16} />}
          </button>
        )}

        {previewKind && (
          isHtmlPreview ? (
            <button
              onClick={() => { vibrate(); openBrowserPreview(); }}
              title={t("editor.previewInBrowser")}
              className="p-2 bg-surface-2 hover:bg-surface-3 text-text rounded-brand transition-all duration-150 ease-out active:scale-[0.96]"
            >
              <Globe size={16} />
            </button>
          ) : (
            <button
              onClick={() => { vibrate(); setShowRendered((v) => !v); }}
              title={showRendered ? t("editor.editCode") : t("editor.preview")}
              className="p-2 bg-surface-2 hover:bg-surface-3 text-text rounded-brand transition-all duration-150 ease-out active:scale-[0.96]"
            >
              {showRendered ? <FileCode size={16} /> : <Eye size={16} />}
            </button>
          )
        )}

        {!previewOnly && !diffOnly && (
          <button
            onClick={() => { vibrate(); copyContent(); }}
            className="p-2 bg-surface-2 hover:bg-surface-3 text-text rounded-brand transition-all duration-150 ease-out active:scale-[0.96]"
            title={t("editor.copy", { defaultValue: "Copy" })}
          >
            <Copy size={16} />
          </button>
        )}

        {!previewOnly && !diffOnly && (
          <button
            onClick={() => { vibrate(); doc.save(); }}
            disabled={!doc.dirty || doc.saving}
            className={`px-3 py-2 rounded-brand transition-all duration-150 ease-out flex items-center gap-1 ${
              doc.dirty && !doc.saving
                ? "bg-brand-500 hover:bg-brand-600 text-white shadow-sm active:scale-[0.97]"
                : "bg-surface-2 text-text-muted cursor-not-allowed"
            }`}
          >
            {doc.saving ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}
            <span className="hidden sm:inline">{t("editor.save")}</span>
          </button>
        )}
      </div>

      {doc.error && !previewOnly && (
        <div className="bg-red-500/20 border-b border-red-500/50 px-4 py-2 text-red-400 text-sm break-words">
          {doc.error}
        </div>
      )}
      {previewError && (
        <div className="bg-red-500/20 border-b border-red-500/50 px-4 py-2 text-red-400 text-sm break-words">
          {previewError}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-hidden">
        {diffOnly ? (
          isImageFile(filePath) ? (
            <ImageDiffView filePath={filePath} status={diffStatus} workspace={workspace} fileBus={fileBus} />
          ) : (
            <div className="h-full overflow-auto p-2">
              {diffLoading ? (
                <div className="h-full flex items-center justify-center text-text-muted">{t("common.loading")}</div>
              ) : diff ? <DiffBody diff={diff} /> : (
                <div className="h-32 flex items-center justify-center text-text-muted text-sm">{t("git.noChanges")}</div>
              )}
            </div>
          )
        ) : previewOnly ? (
          <FilePreview filePath={filePath} fileBus={fileBus} />
        ) : doc.loading ? (
          <div className="h-full flex items-center justify-center text-text-muted">{t("common.loading")}</div>
        ) : showRendered && previewKind && !isHtmlPreview ? (
          <TextPreview anchor={anchor} kind={previewKind} filePath={filePath} workspace={workspace} onOpenFile={(path, opts) => guard.guard(() => onOpenFile(path, opts))} content={doc.content} onContentChange={doc.saving ? undefined : doc.updatePreview} reloadKey={saveSeq} />
        ) : (
          <CodeEditor
            filePath={filePath}
            content={doc.content}
            onTextChanged={doc.onTextChanged}
            onRegisterView={registerView}
            onSave={doc.save}
            line={line}
            column={column}
          />
        )}
      </div>

      {/* Git diff, over the editor rather than beside it — there is no room beside it. */}
      {!diffOnly && diff !== null && (
        <div className="absolute inset-0 z-30 bg-bg flex flex-col">
          <div className="bg-surface-2 px-4 py-3 flex items-center justify-between flex-shrink-0">
            <span className="text-text font-medium truncate">{t("editor.gitDiff")}</span>
            <button
              onClick={() => { vibrate(); setDiff(null); }}
              className="p-2 text-text-muted hover:text-text rounded-brand"
            >
              <X size={18} />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-auto p-2">
            {isImageFile(filePath) ? (
              <ImageDiffView filePath={filePath} status={gitStatus?.status} workspace={workspace} fileBus={fileBus} />
            ) : diff ? (
              <DiffBody diff={diff} />
            ) : (
              <div className="h-32 flex items-center justify-center text-text-muted text-sm">{t("git.noChanges")}</div>
            )}
          </div>
        </div>
      )}

      {!previewOnly && !diffOnly && !doc.loading && !showRendered && <EditorKeyBar viewRef={viewRef} />}

      <UnsavedDialog
        isOpen={guard.asking}
        fileName={fileName}
        onSave={guard.saveThenLeave}
        onDiscard={guard.discardAndLeave}
        onCancel={guard.cancel}
      />
    </div>
  );
}
