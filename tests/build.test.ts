import { test } from "node:test";
import assert from "node:assert/strict";
import { STALE_REPORT_MS, cleanBuild, currentBuild, isNewerBuild, staleScreen } from "../src/lib/build.ts";

test("isNewerBuild: only a different, non-empty build on both sides counts", () => {
  assert.equal(isNewerBuild("dpl_a", "dpl_b"), true);
  assert.equal(isNewerBuild("dpl_a", "dpl_a"), false);
  // Off outside Vercel, and safe against old or odd answers.
  for (const server of ["", undefined, null, 42, {}]) assert.equal(isNewerBuild("dpl_a", server), false);
  assert.equal(isNewerBuild("", "dpl_b"), false);
});

test("currentBuild: the deployment id, else the commit, else nothing", () => {
  const saved = { id: process.env.VERCEL_DEPLOYMENT_ID, sha: process.env.VERCEL_GIT_COMMIT_SHA };
  try {
    delete process.env.VERCEL_DEPLOYMENT_ID; delete process.env.VERCEL_GIT_COMMIT_SHA;
    assert.equal(currentBuild(), "");
    process.env.VERCEL_GIT_COMMIT_SHA = "abc";
    assert.equal(currentBuild(), "abc");
    process.env.VERCEL_DEPLOYMENT_ID = "dpl_1";
    assert.equal(currentBuild(), "dpl_1");
  } finally {
    if (saved.id === undefined) delete process.env.VERCEL_DEPLOYMENT_ID; else process.env.VERCEL_DEPLOYMENT_ID = saved.id;
    if (saved.sha === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA; else process.env.VERCEL_GIT_COMMIT_SHA = saved.sha;
  }
});

test("cleanBuild: deployment ids and commit hashes only", () => {
  assert.equal(cleanBuild("dpl_AbC123"), "dpl_AbC123");
  assert.equal(cleanBuild("4205e9af98380229864d47be1dbc9d7a536f25c0"), "4205e9af98380229864d47be1dbc9d7a536f25c0");
  for (const raw of ["", "a b", "x".repeat(101), "<script>", 42, null, undefined]) assert.equal(cleanBuild(raw), "");
});

test("staleScreen: a recent report of another build, and nothing else", () => {
  const now = Date.parse("2026-10-12T21:00:00Z");
  const at = new Date(now - 60_000).toISOString();
  assert.deepEqual(staleScreen({ build: "old", at }, "new", now), { at });
  // Up to date, too old, from the future, garbled, or off Vercel: no note.
  assert.equal(staleScreen({ build: "new", at }, "new", now), null);
  assert.equal(staleScreen({ build: "old", at: new Date(now - STALE_REPORT_MS).toISOString() }, "new", now), null);
  assert.equal(staleScreen({ build: "old", at: new Date(now + 60_000).toISOString() }, "new", now), null);
  assert.equal(staleScreen({ build: "old", at: "soon" }, "new", now), null);
  assert.equal(staleScreen({ build: "a b", at }, "new", now), null);
  assert.equal(staleScreen(null, "new", now), null);
  assert.equal(staleScreen({ build: "old", at }, "", now), null);
});
