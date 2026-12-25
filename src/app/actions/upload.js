"use server";

import { db } from "@/lib/db";
import { publicMessage, UserError } from "@/lib/errors";
import { avatarPrefix, FILES_URL_PREFIX } from "@/lib/files";
import { getSession } from "@/lib/session";
import {
  IMAGE_TYPES,
  normalizeAvatar,
  removeAvatarFile,
  uploadFile,
} from "@/lib/upload";

// Points the user at another avatar and returns the one it replaces. The row
// stays locked in between, so of any number of overlapping calls each gets the
// value the previous one left: every replaced file is handed to exactly one of
// them to delete, and never the current one. better-auth's updateUser doesn't
// tell what it replaced, and the session only knows what was there before.
const swapAvatar = (userId, sessionId, image) =>
  db.$transaction(async (tx) => {
    const [current] = await tx.$queryRaw`
      SELECT image FROM "user" WHERE id = ${userId} FOR UPDATE`;
    // Lock in user-then-session order, as in account deletion. A revocation
    // during processing must be visible before we persist the new image.
    const [session] = await tx.$queryRaw`
      SELECT "expiresAt" FROM "session"
      WHERE id = ${sessionId} AND "userId" = ${userId} FOR SHARE`;
    if (!session || session.expiresAt <= new Date()) {
      throw new UserError("Please sign in again to change your avatar.");
    }
    await tx.user.update({
      where: { id: userId },
      data: { image, updatedAt: new Date() },
    });
    return current.image;
  });

// Upload and swap in one step, so the avatar it replaces can be deleted — done
// from the client, the old object was simply left behind in the bucket.
export async function uploadAvatarAction(_, formData) {
  const session = await getSession();
  if (!session?.user) {
    return { error: "You must be signed in to upload." };
  }

  const userId = session.user.id;

  let url;
  try {
    const { key } = await uploadFile(formData.get("file"), {
      prefix: avatarPrefix(userId),
      allowedTypes: IMAGE_TYPES,
      maxSize: 5 * 1024 * 1024,
      transform: normalizeAvatar,
    });
    url = `${FILES_URL_PREFIX}${key}`;
  } catch (err) {
    return { error: publicMessage(err, "Upload failed.") };
  }

  let previous;
  try {
    previous = await swapAvatar(userId, session.session.id, url);
  } catch (err) {
    // Nothing points at the new file, so don't keep it.
    await removeAvatarFile(userId, url);
    return { error: publicMessage(err, "Could not update avatar.") };
  }

  await removeAvatarFile(userId, previous);
  return { url };
}

// Takes no argument on purpose: the only avatar a user may remove is their
// own current one, read from the database rather than trusted from the client.
export async function removeAvatarAction() {
  const session = await getSession();
  if (!session?.user) {
    return { error: "You must be signed in to remove your avatar." };
  }

  const userId = session.user.id;

  let previous;
  try {
    previous = await swapAvatar(userId, session.session.id, null);
  } catch (err) {
    return { error: publicMessage(err, "Could not remove avatar.") };
  }

  await removeAvatarFile(userId, previous);
  return { ok: true };
}
