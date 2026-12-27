// Path helpers shared by the explorer components.
// Extracted verbatim from ExplorerPanel.

export function joinPath(dir, name) {
  if (!dir) return name;
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

export function dirname(p) {
  const idx = p.lastIndexOf("/");
  return idx <= 0 ? "/" : p.slice(0, idx);
}

/** Path relative to the workspace root (used for git status keys + display). */
export function relativeTo(workspace, p) {
  return p && workspace ? p.replace(`${workspace}/`, "") : p;
}

/** Last non-empty path segment — the folder name shown in the header. */
export function basename(p) {
  if (!p) return "";
  const parts = p.split("/").filter(Boolean);
  return parts[parts.length - 1] || p;
}

// Markdown paths belong to the host, not the web app's URL space.
export function resolveMarkdownPath(workspace, filePath, href) {
  if (!workspace || !filePath || !href) return null;
  const root = workspace.replaceAll("\\", "/").replace(/\/$/, "");
  const source = filePath.replaceAll("\\", "/");
  if (!source.startsWith(`${root}/`)) return null;
  let path;
  try {
    path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  } catch {
    return null;
  }
  if (!path || path.startsWith("/") || /[\\:\p{Cc}]/u.test(path)) return null;
  const parts = source.slice(root.length + 1).split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      if (/^[. ]+$/.test(part)) return null;
      parts.push(part);
    }
  }
  return parts.length ? joinPath(root || "/", parts.join("/")) : null;
}
