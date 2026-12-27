"use client";

import { useMemo, useState } from "react";
import ConfirmDialog from "@/shared/components/ui/ConfirmDialog";
import { ChevronDown, ChevronRight, Folder, Plus, Undo2, X } from "@/shared/components/ui/Icon";
import useIsTouch from "@/shared/hooks/useIsTouch.js";
import { useI18n } from "@/shared/i18n";
import { vibrate } from "@/shared/utils/vibration";
import { applyDirectoryChanges, countDirectoryChanges, getDirectoryChanges, groupFilesByDirectory } from "../lib/groupFilesByDirectory.js";

export default function GitChangesTree({ files, limit = files.length, workspace, fileBus, renderFile, onDone, onError, compact = false }) {
  const { t } = useI18n();
  const isTouch = useIsTouch();
  const DiscardIcon = compact ? X : Undo2;
  const actionSize = compact ? 12 : 16;
  const actionClass = `${compact ? "p-0.5" : "p-1.5"} text-text-muted hover:text-text disabled:opacity-40`;
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [discardTarget, setDiscardTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const counts = useMemo(() => countDirectoryChanges(files), [files]);
  const tree = useMemo(() => groupFilesByDirectory(files.slice(0, limit)), [files, limit]);
  const stageLabel = t("git.stageFolder");
  const discardLabel = t("git.discardFolder");

  const apply = async (changes, discard) => {
    setBusy(true);
    try {
      const result = await applyDirectoryChanges(fileBus, workspace, changes, discard);
      await onDone();
      if (!result?.success) {
        onError(result?.unsafePath
          ? t("git.folderActionUnsafePath", { name: result.unsafePath })
          : [discard ? discardLabel : stageLabel, result?.failedPath, result?.error].filter(Boolean).join(": "));
      }
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (path) => {
    vibrate();
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.delete(path)) return next;

      next.add(path);
      const prefix = `${path}/`;
      for (const directory of counts.keys()) {
        if (directory.startsWith(prefix)) next.add(directory);
      }
      return next;
    });
  };

  const renderDirectory = (directory, depth = 0) => {
    const { name, path } = directory;
    const expanded = !collapsed.has(path);
    return (
      <div key={path}>
        {path && (
          <div className="group/folder flex items-center gap-1 py-1 pr-2 text-xs text-text-muted" style={{ paddingInlineStart: 8 + Math.min(depth - 1, 8) * 12 }}>
            <button type="button" aria-expanded={expanded} title={path}
              onClick={() => toggle(path)} className="flex min-w-0 flex-1 items-center gap-1 text-start hover:text-text">
              {expanded ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
              <Folder size={14} className="shrink-0" />
              <span className="truncate">{name}</span>
            </button>
            <div className="relative shrink-0">
              <div className={`absolute end-full top-1/2 flex -translate-y-1/2 items-center gap-0.5 bg-surface-2 px-1 transition-opacity ${
                isTouch ? "opacity-100" : "pointer-events-none opacity-0 group-hover/folder:pointer-events-auto group-hover/folder:opacity-100 group-focus-within/folder:pointer-events-auto group-focus-within/folder:opacity-100"
              }`}>
                <button type="button" disabled={busy} title={discardLabel} aria-label={`${discardLabel}: ${path}`}
                  onClick={() => { vibrate(); setDiscardTarget({ path, files: getDirectoryChanges(files, path) }); }}
                  className={actionClass}>
                  <DiscardIcon size={actionSize} />
                </button>
                <button type="button" disabled={busy} title={stageLabel} aria-label={`${stageLabel}: ${path}`}
                  onClick={() => { vibrate(); void apply(getDirectoryChanges(files, path), false); }}
                  className={actionClass}>
                  <Plus size={actionSize} />
                </button>
              </div>
              <span className="rounded-brand bg-surface-3 px-1.5 text-[10px] text-text-muted">{counts.get(path)}</span>
            </div>
          </div>
        )}
        {expanded && (
          <>
            {[...directory.directories.values()].sort((a, b) => a.name.localeCompare(b.name)).map((child) => renderDirectory(child, depth + 1))}
            {directory.files.map((file) => renderFile(file, Math.min(depth, 8)))}
          </>
        )}
      </div>
    );
  };

  return (
    <>
      {renderDirectory(tree)}
      {discardTarget && (
        <ConfirmDialog
          isOpen
          title={discardLabel}
          message={t("git.discardFolderConfirm", { name: discardTarget.path, count: discardTarget.files.length })}
          confirmText={t("git.discard")}
          onClose={() => setDiscardTarget(null)}
          onConfirm={() => apply(discardTarget.files, true)}
        />
      )}
    </>
  );
}
