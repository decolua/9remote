import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDirectoryChanges, countDirectoryChanges, getDirectoryChanges, groupFilesByDirectory } from "./groupFilesByDirectory.js";

const tracked = { path: "docs/guides/a.md", status: "M" };
const untracked = { path: "docs/guides/b.md", status: "?" };
const sibling = { path: "docs-other/a.md", status: "M" };

test("groups nested paths and counts only the files in the section", () => {
  const changes = [tracked, sibling];
  const root = groupFilesByDirectory([tracked, { path: "README.md" }]);
  const docs = root.directories.get("docs");
  assert.deepEqual(root.files, [{ path: "README.md" }]);
  assert.deepEqual(docs.directories.get("guides").files, [tracked]);
  assert.equal(countDirectoryChanges(changes).get("docs"), 1);
  assert.deepEqual(getDirectoryChanges(changes, "docs"), [tracked]);
  assert.deepEqual(getDirectoryChanges([untracked], "docs"), [untracked]);
});

test("stages only listed paths and treats Git wildcards literally", async () => {
  const gitAdd = async (workspace, paths) => {
    assert.equal(workspace, "repo");
    assert.deepEqual(paths, [":(literal)docs/[name].md"]);
    return { success: true };
  };
  assert.deepEqual(await applyDirectoryChanges({ gitAdd }, "repo", [{ path: "docs/[name].md" }], false), { success: true });
  assert.deepEqual(await applyDirectoryChanges({}, "repo", [], false), { success: true });
});

test("rejects unsafe discards before doing work and stops after a failed discard", async () => {
  const unsafe = { path: "docs/nested-repo/", status: "?" };
  const blocked = await applyDirectoryChanges({}, "repo", [tracked, unsafe], true);
  assert.deepEqual(blocked, { success: false, unsafePath: unsafe.path });

  const calls = [];
  const gitDiscard = async (workspace, path, status) => {
    assert.equal(workspace, "repo");
    calls.push([path, status]);
    return path === tracked.path ? { success: true } : { success: false, error: "Access denied" };
  };
  assert.deepEqual(await applyDirectoryChanges({ gitDiscard }, "repo", [tracked, untracked, sibling], true), {
    success: false, error: "Access denied", failedPath: untracked.path
  });
  assert.deepEqual(calls, [[tracked.path, "M"], [untracked.path, "?"]]);
});
