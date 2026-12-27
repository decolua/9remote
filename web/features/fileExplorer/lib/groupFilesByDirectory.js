export function groupFilesByDirectory(files) {
  const root = { name: ".", path: "", directories: new Map(), files: [] };

  for (const file of files) {
    const parts = file.path.replace(/\/$/, "").split("/");
    parts.pop();
    let directory = root;

    for (const part of parts) {
      let child = directory.directories.get(part);
      if (!child) {
        const path = directory.path ? `${directory.path}/${part}` : part;
        child = { name: part, path, directories: new Map(), files: [] };
        directory.directories.set(part, child);
      }

      directory = child;
    }

    directory.files.push(file);
  }

  return root;
}

export function getDirectoryChanges(files, directory) {
  return files.filter(({ path }) => path.startsWith(`${directory}/`));
}

export function countDirectoryChanges(files) {
  const counts = new Map();
  for (const { path } of files) {
    for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) {
      const directory = path.slice(0, end);
      counts.set(directory, (counts.get(directory) || 0) + 1);
    }
  }
  return counts;
}

export async function applyDirectoryChanges(fileBus, workspace, files, discard) {
  if (!files.length) return { success: true };

  // Git status emits slash-separated paths; escaped names and nested repo entries are not safe to replay.
  const unsafe = files.find(({ path, status }) =>
    /[\\\r\n]/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..") ||
    (discard && status !== "?" && (path.startsWith(":") || /[*?\[]/.test(path)))
  );
  if (unsafe) return { success: false, unsafePath: unsafe.path };

  if (!discard) return fileBus.gitAdd(workspace, files.map(({ path }) => `:(literal)${path}`));

  for (const { path, status } of files) {
    const result = await fileBus.gitDiscard(workspace, path, status);
    if (!result?.success) return { ...result, failedPath: path };
  }
  return { success: true };
}
