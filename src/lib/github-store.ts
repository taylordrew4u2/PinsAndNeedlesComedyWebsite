import { AUDIO_EXTENSIONS } from "./audio-upload.ts";

/**
 * GitHub as a content store.
 *
 * A free alternative to Vercel Blob that needs no card and no new account:
 * the site keeps content.json and every uploaded file in a small GitHub
 * repository, written through the Contents API. Saving becomes a commit, so
 * the edit history is a real history — a bad change can be read back out of
 * the repo.
 *
 * Two things this design has to get right:
 *
 * 1. The repo must be SEPARATE from the repo the site deploys from. Writing
 *    to the deploy repo would kick off a new build on every autosave.
 * 2. The repo should be PRIVATE, because content.json carries the Instagram
 *    access token. That rules out serving uploads straight from
 *    raw.githubusercontent.com, so uploads are served through the site's own
 *    /api/media route instead — see mediaUrl() below.
 */

export type GithubConfig = {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  /** Base API URL. Only differs for GitHub Enterprise. */
  api: string;
};

const DEFAULT_API = "https://api.github.com";

/** Read the driver's configuration out of the environment. Null if unset. */
export function githubConfig(env: Record<string, string | undefined>): GithubConfig | null {
  const token = env.CONTENT_GITHUB_TOKEN?.trim();
  const slug = env.CONTENT_GITHUB_REPO?.trim();
  if (!token || !slug) return null;

  const [owner, repo] = slug.replace(/^https?:\/\/github\.com\//i, "").split("/");
  if (!owner || !repo) return null;

  return {
    token,
    owner,
    repo: repo.replace(/\.git$/, ""),
    branch: env.CONTENT_GITHUB_BRANCH?.trim() || "main",
    api: (env.CONTENT_GITHUB_API?.trim() || DEFAULT_API).replace(/\/+$/, ""),
  };
}

function headers(config: GithubConfig, accept: string) {
  return {
    Authorization: `Bearer ${config.token}`,
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "pins-and-needles-site",
  };
}

/**
 * Reads ask GitHub whether a file changed since the last read, and reuse
 * what they already have when it did not.
 *
 * During a show the projector, Run Show and every phone on the QR page all
 * poll, and together they come close to GitHub's 5,000-requests-an-hour
 * limit — past it, reads fail and the projector goes blank. A 304 "not
 * modified" answer does not count against that limit, and almost every poll
 * gets one. The answer is never stale: GitHub compares the ETag itself.
 */
const MAX_REMEMBERED = 2000;
/** Uploads go through here too; big images are re-read rather than held. */
const MAX_REMEMBERED_BYTES = 48 * 1024 * 1024;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const remembered = new Map<string, { etag: string; value: unknown; size: number }>();
let rememberedBytes = 0;

function etagOf(response: Response): string {
  return (typeof response.headers?.get === "function" && response.headers.get("etag")) || "";
}

/** The request headers, asking "only if changed" when a copy is on hand. */
function conditional(config: GithubConfig, accept: string, key: string) {
  const known = remembered.get(key);
  return known ? { ...headers(config, accept), "If-None-Match": known.etag } : headers(config, accept);
}

function forget(key: string): void {
  const known = remembered.get(key);
  if (!known) return;
  rememberedBytes -= known.size;
  remembered.delete(key);
}

function remember(key: string, response: Response, value: unknown, size: number): void {
  forget(key);
  const etag = etagOf(response);
  if (!etag || size > MAX_ENTRY_BYTES) return;
  remembered.set(key, { etag, value, size });
  rememberedBytes += size;
  // Oldest first out, so a long night cannot grow this without bound.
  while (remembered.size > MAX_REMEMBERED || rememberedBytes > MAX_REMEMBERED_BYTES) {
    forget(remembered.keys().next().value as string);
  }
}

/** What a 304 means: the copy from the last read. Throws if there is none. */
function unchanged<T>(key: string): T {
  const known = remembered.get(key);
  if (!known) throw new Error("GitHub said not modified, but nothing was cached");
  return known.value as T;
}

/** Forget every remembered read. For tests. */
export function forgetReads(): void {
  remembered.clear();
  rememberedBytes = 0;
}

/** Reject anything that could climb out of the repo path we own. */
export function safePath(path: string): string {
  const clean = path
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .join("/");
  if (!clean) throw new Error("Empty storage path");
  return clean;
}

/**
 * The same path, safe to drop into a request URL.
 *
 * safePath keeps a caller inside the directory we own, but says nothing about
 * characters that mean something in a URL: a "?" or "#" in a filename would
 * otherwise start the query or the fragment early and change which ref the
 * request asks for. Segments are encoded one at a time so the separators
 * between them survive.
 */
export function urlPath(path: string): string {
  return safePath(path).split("/").map(encodeURIComponent).join("/");
}

export type Fetcher = typeof fetch;

/**
 * Read one file. Returns null content when the file does not exist yet,
 * which is the "fresh site" case rather than an error.
 *
 * The Contents API stops inlining content above 1MB, and content.json grows
 * past that as posts and shows pile up, so anything without inline content
 * is fetched a second time through the blobs API (good to 100MB).
 */
const FILE_ACCEPT = "application/vnd.github.object+json";
function fileUrl(config: GithubConfig, path: string): string {
  return `${config.api}/repos/${config.owner}/${config.repo}/contents/${urlPath(path)}?ref=${encodeURIComponent(config.branch)}`;
}
/** The read cache's key for one file, so a write that lost a race can drop the copy it may be holding. */
function fileKey(config: GithubConfig, path: string): string {
  return `${FILE_ACCEPT} ${fileUrl(config, path)}`;
}

export async function readFile(
  config: GithubConfig,
  path: string,
  fetchImpl: Fetcher = fetch
): Promise<{ bytes: Buffer | null; sha: string | null }> {
  const url = fileUrl(config, path);
  const accept = FILE_ACCEPT;
  const key = fileKey(config, path);
  const response = await fetchImpl(url, {
    headers: conditional(config, accept, key),
    cache: "no-store",
  });

  if (response.status === 304) return unchanged(key);
  if (response.status === 404) {
    forget(key);
    return { bytes: null, sha: null };
  }
  if (!response.ok) {
    throw new Error(`GitHub read failed (${response.status}): ${await response.text()}`);
  }

  const meta = (await response.json()) as { content?: string; sha?: string; size?: number };
  const sha = meta.sha ?? null;

  if (meta.content) {
    const result = { bytes: Buffer.from(meta.content, "base64"), sha };
    remember(key, response, result, result.bytes.length);
    return result;
  }
  if (!sha || !meta.size) {
    const result = { bytes: Buffer.alloc(0), sha };
    remember(key, response, result, 0);
    return result;
  }

  const blob = await fetchImpl(`${config.api}/repos/${config.owner}/${config.repo}/git/blobs/${sha}`, {
    headers: headers(config, "application/vnd.github.raw"),
    cache: "no-store",
  });
  if (!blob.ok) {
    throw new Error(`GitHub blob read failed (${blob.status}): ${await blob.text()}`);
  }
  const result = { bytes: Buffer.from(await blob.arrayBuffer()), sha };
  remember(key, response, result, result.bytes.length);
  return result;
}

/** One PUT through the Contents API: no sha creates the file, a sha updates that version of it. */
function putFile(config: GithubConfig, clean: string, bytes: Buffer, message: string, sha: string | null, fetchImpl: Fetcher) {
  return fetchImpl(`${config.api}/repos/${config.owner}/${config.repo}/contents/${urlPath(clean)}`, {
    method: "PUT",
    headers: { ...headers(config, "application/vnd.github+json"), "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      content: bytes.toString("base64"),
      branch: config.branch,
      ...(sha ? { sha } : {}),
    }),
  });
}

