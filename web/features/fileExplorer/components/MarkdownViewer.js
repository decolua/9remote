"use client";

import MarkdownBody, { MARKDOWN_COMPONENTS, scrollToAnchor } from "@/shared/components/ui/MarkdownBody";
import { useI18n } from "@/shared/i18n";
import { isMarkdownFile } from "../constants/fileExplorer.js";
import { resolveMarkdownPath } from "../lib/pathUtils.js";
import MermaidViewer from "./MermaidViewer.js";

const previewComponents = {
  pre({ node, ...props }) {
    const code = node.children[0];
    if (code?.tagName === "code" && code.properties.className?.includes("language-mermaid")) {
      return <MermaidViewer content={code.children[0]?.value} />;
    }
    return <MARKDOWN_COMPONENTS.pre node={node} {...props} />;
  }
};

export default function MarkdownViewer({ content, filePath, workspace, onOpenFile, anchor, previewSeq, onContentChange }) {
  const { t } = useI18n();

  function resolveLink(href) {
    const path = resolveMarkdownPath(workspace, filePath, href);
    if (!path || !onOpenFile) return null;
    const hashIndex = href.indexOf("#");
    const hash = hashIndex < 0 ? undefined : href.slice(hashIndex);
    if (path === filePath && hash) return (event) => scrollToAnchor(event.currentTarget.closest("[data-markdown]"), hash);
    return () => onOpenFile(path, { preview: isMarkdownFile(path), anchor: hash });
  }

  if (!content?.trim()) {
    return (
      <div className="h-full flex items-center justify-center text-text-muted text-xs">
        {t("common.empty", { defaultValue: "Empty file" })}
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto p-4 sm:p-6 bg-bg select-text">
      <div className="max-w-4xl mx-auto">
        <MarkdownBody content={content} frontmatter components={previewComponents} resolveLink={resolveLink} anchor={anchor} previewSeq={previewSeq} onContentChange={onContentChange} />
      </div>
    </div>
  );
}
