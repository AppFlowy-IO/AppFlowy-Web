/** Deletes something for everybody. What somebody else or another tab has deleted before is gone as well. */
import { presentationMessage } from './presentation-errors';
import { deleteArtifact, deleteDeckVersion, PresentationAPIError, readArtifact } from './server-client';

import type { PresentationScope, VersionedId } from './server-contract';

type WorkspaceScope = Pick<PresentationScope, 'workspaceId'>;

/** What the server's codes mean for the thing that is deleted. For a source, they mean something else. */
const PROBLEMS = {
  slides: { inUse: 'slidesInUse', access: 'slidesAccess' },
  // Only a server from before refuses to delete a template that slides use.
  template: { inUse: 'templateInUse', access: 'templateAccess' },
} as const;

/** The server does not have it any more. For a template that was deleted, it can say so. */
export function isGone(error: unknown): error is PresentationAPIError {
  return error instanceof PresentationAPIError && ['RESOURCE_NOT_FOUND', 'TEMPLATE_DELETED'].includes(error.code);
}

async function unlessGone(deletion: Promise<unknown>): Promise<void> {
  try {
    await deletion;
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

/** Deletes one version of a deck. */
export function deleteSlides(scope: WorkspaceScope, version: VersionedId): Promise<void> {
  return unlessGone(deleteDeckVersion(scope, version));
}

/** Deletes a template with all of its versions. `version` is the one that is known here. */
export function deleteTemplate(scope: WorkspaceScope, { id, version }: VersionedId): Promise<void> {
  return unlessGone(
    deleteArtifact(scope, id, version).catch(async (error: unknown) => {
      if (!(error instanceof PresentationAPIError) || error.status !== 409 || error.code === 'ARTIFACT_IN_USE') throw error;
      // Somebody changed it meanwhile. The answer was about the template and not about one version of it.
      const present = await readArtifact(scope, id);

      await deleteArtifact(scope, id, present.version);
    })
  );
}

/**
 * Tells whether a request was refused because the template in it is deleted. A server that only says that something is
 * missing can also mean the page, so the template is read then.
 */
export async function templateWasDeleted(scope: WorkspaceScope, error: unknown, template?: VersionedId | null): Promise<boolean> {
  if (!template || !isGone(error)) return false;
  return error.code === 'TEMPLATE_DELETED' || readArtifact(scope, template.id).then(() => false, isGone);
}

/** Why it could not be deleted, for the reader. */
export function deletionProblem(error: unknown, of: keyof typeof PROBLEMS): string {
  if (error instanceof PresentationAPIError && error.code === 'ARTIFACT_IN_USE') return presentationMessage(PROBLEMS[of].inUse);
  if (error instanceof PresentationAPIError && error.status === 403) return presentationMessage(PROBLEMS[of].access);
  return error instanceof Error ? error.message : presentationMessage('general');
}