/**
 * GitHub's refusal when another commit moved the branch while this write was in flight: git's
 * "cannot lock ref: is at <commit> but expected <commit>", with the ref name left out. Both shas are
 * branch commits, never this file's blob sha, and nothing was committed, so the same write can simply
 * go again. A refusal about the file itself ("<path> does not match <sha>") is not this one.
 */
export function branchMoved(text: string): boolean {
  let message = text;
  try {
    const parsed = JSON.parse(text) as { message?: unknown } | null;
    if (typeof parsed?.message === "string") message = parsed.message;
  } catch {
    // Not JSON: read the text as it came.
  }
  return /^\s*is at [0-9a-f]{40} but expected [0-9a-f]{40}\s*$/.test(message);
}

/** Tries in all for one write, and the pause before each retry: short, growing, and jittered. */
const WRITE_ATTEMPTS = 5;
const retryPause = (attempt: number) => new Promise((resolve) => setTimeout(resolve, 80 * 2 ** attempt + Math.random() * 120));

/**
 * Write one file, creating or updating it.
 *
 * GitHub answers 409 or 422 when the write raced another one. Two kinds:
 * a commit to any file moved the branch while this one was in flight ("is at
 * <commit> but expected <commit>"), or the file itself changed and the sha
 * sent is stale ("<path> does not match <sha>"). The first is routine when a
 * few saves land together, say a question from a phone while the host clears
 * the show: the same write goes again as it was. The second reads the file's
 * current sha first. Either way it waits a moment (jittered, so racing
 * writers spread out) and tries again, up to WRITE_ATTEMPTS in all, before it
 * surfaces an error.
 */
