import 'server-only'

import {githubTokenFor} from './config'

/** Minimal GitHub REST client for the Git Data API (refs, trees, blobs, commits). */

export class GitHubError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

/** GITHUB_API_URL: only for GitHub Enterprise or tests. */
const apiBase = () => process.env.GITHUB_API_URL || 'https://api.github.com'

/** Every call is for one repository (/repos/<owner>/<name>/…), which decides the token. */
async function tokenForPath(path: string) {
  const match = /^\/repos\/([^/]+\/[^/]+)\//.exec(path)
  if (!match) throw new Error(`Not a repository path: ${path}`)
  return githubTokenFor(match[1])
}

async function gh<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${await tokenForPath(path)}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...init.headers,
    },
    cache: 'no-store',
  })
  if (!res.ok) {
    throw new GitHubError(`GitHub ${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`, res.status)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

/**
 * Checks, before a customer is saved, that `token` can read `branch` of `repo`.
 * Returns null when it can, or the reason it can't.
 */
export async function checkRepo(repo: string, branch: string, token: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return 'repo-format'
  const headers = {Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`}
  const res = await fetch(`${apiBase()}/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, {
    headers,
    cache: 'no-store',
  })
  if (res.ok) return null
  if (res.status === 401) return 'github-token'
  // 404 means: no such repository/branch, or the token has no access to it. Tell which.
  const repoRes = await fetch(`${apiBase()}/repos/${repo}`, {headers, cache: 'no-store'})
  return repoRes.ok ? 'branch-not-found' : 'repo-not-found'
}

export type TreeEntry = {path: string; mode: string; type: 'blob' | 'tree' | 'commit'; sha: string; size?: number}

export async function getBranchSha(repo: string, branch: string): Promise<string | null> {
  try {
    const ref = await gh<{object: {sha: string}}>(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`)
    return ref.object.sha
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) return null
    throw error
  }
}

export async function createBranch(repo: string, branch: string, sha: string) {
  await gh(`/repos/${repo}/git/refs`, {method: 'POST', body: JSON.stringify({ref: `refs/heads/${branch}`, sha})})
}

/** Moves a branch. Without `force` GitHub only accepts fast-forwards. */
export async function moveBranch(repo: string, branch: string, sha: string, force = false) {
  await gh(`/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    body: JSON.stringify({sha, force}),
  })
}

export async function getCommit(repo: string, sha: string) {
  return gh<{sha: string; tree: {sha: string}; parents: {sha: string}[]; message: string; committer: {date: string}}>(
    `/repos/${repo}/git/commits/${sha}`,
  )
}

const treeCache = new Map<string, TreeEntry[]>()

/** All files of a commit. Cached per commit: a commit never changes. */
export async function getFiles(repo: string, commitSha: string): Promise<TreeEntry[]> {
  const key = `${repo}@${commitSha}`
  const hit = treeCache.get(key)
  if (hit) return hit
  const commit = await getCommit(repo, commitSha)
  const tree = await gh<{tree: TreeEntry[]; truncated: boolean}>(
    `/repos/${repo}/git/trees/${commit.tree.sha}?recursive=1`,
  )
  const files = tree.tree.filter((e) => e.type === 'blob')
  if (treeCache.size > 200) treeCache.clear()
  treeCache.set(key, files)
  return files
}

const blobCache = new Map<string, Buffer>()

/** File contents by blob sha. Cached: a blob never changes. */
export async function getBlob(repo: string, blobSha: string): Promise<Buffer> {
  const hit = blobCache.get(blobSha)
  if (hit) return hit
  const blob = await gh<{content: string; encoding: string}>(`/repos/${repo}/git/blobs/${blobSha}`)
  const buffer = Buffer.from(blob.content, blob.encoding === 'base64' ? 'base64' : 'utf8')
  if (blobCache.size > 2000) blobCache.clear()
  blobCache.set(blobSha, buffer)
  return buffer
}

/** One file of a commit, or null when it doesn't exist. */
export async function readFileAt(repo: string, commitSha: string, path: string): Promise<Buffer | null> {
  const entry = (await getFiles(repo, commitSha)).find((e) => e.path === path)
  return entry ? getBlob(repo, entry.sha) : null
}

/**
 * Commits changed files on top of `parentSha` and returns the new commit sha.
 * `changes`: path -> new text content, or null to delete the file.
 */
export async function commitFiles(
  repo: string,
  parentSha: string,
  changes: Map<string, string | Buffer | null>,
  message: string,
  author?: {name: string; email: string},
): Promise<string> {
  const parent = await getCommit(repo, parentSha)
  const tree = await Promise.all(
    [...changes.entries()].map(async ([path, content]) => {
      if (content === null) return {path, mode: '100644', type: 'blob', sha: null}
      const blob = await gh<{sha: string}>(`/repos/${repo}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({
          content: (typeof content === 'string' ? Buffer.from(content, 'utf8') : content).toString('base64'),
          encoding: 'base64',
        }),
      })
      return {path, mode: '100644', type: 'blob', sha: blob.sha}
    }),
  )
  const newTree = await gh<{sha: string}>(`/repos/${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({base_tree: parent.tree.sha, tree}),
  })
  const commit = await gh<{sha: string}>(`/repos/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({message, tree: newTree.sha, parents: [parentSha], ...(author ? {author} : {})}),
  })
  return commit.sha
}

/** How many commits `head` is ahead of / behind `base`. */
export async function compare(repo: string, base: string, head: string) {
  const data = await gh<{
    ahead_by: number
    behind_by: number
    /** Oldest first, up to 250. */
    commits: {sha: string; commit: {message: string; tree: {sha: string}}}[]
  }>(`/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`)
  return data
}

/** Merges `head` into `base` with a merge commit. Returns the merge sha, or null when there was nothing to merge. */
export async function merge(repo: string, base: string, head: string, message: string): Promise<string | null> {
  const res = await fetch(`${apiBase()}/repos/${repo}/merges`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${await githubTokenFor(repo)}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({base, head, commit_message: message}),
    cache: 'no-store',
  })
  if (res.status === 204) return null
  if (res.status === 409) throw new GitHubError('merge-conflict', 409)
  if (!res.ok) throw new GitHubError(`GitHub merge: ${res.status} ${await res.text()}`, res.status)
  return ((await res.json()) as {sha: string}).sha
}

/** A commit whose files are exactly those of `treeSha`, on top of `parentSha` (used to restore a version). */
export async function commitTree(repo: string, parentSha: string, treeSha: string, message: string): Promise<string> {
  const commit = await gh<{sha: string}>(`/repos/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({message, tree: treeSha, parents: [parentSha]}),
  })
  return commit.sha
}

export type CommitSummary = {sha: string; date: string; message: string}

/** The latest commits of a branch, newest first. */
export async function listCommits(repo: string, branch: string, count = 30): Promise<CommitSummary[]> {
  const list = await gh<{sha: string; commit: {message: string; author: {date: string}; committer: {date: string}}}[]>(
    `/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=${count}`,
  )
  return list.map((c) => ({
    sha: c.sha,
    date: c.commit.committer?.date ?? c.commit.author.date,
    message: c.commit.message,
  }))
}

export type VercelBuild = {
  /** pending: building; success: ready; failure/error: the build failed. */
  state: 'pending' | 'success' | 'failure' | 'error'
  /** When Vercel last reported on this commit. */
  at: string
  /** The Vercel team and project, from the link to the build on vercel.com. */
  team: string | null
  project: string | null
}

/**
 * What Vercel last reported on a commit (the "Vercel" mark next to it on GitHub), or null if nothing yet.
 * Needs "Commit statuses: Read" on the token.
 */
export async function vercelBuild(repo: string, sha: string): Promise<VercelBuild | null> {
  const list = await gh<
    {context: string; state: VercelBuild['state']; created_at: string; target_url: string | null}[]
  >(`/repos/${repo}/commits/${sha}/statuses?per_page=100`)
  // Newest first. "Vercel" for one connected project, "Vercel – <project>" when several are connected.
  const latest = list.find((s) => /^Vercel( |$)/.test(s.context) && !/Preview Comments/i.test(s.context))
  if (!latest) return null
  const link = /^https:\/\/vercel\.com\/([^/]+)\/([^/]+)\//.exec(latest.target_url ?? '')
  return {state: latest.state, at: latest.created_at, team: link?.[1] ?? null, project: link?.[2] ?? null}
}

/**
 * The address Vercel gives the newest preview of a branch: <project>-git-<branch>-<team>.vercel.app.
 * Vercel shortens addresses longer than 63 characters; then the admin page takes the address instead.
 */
export function branchPreviewUrl(team: string, project: string, branch: string) {
  const slug = branch.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const host = `${project}-git-${slug}-${team}`
  return host.length <= 63 ? `https://${host}.vercel.app` : null
}

/**
 * Checks, before a built site is saved, that `token` can read Vercel's build results on `branch`
 * ("Commit statuses: Read"), and whether the site looks built (it has a build script) or plain.
 */
export async function checkBuiltSite(repo: string, branch: string, token: string) {
  const headers = {Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`}
  const statuses = await fetch(`${apiBase()}/repos/${repo}/commits/${encodeURIComponent(branch)}/statuses?per_page=1`, {
    headers,
    cache: 'no-store',
  })
  return {canReadBuilds: statuses.ok}
}

/** True when the repository has a package.json with a build script: Vercel builds it, it is not plain files. */
export async function looksBuilt(repo: string, branch: string, token: string) {
  const res = await fetch(`${apiBase()}/repos/${repo}/contents/package.json?ref=${encodeURIComponent(branch)}`, {
    headers: {Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${token}`},
    cache: 'no-store',
  })
  if (!res.ok) return false
  try {
    const pkg = (await res.json()) as {scripts?: Record<string, string>}
    return Boolean(pkg.scripts?.build)
  } catch {
    return false
  }
}
