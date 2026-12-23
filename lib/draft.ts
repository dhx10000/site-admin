import 'server-only'

import {type Customer, DRAFT_BRANCH, liveBranch} from './config'
import {
  GitHubError,
  branchPreviewUrl,
  commitFiles,
  commitTree,
  compare,
  createBranch,
  getBranchSha,
  getCommit,
  getFiles,
  listCommits,
  merge,
  moveBranch,
  vercelBuild,
} from './github'
import {previewToken} from './preview'

/**
 * The customer's unpublished changes live on the `ai-draft` branch of their site's repository.
 * Every chat message that changes something adds one commit there; Publish merges it into the live branch.
 */

/**
 * Built sites only: where the preview stands.
 * - live: no unpublished changes, the preview shows the live site;
 * - building: Vercel is building the draft (about a minute);
 * - ready: the draft's preview can be shown, and published;
 * - failed: Vercel could not build the draft;
 * - unknown: Vercel has not reported on the draft (not connected, or the change was skipped).
 */
export type Build = {
  state: 'live' | 'building' | 'ready' | 'failed' | 'unknown'
  /** What the preview pane shows (with the preview pass, if any), or null. */
  frameUrl: string | null
}

export type DraftStatus = {
  draftSha: string
  liveSha: string
  /** Number of unpublished changes (draft commits not in the live branch). */
  unpublished: number
  previewToken: string
  build?: Build
}

/**
 * Built sites never move the draft back to an older version: Vercel would not build that version again,
 * and its draft preview would keep showing the undone change. Undo and Discard add a new version instead,
 * marked with these words; the steps still in effect are worked out from the draft's history.
 */
const UNDO = 'Editor: undo the last change'
const DISCARD = 'Editor: discard all unpublished changes'
const isBuilt = (c: Customer) => c.siteKind === 'built'

type Steps = {liveTree: string; trees: string[]}

/** The versions still in effect on the draft of a built site, oldest first; trees[0] is the live site. */
async function steps(c: Customer, liveSha: string, known?: Awaited<ReturnType<typeof compare>>): Promise<Steps> {
  const live = await getCommit(c.repo, liveSha)
  const trees = [live.tree.sha]
  const diff = known ?? (await compare(c.repo, liveSha, DRAFT_BRANCH))
  for (const commit of diff.commits) {
    const message = commit.commit.message
    if (message.startsWith(UNDO)) {
      if (trees.length > 1) trees.pop()
    } else if (message.startsWith(DISCARD)) {
      trees.length = 1
    } else {
      trees.push(commit.commit.tree.sha)
    }
  }
  // Steps that changed nothing (e.g. back to what is live) don't count.
  while (trees.length > 1 && trees.at(-1) === trees[0]) trees.splice(1)
  return {liveTree: live.tree.sha, trees}
}

/** Adds a version with `tree` on top of the draft (built sites), unless the draft already looks like that. */
async function addVersion(c: Customer, draftSha: string, tree: string, message: string) {
  const head = await getCommit(c.repo, draftSha)
  if (head.tree.sha === tree && !message.startsWith(DISCARD)) return
  const sha = await commitTree(c.repo, draftSha, tree, message)
  await moveBranch(c.repo, DRAFT_BRANCH, sha)
}

const BUILD_WAIT_MS = 15 * 60 * 1000

async function draftBuild(c: Customer, draftSha: string): Promise<Build> {
  let vercel
  try {
    vercel = await vercelBuild(c.repo, draftSha)
  } catch (error) {
    if (error instanceof GitHubError && (error.status === 403 || error.status === 404))
      throw new Error('github-statuses')
    throw error
  }
  let state: Build['state']
  if (!vercel) {
    const commit = await getCommit(c.repo, draftSha)
    state = Date.now() - Date.parse(commit.committer.date) > BUILD_WAIT_MS ? 'unknown' : 'building'
  } else {
    state = vercel.state === 'success' ? 'ready' : vercel.state === 'pending' ? 'building' : 'failed'
  }
  const base =
    c.previewUrl ||
    (vercel?.team && vercel.project ? branchPreviewUrl(vercel.team, vercel.project, DRAFT_BRANCH) : null)
  if (state !== 'ready' || !base) return {state: base || state !== 'ready' ? state : 'unknown', frameUrl: null}
  const url = new URL(base)
  if (c.vercelBypass) {
    url.searchParams.set('x-vercel-protection-bypass', c.vercelBypass)
    // Lets the pass work inside the editor's preview frame (a cookie with SameSite=None).
    url.searchParams.set('x-vercel-set-bypass-cookie', 'samesitenone')
  }
  url.searchParams.set('editor-version', draftSha.slice(0, 7))
  return {state, frameUrl: url.toString()}
}

export async function draftStatus(c: Customer): Promise<DraftStatus> {
  const live = liveBranch(c)
  const liveSha = await getBranchSha(c.repo, live)
  if (!liveSha) throw new Error(`Branch ${live} not found in ${c.repo}`)

  let draftSha = await getBranchSha(c.repo, DRAFT_BRANCH)
  if (!draftSha) {
    await createBranch(c.repo, DRAFT_BRANCH, liveSha)
    draftSha = liveSha
  }

  let unpublished = 0
  if (draftSha !== liveSha) {
    const diff = await compare(c.repo, live, DRAFT_BRANCH)
    unpublished = isBuilt(c) ? (await steps(c, liveSha, diff)).trees.length - 1 : diff.ahead_by
    // Nothing unpublished, but the live site moved on (e.g. the developer pushed): follow it.
    if (unpublished === 0 && diff.behind_by > 0) {
      await moveBranch(c.repo, DRAFT_BRANCH, liveSha, true)
      draftSha = liveSha
    }
  }
  const status: DraftStatus = {draftSha, liveSha, unpublished, previewToken: previewToken(c.id, draftSha)}
  if (isBuilt(c)) {
    status.build = unpublished === 0 ? {state: 'live', frameUrl: c.liveUrl ?? null} : await draftBuild(c, draftSha)
  }
  return status
}