export async function writeFile(
  config: GithubConfig,
  path: string,
  bytes: Buffer,
  message: string,
  knownSha: string | null,
  fetchImpl: Fetcher = fetch
): Promise<string> {
  const clean = safePath(path);
  const put = (sha: string | null) => putFile(config, clean, bytes, message, sha, fetchImpl);

  let sha = knownSha;
  let response = await put(sha);

  for (let attempt = 1; attempt < WRITE_ATTEMPTS && (response.status === 409 || response.status === 422); attempt += 1) {
    // The branch moved, not this file: the sha just sent passed GitHub's check, so it goes again as it was.
    // (The shas in that refusal are commits; sent as the file's sha, every retry would be refused.) Anything
    // else ("<path> does not match <sha>", "sha wasn't supplied") means this file's own version is stale:
    // drop the remembered copy and read it fresh.
    const moved = branchMoved(await response.text());
    if (attempt > 1) await retryPause(attempt - 1);
    if (!moved) {
      forget(fileKey(config, clean));
      sha = (await readFile(config, clean, fetchImpl)).sha;
    }
    response = await put(sha);
  }

  // Whatever happened, any copy of this file remembered here is now suspect.
  forget(fileKey(config, clean));
  if (!response.ok) {
    throw new Error(`GitHub write failed (${response.status}): ${await response.text()}`);
  }

  const body = (await response.json()) as { content?: { sha?: string } };
  return body.content?.sha ?? "";
}

/**
 * Write many files in ONE commit, through the Git Data API.
 *
 * Archiving a night's pile through the Contents API was one commit per
 * question, and those commits raced each other for the branch: GitHub
 * refused them with 409 "is at <commit> but expected <commit>" until the
 * retries ran out and the fresh show failed. One tree and one commit moves
 * the branch once. If something else moved it in between, the ref update is
 * refused as not a fast forward and the whole thing is rebuilt on the new
 * head, a few times, before it gives up.
 */
