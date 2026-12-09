import 'server-only'

import {type Customer, DRAFT_BRANCH, liveBranch} from './config'
import {GitHubError, compare, createBranch, getBranchSha, getCommit, merge, moveBranch} from './github'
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
