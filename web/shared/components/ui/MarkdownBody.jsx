"use client";

import { createContext, memo, useContext, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import { Check, Copy } from "@/shared/components/ui/Icon";
import { openExternal } from "@/shared/utils/openExternal";
import { vibrate } from "@/shared/utils/vibration";

// One markdown style set for every surface (AI chat, file viewer). The project has no
// @tailwindcss/typography, so `prose` classes do nothing — each tag is styled here.
// Callers override individual tags (e.g. `a` to open files, `pre` for a copy button).

// hast hands each component a `node` prop (react-markdown passes passNode) and, for some
// nodes, its own className (e.g. a task list's `contains-task-list`). Drop the former,
// keep the latter appended — spreading props last would otherwise wipe our classes.
const tag = (Tag, baseClass) =>
  function MdTag({ children, className, node: _node, ...props }) {
    return (
      <Tag className={className ? `${baseClass} ${className}` : baseClass} {...props}>
        {children}
      </Tag>
    );
  };

export function scrollToAnchor(container, hash) {
  if (!container) return;
  let id;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return;
  }
  const seen = new Set();
  for (const element of container.querySelectorAll("[id], h1, h2, h3, h4, h5, h6")) {
    if (element.id && element.id === id) return element.scrollIntoView();
    if (!/^H[1-6]$/.test(element.tagName)) continue;
    const base = element.textContent.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "").replaceAll(" ", "-");
    let slug = base;
    let n = 0;
    while (seen.has(slug)) slug = `${base}-${++n}`;
    seen.add(slug);
    if (slug === id) return element.scrollIntoView();
  }
}

function MarkdownLink({ children, className, href, node: _node, resolveLink, ...props }) {
  const external = /^(https?:\/\/|mailto:)/i.test(href);
  const anchor = href?.startsWith("#");
  const openFile = !external && !anchor && resolveLink?.(href);
  if (!external && !anchor && !openFile) return <span>{children}</span>;
  // wrap-anywhere shrinks min-content so long URLs cannot widen the column.
  const linkClass = `text-brand-500 hover:underline wrap-anywhere${className ? ` ${className}` : ""}`;
  // A workspace file is an editor action, not a URL the browser can navigate to.
  if (openFile) return <button type="button" className={`${linkClass} text-left`} title={props.title} onClick={openFile}>{children}</button>;
  return (
    <a
      className={linkClass}
      href={href}
      target={external ? "_blank" : undefined}
      rel="noopener noreferrer"
      onClick={(event) => {
        if (external) return openExternal(event, href);
        event.preventDefault();
        scrollToAnchor(event.currentTarget.closest("[data-markdown]"), href);
      }}
      {...props}
    >
      {children}
    </a>
  );
}

const TaskChangeContext = createContext(null);

