import 'server-only'

import {type Customer, DRAFT_BRANCH, liveBranch} from './config'
import {
  GitHubError,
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
} from './github'
import {previewToken} from './preview'

/**
 * The customer's unpublished changes live on the `ai-draft` branch of their site's repository.
 * Every chat message that changes something adds one commit there; Publish merges it into the live branch.
 */

export type DraftStatus = {
  draftSha: string
  liveSha: string
  /** Number of unpublished changes (draft commits not in the live branch). */
  unpublished: number
  previewToken: string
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
    unpublished = diff.ahead_by
    // Nothing unpublished, but the live site moved on (e.g. the developer pushed): follow it.
    if (diff.ahead_by === 0 && diff.behind_by > 0) {
      await moveBranch(c.repo, DRAFT_BRANCH, liveSha, true)
      draftSha = liveSha
    }
  }
  return {draftSha, liveSha, unpublished, previewToken: previewToken(c.id, draftSha)}
}

/** Steps back one unpublished change. */
export async function undo(c: Customer): Promise<DraftStatus> {
  const status = await draftStatus(c)
  if (status.unpublished === 0) return status
  const head = await getCommit(c.repo, status.draftSha)
  const parent = head.parents[0]?.sha
  if (parent) await moveBranch(c.repo, DRAFT_BRANCH, parent, true)
  return draftStatus(c)
}

/** Throws away all unpublished changes. */
export async function discard(c: Customer): Promise<DraftStatus> {
  const status = await draftStatus(c)
  if (status.unpublished > 0) await moveBranch(c.repo, DRAFT_BRANCH, status.liveSha, true)
  return draftStatus(c)
}

/** Puts the draft live: fast-forward when possible, otherwise a merge commit. */
export async function publish(c: Customer): Promise<DraftStatus & {published: boolean}> {
  const status = await draftStatus(c)
  if (status.unpublished === 0) return {...status, published: false}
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
      .filter((v, i) => i === 0 || !v.title.startsWith('Upload image '))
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
  const folder = files.some((f) => f.path.startsWith('assets/')) ? 'assets/uploads' : 'images/uploads'
  const path = `${folder}/${base}-${Date.now().toString(36)}.${ext}`
  const commit = await commitFiles(c.repo, status.draftSha, new Map([[path, data]]), `Upload image ${path}`)
  await moveBranch(c.repo, DRAFT_BRANCH, commit)
  return {path: `/${path}`, status: await draftStatus(c)}
}
