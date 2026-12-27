"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * One file's contents, dirty flag and save, shared by every editor shell.
 *
 * Saving is explicit: there is no timer. An editor that saves behind the user's back
 * cannot be trusted with a file they are halfway through changing, and it hides write
 * failures until long after the edit that caused them.
 *
 * The live text lives in CodeMirror, not in React state — re-rendering the document on
 * every keystroke is what makes an editor feel slow. Keep a draft in a ref so switching
 * to the rendered preview can preserve the editor text without rebuilding it on each keystroke.
 */
export function useFileDocument({ filePath, fileBus, preview }) {
  const [loading, setLoading] = useState(true);
  const [content, setContent] = useState(null);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const originalRef = useRef("");
  const draftRef = useRef(null);
  const documentRef = useRef(null);
  const savedTimerRef = useRef(null);
  // Set while something else is writing this file, so an editor holding unsaved edits
  // can offer the reload instead of having it done under the user's hands.
  const [staleOnDisk, setStaleOnDisk] = useState(false);
  // Clear the previous document before the next file read starts.
  const [documentSource, setDocumentSource] = useState({ filePath, fileBus });
  if (documentSource.filePath !== filePath || documentSource.fileBus !== fileBus) {
    setDocumentSource({ filePath, fileBus });
    setContent(null);
    setLoading(true);
    setSaving(false);
    setJustSaved(false);
    setError("");
    setDirty(false);
    setStaleOnDisk(false);
  }

  // Invalidate every pending read/write callback when the document changes.
  useLayoutEffect(() => {
    documentRef.current = { filePath, fileBus, readId: 0, loading: !!filePath, saving: false };
    draftRef.current = null;
    originalRef.current = "";
    return () => {
      documentRef.current = null;
      clearTimeout(savedTimerRef.current);
    };
  }, [filePath, fileBus]);

  const getDocument = useCallback(() => {
    const document = documentRef.current;
    return document?.filePath === filePath && document.fileBus === fileBus ? document : null;
  }, [filePath, fileBus]);
  const getDraft = useCallback(() => getDocument() ? draftRef.current : null, [getDocument]);

  useLayoutEffect(() => {
    // Snapshot the imperative editor draft before the rendered view is painted.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (preview) setContent(getDraft());
  }, [preview, getDraft]);

  // Read the file's text. Over ~64KB the host cannot answer inline (SCTP message
  // limit) and asks us to stream the file instead.
  const readText = useCallback(async () => {
    const document = getDocument();
    if (!document) return {};
    const readId = ++document.readId;
    const isCurrent = () => documentRef.current === document && document.readId === readId;
    try {
      const result = await fileBus.readFile(filePath);
      if (!isCurrent()) return {};
      if (!result?.success) return { error: result?.error || "", isCurrent };

      let text = result.content;
      if (result.streamInstead) {
        const chunks = [];
        await new Promise((resolve, reject) => {
          fileBus.streamMedia(filePath, {
            onMeta: () => {},
            onChunk: (payload) => chunks.push(payload),
            onDone: resolve,
            onError: reject
          });
        });
        if (!isCurrent()) return {};
        text = await new Blob(chunks).text();
      }
      return { text, isCurrent };
    } catch (e) {
      return { error: e?.message || "", isCurrent };
    }
  }, [filePath, fileBus, getDocument]);

  const load = useCallback(async () => {
    const document = getDocument();
    if (!document || document.saving) return;
    document.loading = true;
    setLoading(true);
    setError("");
    setStaleOnDisk(false);

    const { text, error, isCurrent } = await readText();
    if (!isCurrent?.()) return;
    document.loading = false;
    if (text === undefined) {
      setError(error || "");
      setContent(getDraft());
      setLoading(false);
      return;
    }

    originalRef.current = text;
    draftRef.current = text;
    setContent(text);
    setDirty(false);
    setLoading(false);
  }, [getDocument, readText, getDraft]);

  useEffect(() => {
    // Shells pass "" for a diff or a previewable binary.
    if (!filePath) {
      setLoading(false);
      setContent(null);
      setDirty(false);
      setError("");
      setStaleOnDisk(false);
      return;
    }
    load();
  }, [filePath, load]);

  // External change on a clean document: ignore old reads and preserve edits made meanwhile.
  const silentReload = useCallback(async () => {
    const { text, isCurrent } = await readText();
    if (!isCurrent?.() || text === undefined || text === originalRef.current) return;
    const live = getDraft();
    if (live != null && live !== originalRef.current) { setStaleOnDisk(true); return; }
    originalRef.current = text;
    draftRef.current = text;
    setContent(text);
  }, [readText, getDraft]);

  // Someone else wrote the file. Clean documents take the new text quietly; a dirty
  // one only raises the flag, because replacing text the user is halfway through
  // typing loses work no undo can reach.
  const onChangedOnDisk = useCallback(() => {
    const document = getDocument();
    if (!document || document.loading || document.saving) return;
    if (dirty) { setStaleOnDisk(true); return; }
    silentReload();
  }, [dirty, getDocument, silentReload]);

  // Called by the editor on every document change.
  const onTextChanged = useCallback((text) => {
    if (!getDocument()) return;
    draftRef.current = text;
    setDirty(text !== originalRef.current);
  }, [getDocument]);

  const updatePreview = useCallback((text) => {
    if (!getDocument()) return;
    onTextChanged(text);
    setContent(text);
  }, [getDocument, onTextChanged]);

  const save = useCallback(async () => {
    const document = getDocument();
    if (!document || document.saving || document.loading) return false;
    const text = getDraft();
    if (text == null || text === originalRef.current) return true;

    document.saving = true;
    document.readId++;
    setSaving(true);
    let result;
    try {
      result = await fileBus.writeFile(filePath, text);
    } catch (e) {
      result = { success: false, error: e?.message || "" };
    }
    if (documentRef.current !== document) return false;
    document.saving = false;
    setSaving(false);

    if (!result?.success) {
      setError(result?.error || "");
      return false;
    }
    originalRef.current = text;
    const stillDirty = getDraft() !== text;
    setDirty(stillDirty);
    setError("");
    setJustSaved(true);
    clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setJustSaved(false), 2000);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("fileExplorer:fileSaved", { detail: { filePath } }));
    }
    return !stillDirty;
  }, [filePath, fileBus, getDocument, getDraft]);

  // Give up the edits and go back to what is on disk.
  const discard = useCallback(() => {
    if (!getDocument()) return;
    setDirty(false);
    draftRef.current = originalRef.current;
    setContent(originalRef.current);
  }, [getDocument]);

  return {
    loading, content, error, dirty, saving, justSaved, staleOnDisk,
    updatePreview, onTextChanged, save, discard, setError,
    reload: load, onChangedOnDisk
  };
}