/** Steps back one unpublished change. */
export async function undo(c: Customer): Promise<DraftStatus> {
  const status = await draftStatus(c)
  if (status.unpublished === 0) return status
  if (isBuilt(c)) {
    const {trees} = await steps(c, status.liveSha)
    await addVersion(c, status.draftSha, trees[trees.length - 2], UNDO)
    return draftStatus(c)
  }
  const head = await getCommit(c.repo, status.draftSha)
  const parent = head.parents[0]?.sha
  if (parent) await moveBranch(c.repo, DRAFT_BRANCH, parent, true)
  return draftStatus(c)
}

/** Throws away all unpublished changes. */
export async function discard(c: Customer): Promise<DraftStatus> {
  const status = await draftStatus(c)
  if (status.unpublished > 0) {
    if (isBuilt(c)) {
      const {liveTree} = await steps(c, status.liveSha)
      await addVersion(c, status.draftSha, liveTree, DISCARD)
    } else {
      await moveBranch(c.repo, DRAFT_BRANCH, status.liveSha, true)
    }
  }
  return draftStatus(c)
}

/** Puts the draft live: fast-forward when possible, otherwise a merge commit. */
export async function publish(c: Customer): Promise<DraftStatus & {published: boolean}> {
  const status = await draftStatus(c)
  if (status.unpublished === 0) return {...status, published: false}
  // A built site goes live only once Vercel has built the draft without errors.
  if (status.build && status.build.state !== 'ready') {
    throw new Error(status.build.state === 'failed' ? 'build-failed' : 'build-not-ready')
  }
  const live = liveBranch(c)
  try {
    await moveBranch(c.repo, live, status.draftSha)
  } catch (error) {
    if (!(error instanceof GitHubError) || error.status !== 422) throw error
    // The live branch has commits the draft doesn't (someone pushed meanwhile): merge instead.
    const mergeSha = await merge(c.repo, live, DRAFT_BRANCH, 'Publish changes from the site editor')
    if (mergeSha) await moveBranch(c.repo, DRAFT_BRANCH, mergeSha)
  }
  return {...(await draftStatus(c)), published: true}
}

/** Versions that were live, newest first (the commits of the live branch). */
export async function history(c: Customer) {
  const commits = await listCommits(c.repo, liveBranch(c))
  return (
    commits
      .map((commit) => ({sha: commit.sha, date: commit.date, title: commit.message.split('\n')[0]}))
      // An image upload is a step before the change that uses it, not a version the owner chose.
      .filter((v, i) => i === 0 || !/^(Upload image |Editor: )/.test(v.title))
  )
}

/** Puts an earlier version on the draft, as a new change the owner can preview, publish or undo. */
export async function restore(c: Customer, sha: string): Promise<DraftStatus> {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('bad-version')
  const known = await history(c)
  const version = known.find((v) => v.sha === sha)
  if (!version) throw new Error('bad-version')
  const status = await draftStatus(c)
  const target = await getCommit(c.repo, sha)
  const head = await getCommit(c.repo, status.draftSha)
  if (head.tree.sha !== target.tree.sha) {
    const day = version.date.slice(0, 10)
    const commit = await commitTree(
      c.repo,
      status.draftSha,
      target.tree.sha,
      `Restore the version from ${day}: ${version.title}`,
    )
    await moveBranch(c.repo, DRAFT_BRANCH, commit)
  }
  return draftStatus(c)
}

const IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
}
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024

/** Saves an uploaded image on the draft (assets/uploads/… or images/uploads/…) and returns its site path. */
export async function uploadImage(c: Customer, name: string, type: string, data: Buffer) {
  const ext = IMAGE_TYPES[type]
  if (!ext) throw new Error('bad-image-type')
  if (data.length > MAX_IMAGE_BYTES) throw new Error('image-too-large')
  // An SVG can carry code that would run on the live site: refuse those instead of trying to clean them.
  if (ext === 'svg' && /<script|<foreignObject|\son\w+\s*=|javascript:|<!ENTITY/i.test(data.toString('utf8'))) {
    throw new Error('bad-image-type')
  }
  const base =
    name
      .replace(/\.[^.]+$/, '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'image'
  // Next to the site's own images: assets/ if it has that folder, else images/.
  const status = await draftStatus(c)
  const files = await getFiles(c.repo, status.draftSha)
  // A built site serves its public/ folder at the root; plain sites keep images in assets/ or images/.
  const inPublic = isBuilt(c) && files.some((f) => f.path.startsWith('public/'))
  const folder = inPublic
    ? 'public/uploads'
    : files.some((f) => f.path.startsWith('assets/'))
      ? 'assets/uploads'
      : 'images/uploads'
  const path = `${folder}/${base}-${Date.now().toString(36)}.${ext}`
  const commit = await commitFiles(c.repo, status.draftSha, new Map([[path, data]]), `Upload image ${path}`)
  await moveBranch(c.repo, DRAFT_BRANCH, commit)
  // `path`: where the site shows it; `file`: where it is saved in the repository.
  return {path: inPublic ? `/${path.slice('public/'.length)}` : `/${path}`, file: path, status: await draftStatus(c)}
}