export async function writeFiles(
  config: GithubConfig,
  files: { path: string; bytes: Buffer }[],
  message: string,
  fetchImpl: Fetcher = fetch
): Promise<void> {
  if (!files.length) return;
  const clean = files.map((file) => ({ path: safePath(file.path), bytes: file.bytes }));
  const base = `${config.api}/repos/${config.owner}/${config.repo}/git`;
  const json = { ...headers(config, "application/vnd.github+json"), "Content-Type": "application/json" };
  const call = async <T>(url: string, init: RequestInit, what: string): Promise<T> => {
    const response = await fetchImpl(url, { cache: "no-store", ...init, headers: json });
    if (!response.ok) {
      const error = new Error(`GitHub ${what} failed (${response.status}): ${await response.text()}`) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    return (await response.json()) as T;
  };
  const refUrl = `${base}/refs/heads/${urlPath(config.branch)}`;

  try {
    for (let attempt = 1; ; attempt += 1) {
      const ref = await call<{ object: { sha: string } }>(`${base}/ref/heads/${urlPath(config.branch)}`, {}, "branch read");
      const head = ref.object.sha;
      const commit = await call<{ tree: { sha: string } }>(`${base}/commits/${head}`, {}, "commit read");
      const tree = await call<{ sha: string }>(`${base}/trees`, {
        method: "POST",
        body: JSON.stringify({
          base_tree: commit.tree.sha,
          tree: clean.map((file) => ({ path: file.path, mode: "100644", type: "blob", content: file.bytes.toString("utf8") })),
        }),
      }, "tree write");
      const made = await call<{ sha: string }>(`${base}/commits`, {
        method: "POST",
        body: JSON.stringify({ message, tree: tree.sha, parents: [head] }),
      }, "commit write");
      try {
        await call(refUrl, { method: "PATCH", body: JSON.stringify({ sha: made.sha, force: false }) }, "branch update");
        return;
      } catch (error) {
        const status = (error as { status?: number }).status;
        // Another save moved the branch first: build again on top of it.
        if ((status === 422 || status === 409) && attempt < WRITE_ATTEMPTS) {
          await retryPause(attempt);
          continue;
        }
        throw error;
      }
    }
  } finally {
    for (const file of clean) forget(fileKey(config, file.path));
  }
}

/**
 * Create a file only if it is not there yet: true when this call made it,
 * false when it already existed. Unlike writeFile it never retries with the
 * current sha, so a starting value can never replace something just saved.
 */
export async function createFile(
  config: GithubConfig,
  path: string,
  bytes: Buffer,
  message: string,
  fetchImpl: Fetcher = fetch
): Promise<boolean> {
  const response = await putFile(config, safePath(path), bytes, message, null, fetchImpl);
  // GitHub refuses a create without a sha when the file exists (422), or a racing commit (409).
  if (response.status === 409 || response.status === 422) return false;
  if (!response.ok) {
    throw new Error(`GitHub create failed (${response.status}): ${await response.text()}`);
  }
  return true;
}

/**
 * List the files directly inside one directory. An empty list when the
 * directory does not exist yet — a fresh site has no submissions folder.
 */
export async function listDir(
  config: GithubConfig,
  path: string,
  fetchImpl: Fetcher = fetch
): Promise<{ name: string; path: string; sha: string }[]> {
  const url = `${config.api}/repos/${config.owner}/${config.repo}/contents/${urlPath(path)}?ref=${encodeURIComponent(config.branch)}`;
  const accept = "application/vnd.github+json";
  const key = `${accept} ${url}`;
  const response = await fetchImpl(url, {
    headers: conditional(config, accept, key),
    cache: "no-store",
  });
  if (response.status === 304) return unchanged(key);
  if (response.status === 404) {
    forget(key);
    return [];
  }
  if (!response.ok) {
    throw new Error(`GitHub list failed (${response.status}): ${await response.text()}`);
  }
  const entries = (await response.json()) as { name: string; path: string; sha: string; type: string }[];
  const files = Array.isArray(entries)
    ? entries.filter((entry) => entry.type === "file").map(({ name, path, sha }) => ({ name, path, sha }))
    : [];
  remember(key, response, files, files.length * 160);
  return files;
}

/** Remove one file. Deleting something already gone is not an error. */
export async function deleteFile(
  config: GithubConfig,
  path: string,
  message: string,
  fetchImpl: Fetcher = fetch
): Promise<void> {
  const clean = safePath(path);
  const current = await readFile(config, clean, fetchImpl);
  if (!current.sha) return;
  const response = await fetchImpl(`${config.api}/repos/${config.owner}/${config.repo}/contents/${urlPath(clean)}`, {
    method: "DELETE",
    headers: { ...headers(config, "application/vnd.github+json"), "Content-Type": "application/json" },
    body: JSON.stringify({ message, sha: current.sha, branch: config.branch }),
  });
  if (response.status === 404) return;
  if (!response.ok) {
    throw new Error(`GitHub delete failed (${response.status}): ${await response.text()}`);
  }
}

/**
 * Public URL for an upload. It points at this site rather than at GitHub so
 * a private content repo still works; /api/media streams the bytes back and
 * marks them immutable, so the CDN serves them after the first hit.
 */
export function mediaUrl(key: string): string {
  return `/api/media/${key.split("/").map(encodeURIComponent).join("/")}`;
}

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  json: "application/json",
  // A host's own question sound: served as audio so the live screen can decode it.
  ...AUDIO_EXTENSIONS,
};