export const MARKDOWN_COMPONENTS = {
  h1: tag("h1", "text-xl sm:text-2xl font-bold border-b border-border-subtle pb-2 mt-5 mb-3 text-text first:mt-0"),
  h2: tag("h2", "text-lg sm:text-xl font-bold border-b border-border-subtle pb-1.5 mt-4 mb-2.5 text-text first:mt-0"),
  h3: tag("h3", "text-base sm:text-lg font-semibold mt-3.5 mb-2 text-text"),
  h4: tag("h4", "text-sm sm:text-base font-semibold mt-3 mb-1.5 text-text"),
  h5: tag("h5", "text-xs sm:text-sm font-semibold mt-2.5 mb-1 text-text"),
  h6: tag("h6", "text-xs font-semibold mt-2 mb-1 text-text-muted"),
  p: tag("p", "my-2 leading-relaxed text-text text-sm"),
  ul: tag("ul", "list-disc pl-5 my-2 space-y-1 text-sm text-text"),
  ol: tag("ol", "list-decimal pl-5 my-2 space-y-1 text-sm text-text"),
  li: tag("li", "leading-relaxed"),
  blockquote: tag("blockquote", "border-l-4 border-brand-500/40 pl-3.5 my-2.5 text-text-muted italic text-sm"),
  // wrap-anywhere only bites if a cell is forced narrower than its content
  th: tag("th", "border border-border-subtle bg-surface-2 px-2 py-1.5 font-semibold text-left text-text align-top wrap-anywhere"),
  td: tag("td", "border border-border-subtle px-2 py-1.5 text-text align-top wrap-anywhere"),
  hr: tag("hr", "border-t border-border-subtle my-4"),
  img: ({ alt = "", node: _node, ...props }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="max-w-full h-auto rounded my-2" alt={alt} {...props} />
  ),
  a: MarkdownLink,
  // w-max sizes columns to their content so cells don't wrap word-by-word; min-w-full
  // keeps a small table full width, and the wrapper scrolls when the table is wider.
  table: ({ children, node: _node, ...props }) => (
    <div className="my-3 overflow-x-auto custom-scrollbar">
      <table className="w-max min-w-full table-auto border-collapse border border-border-subtle text-xs" {...props}>
        {children}
      </table>
    </div>
  ),
  pre: function PreBlock({ children, node: _node, ...props }) {
    const [copied, setCopied] = useState(false);
    const ref = useRef(null);

    if (_node?.properties.dataFrontmatter) {
      return <pre className="mb-3 whitespace-pre-wrap wrap-anywhere text-[11px] leading-normal text-text-muted">{children}</pre>;
    }

    const handleCopy = (e) => {
      e.stopPropagation();
      vibrate();
      const text = ref.current?.innerText || "";
      try { navigator.clipboard.writeText(text); } catch {}
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    };

    return (
      <div className="relative group/code my-2.5">
        <button
          type="button"
          onClick={handleCopy}
          className="absolute top-2 right-2 p-1 rounded bg-surface-3/80 hover:bg-surface-3 text-text-muted hover:text-text opacity-100 sm:opacity-0 sm:group-hover/code:opacity-100 transition-opacity z-10"
          title="Copy code"
        >
          {copied ? <Check size={13} className="text-brand-500" /> : <Copy size={13} />}
        </button>
        <pre
          ref={ref}
          className="p-3 rounded bg-surface-2 whitespace-pre-wrap break-words text-[12px] font-mono border border-border-subtle text-text [&_code]:bg-transparent [&_code]:p-0 [&_code]:border-0 [&_code]:text-text"
          {...props}
        >
          {children}
        </pre>
      </div>
    );
  },
  // Inline code is accent-tinted with no chip background; fenced blocks keep their
  // surface (see `pre`) — the `language-*` class is how we tell the two apart.
  code: ({ children, className, node: _node, ...props }) => {
    const isBlock = /language-/.test(className || "");
    const cls = isBlock
      ? "font-mono text-[12px] text-text"
      : "font-mono text-[0.9em] text-accent wrap-anywhere";
    return (
      <code className={`${cls}${className ? ` ${className}` : ""}`} {...props}>
        {children}
      </code>
    );
  },
  input: function TaskCheckbox({ type, checked, node, ...props }) {
    const onTaskChange = useContext(TaskChangeContext);
    if (type === "checkbox") {
      const offset = node?.properties.dataTaskOffset;
      const editable = !!onTaskChange && Number.isInteger(offset);
      return (
        <input
          {...props}
          type="checkbox"
          checked={checked}
          disabled={editable ? false : props.disabled}
          readOnly={!editable}
          onChange={editable ? (event) => onTaskChange(offset, event.target.checked) : undefined}
          aria-label={editable ? (checked ? "Uncheck task" : "Check task") : props["aria-label"]}
          className={`mr-2 rounded accent-brand-500 ${editable ? "cursor-pointer" : "cursor-default"}`}
        />
      );
    }
    return <input type={type} {...props} />;
  }
};

// GFM creates the checkbox without a source position; its parsed list item has one.
function rehypeTaskOffsets() {
  return (tree, file) => {
    const source = String(file.value);
    function visit(node) {
      if (node.tagName === "li" && node.properties.className?.includes("task-list-item")) {
        const isCheckbox = (child) => child.tagName === "input" && child.properties.type === "checkbox";
        const checkbox = node.children.find(isCheckbox) || node.children.find((child) => child.tagName === "p")?.children.find(isCheckbox);
        const start = node.position?.start.offset;
        if (checkbox && Number.isInteger(start)) {
          const bracket = source.indexOf("[", start);
          const marker = source.slice(bracket, bracket + 3);
          if (bracket >= start && bracket + 3 <= node.position.end.offset && /^\[[ xX\t]\]$/.test(marker)) {
            checkbox.properties.dataTaskOffset = bracket + 1;
          }
        }
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}

const FRONTMATTER_OPTIONS = {
  handlers: {
    yaml: (_state, node) => ({
      type: "element",
      tagName: "pre",
      properties: { dataFrontmatter: true },
      children: [{ type: "text", value: node.value }]
    })
  }
};

// Memoized on the text: parsing is O(content), and a streaming reply re-renders its
// parent per token — without this the whole message is re-parsed every token, which is
// O(content²) over one answer. File previews also depend on the current link handler.
const MarkdownBody = memo(function MarkdownBody({ content, components, resolveLink, anchor, previewSeq, frontmatter, onContentChange }) {
  const rootRef = useRef(null);
  useEffect(() => {
    if (anchor) scrollToAnchor(rootRef.current, anchor);
  }, [anchor, previewSeq]);
  const tags = { ...MARKDOWN_COMPONENTS, ...components };
  if (resolveLink) tags.a = (props) => <MarkdownLink {...props} resolveLink={resolveLink} />;
  const onTaskChange = onContentChange ? (offset, checked) => {
    onContentChange(content.slice(0, offset) + (checked ? "x" : " ") + content.slice(offset + 1));
  } : null;
  return (
    <div ref={rootRef} data-markdown="" className="contents">
      <TaskChangeContext.Provider value={onTaskChange}>
        <Markdown
          remarkPlugins={frontmatter ? [remarkGfm, remarkFrontmatter] : [remarkGfm]}
          remarkRehypeOptions={frontmatter ? FRONTMATTER_OPTIONS : undefined}
          rehypePlugins={onContentChange ? [rehypeTaskOffsets] : undefined}
          components={tags}
        >
          {content}
        </Markdown>
      </TaskChangeContext.Provider>
    </div>
  );
});

export default MarkdownBody;
