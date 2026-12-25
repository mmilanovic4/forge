import "server-only";

import { APIError } from "better-auth/api";

import { organizationsEnabled } from "../app-config";
import { db } from "../db";

// What happens to organizations as accounts come and go. Called from the
// better-auth hooks in lib/auth.js, so nothing here may import lib/session.js
// (which imports lib/auth.js) — queries that need the caller's session live in
// ./queries.js instead.

/**
 * The organization a new session should start in: the one the user last had
 * active, as long as they still belong to it, otherwise the one they joined
 * first. `null` when they belong to none — the workspace layout then sends
 * them to onboarding.
 */
export async function defaultOrganizationId(userId) {
  const [memberships, lastSession] = await Promise.all([
    db.member.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { organizationId: true },
    }),
    db.session.findFirst({
      where: { userId, activeOrganizationId: { not: null } },
      orderBy: { updatedAt: "desc" },
      select: { activeOrganizationId: true },
    }),
  ]);

  const ids = memberships.map((m) => m.organizationId);
  const last = lastSession?.activeOrganizationId;

  return ids.includes(last) ? last : (ids[0] ?? null);
}

// better-auth stores several roles as a comma-separated string.
const OWNER_ROLE = { contains: "owner" };

// Organizations the user owns, with everyone else in them.
const ownedOrganizations = (userId, client) =>
  client.member.findMany({
    where: { userId, role: OWNER_ROLE },
    select: {
      organization: {
        select: {
          id: true,
          name: true,
          members: {
            where: { userId: { not: userId } },
            select: { role: true },
          },
        },
      },
    },
  });

/**
 * Refuses to delete a user who is the last owner of an organization that
 * still has other members — it would be left with nobody able to manage it.
 *
 * On its own this is only an early answer: ownership can change right after.
 * releaseOrganizations repeats it in the transaction that deletes the account.
 */
export async function assertNoOrphanedOrganizations(userId, client = db) {
  if (!organizationsEnabled) return;

  const blocking = (await ownedOrganizations(userId, client)).filter(
    ({ organization: { members } }) =>
      members.length > 0 && !members.some((m) => m.role.includes("owner")),
  );

  if (blocking.length) {
    const names = blocking.map(({ organization }) => organization.name);
    throw new APIError("BAD_REQUEST", {
      message: `Make someone else an owner of ${names.join(", ")} before deleting this account.`,
    });
  }
}

/**
 * Takes a user out of their organizations, in the transaction (`tx`) that
 * deletes them: refuses as above, and deletes the organizations they are alone
 * in.
 *
 * Joining, leaving and changing roles all need the organization row, so with
 * those rows locked nobody's membership can change until `tx` ends. All of the
 * user's organizations, not just the owned ones: they may have become an owner
 * a moment ago.
 */
export async function releaseOrganizations(userId, tx) {
  if (!organizationsEnabled) return;

  await tx.$queryRaw`
    SELECT id FROM organization
    WHERE id IN (SELECT "organizationId" FROM member WHERE "userId" = ${userId})
    ORDER BY id
    FOR UPDATE`;

  await assertNoOrphanedOrganizations(userId, tx);

  const solo = (await ownedOrganizations(userId, tx))
    .filter(({ organization: { members } }) => members.length === 0)
    .map(({ organization }) => organization.id);

  await tx.organization.deleteMany({ where: { id: { in: solo } } });
}

/**
 * Runs `write`, which updates or deletes the member `where` points at, and
 * undoes it if that took away the organization's last owner.
 *
 * better-auth checks this as well, but reads first and writes later, so two
 * owners stepping down at once would both pass. Here the second one waits for
 * the organization row and then sees what the first one did.
 */
export const changeMember = (where, write) =>
  db.$transaction(async (tx) => {
    const member = await tx.member.findUnique({ where });
    if (!member) return write(tx);

    const { organizationId } = member;
    await tx.$queryRaw`
      SELECT id FROM organization WHERE id = ${organizationId} FOR UPDATE`;

    const countOwners = () =>
      tx.member.count({ where: { organizationId, role: OWNER_ROLE } });

    const before = await countOwners();
    const result = await write(tx);

    if (before > 0 && (await countOwners()) === 0) {
      throw new APIError("BAD_REQUEST", {
        message: "Make someone else an owner of this organization first.",
      });
    }
    return result;
  });
