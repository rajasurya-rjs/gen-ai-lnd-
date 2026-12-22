import { dbCall } from "../core/db.js";
import { NotFoundError } from "../core/errors.js";
import { InterviewProfile } from "../models/InterviewProfile.js";

/**
 * Loads the saved profile that grounds every AI call. Missing -> 404 before
 * any model call; database failure -> 500 (also before any model call).
 */
export async function getProfileOrThrow(profileId) {
  const profile = await dbCall("find InterviewProfile", () => InterviewProfile.findById(profileId).lean());
  if (!profile) throw new NotFoundError(`Interview profile ${profileId} not found`);
  return profile;
}