export function contentTypeFor(path: string): string {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

/**
 * Check that the configured repo and branch are actually usable.
 *
 * A 404 when reading content.json is ambiguous on its own: it means "nothing
 * saved here yet" for a working setup and "wrong repo, or a token that cannot
 * see it" for a broken one. Both then look like a fresh site while every save
 * fails. This asks the repo and the branch directly so the two can be told
 * apart, and returns a sentence naming the fix, or null when all is well.
 */
export async function checkAccess(
  config: GithubConfig,
  fetchImpl: Fetcher = fetch
): Promise<string | null> {
  const repo = await fetchImpl(`${config.api}/repos/${config.owner}/${config.repo}`, {
    headers: headers(config, "application/vnd.github+json"),
    cache: "no-store",
  });

  const where = `${config.owner}/${config.repo}`;

  if (repo.status === 401) {
    return `The GitHub token is not valid (401). Generate a new fine-grained token for ${where} with Contents: Read and write, update CONTENT_GITHUB_TOKEN, and redeploy.`;
  }
  if (repo.status === 404) {
    return `The repo ${where} could not be found with this token (404). Either CONTENT_GITHUB_REPO has the wrong owner/name, or the token was not granted access to that repository.`;
  }
  if (repo.status === 403) {
    return `The GitHub token is not allowed to use ${where} (403). Check that it lists that repository and has Contents: Read and write.`;
  }
  if (!repo.ok) {
    return `GitHub returned ${repo.status} for ${where}.`;
  }

  const info = (await repo.json()) as { permissions?: { push?: boolean }; default_branch?: string };
  if (info.permissions && info.permissions.push === false) {
    return `The GitHub token can read ${where} but not write to it. Edit the token's permissions so Contents is "Read and write", then redeploy.`;
  }

  const branch = await fetchImpl(
    `${config.api}/repos/${config.owner}/${config.repo}/branches/${encodeURIComponent(config.branch)}`,
    { headers: headers(config, "application/vnd.github+json"), cache: "no-store" }
  );

  if (branch.status === 404) {
    const suggestion = info.default_branch
      ? ` Its default branch is "${info.default_branch}" — either set CONTENT_GITHUB_BRANCH to that, or leave it unset if that is "main".`
      : " The repository has no commits yet: open it on github.com and add a README so a first branch exists.";
    return `The branch "${config.branch}" does not exist in ${where}.${suggestion}`;
  }
  if (!branch.ok) {
    return `GitHub returned ${branch.status} for the branch "${config.branch}" in ${where}.`;
  }

  return null;
}
