import { Router } from 'express';
import { getProfile, updateProfile, publicProfile, ProfilePatchSchema, ProfileTooLarge } from '../memory/profile.js';

/**
 * The user's own profile: who they are, as they told it.
 *
 * PATCH is partial — an absent key is left alone, '' or null clears a field. Everything the
 * person sets here is recorded as source 'user', which the memory extractor is never allowed
 * to overwrite.
 */
export const profileRouter = Router();

profileRouter.get('/profile', async (req, res) => {
  res.json(publicProfile(await getProfile(req.user!.id)));
});

profileRouter.patch('/profile', async (req, res) => {
  const p = ProfilePatchSchema.safeParse(req.body ?? {});
  if (!p.success) {
    const issue = p.error.issues[0];
    res.status(400).json({
      error: `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'bad request'}`,
      code: 'bad_profile',
    });
    return;
  }
  try {
    res.json(publicProfile(await updateProfile(req.user!.id, p.data, 'user')));
  } catch (e) {
    if (e instanceof ProfileTooLarge) {
      res.status(400).json({ error: e.message, code: 'bad_profile' });
      return;
    }
    throw e;
  }
});
