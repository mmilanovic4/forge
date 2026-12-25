import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins/admin";
import { emailOTP } from "better-auth/plugins/email-otp";
import { magicLink } from "better-auth/plugins/magic-link";
import { twoFactor } from "better-auth/plugins/two-factor";

import {
  authMethod,
  cookiePrefix,
  MIN_PASSWORD_LENGTH,
  organizationsEnabled,
  passwordLogin,
} from "./app-config";
import { activeProviders, emailEnabled } from "./auth-config";
import { db } from "./db";
import { queueEmail } from "./email";
import {
  deleteAccountEmailTpl,
  loginCodeEmailTpl,
  magicLinkEmailTpl,
  resetPasswordEmailTpl,
  verifyEmailTpl,
} from "./email-templates";
import { logger } from "./logger";
import {
  assertNoOrphanedOrganizations,
  changeMember,
  defaultOrganizationId,
  releaseOrganizations,
} from "./organization/lifecycle";
import { organizationPlugin } from "./organization/plugin";
import { isAdmin } from "./user";

// firstName is optional (GitHub never sends one), so fall back to the first
// word of the name the provider did give us before dropping the greeting.
const greetingName = (user) => user.firstName || user.name?.split(" ")[0];

const socialProviders = Object.fromEntries(
  activeProviders.map(({ id, clientId, clientSecret, mapProfileToUser }) => [
    id,
    { clientId, clientSecret, mapProfileToUser, disableImplicitSignUp: true },
  ]),
);

// Comma-separated IPs or CIDR ranges of the reverse proxies in front of the
// app. Without them only a single-valued X-Forwarded-For is believed; with
// them the chain is walked back to the first address that isn't a proxy.
const trustedProxies = (process.env.TRUSTED_PROXIES ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter(Boolean);

// Seconds. The email says "1 hour" — keep the two in step.
const DELETE_ACCOUNT_LINK_TTL = 60 * 60;

// Who (other than `exceptId`) can still administer the app: 2 when an admin has
// a way to sign in, 1 when admins are left by role only, 0 when there are none.
// Reads `role` the way isAdmin does.
async function adminLevel(client, exceptId = "") {
  // SMTP supplies OTP or magic links in passwordless modes. In password
  // mode a reset can create a missing credential. Discord's placeholder
  // addresses have no mailbox. Actual delivery and provider uptime vary.
  const providers = activeProviders.map(({ id }) => id).join(",");
  const [{ level }] = await client.$queryRaw`
    SELECT COALESCE(MAX(CASE WHEN (
          (${emailEnabled} AND u.email NOT LIKE '%@discord.placeholder')
          OR EXISTS (SELECT 1 FROM passkey WHERE "userId" = u.id)
          OR EXISTS (
            SELECT 1 FROM account WHERE "userId" = u.id
              AND (
                (${passwordLogin} AND "providerId" = 'credential' AND password <> ''
                  AND (${!emailEnabled} OR u."emailVerified"))
                OR "providerId" = ANY (string_to_array(${providers}, ','))
              )
          )
    ) THEN 2 ELSE 1 END), 0)::int AS level
    FROM "user" u
    WHERE 'admin' = ANY (string_to_array(role, ','))
      AND (banned IS NOT TRUE OR "banExpires" < (clock_timestamp() AT TIME ZONE 'UTC'))
      AND id <> ${exceptId}`;
  return level;
}

const lastAdminError = () =>
  new APIError("BAD_REQUEST", {
    message: "Make someone else an admin first. The app needs at least one.",
  });

// Runs `write` in a transaction and undoes it if it took away the last admin.
// One at a time, or two admins demoting each other would each still see the
// other one.
const keepAnAdmin = (write) =>
  db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('forge:admins'))`;

    const before = await adminLevel(tx);
    const result = await write(tx);

    if ((await adminLevel(tx)) < before) throw lastAdminError();
    return result;
  });

// better-auth decides whether a member or an account may be changed, then
// writes in a separate query. For the writes that can cost an organization its
// last owner or the app its last admin, that leaves room for another request
// in between, so they are checked again here, together with the write.
const authDb = db.$extends({
  query: {
    member: {
      update: ({ args }) =>
        changeMember(args.where, (tx) => tx.member.update(args)),
      delete: ({ args }) =>
        changeMember(args.where, (tx) => tx.member.delete(args)),
      // The first member of a new organization, whose account may be deleted
      // before it is added. The organization would stay behind, empty.
      async create({ args, query }) {
        try {
          return await query(args);
        } catch (err) {
          await db.organization.deleteMany({
            where: { id: args.data.organizationId, members: { none: {} } },
          });
          throw err;
        }
      },
    },
    user: {
      update: ({ args, query }) =>
        args.data.role === undefined &&
        args.data.email === undefined &&
        args.data.emailVerified === undefined &&
        !args.data.banned &&
        args.data.banExpires === undefined
          ? query(args)
          : keepAnAdmin((tx) => tx.user.update(args)),
    },
  },
});

const conditionalPlugins = [];

if (!emailEnabled && (authMethod === "otp" || authMethod === "magic-link")) {
  throw new Error(
    `AUTH_METHOD="${authMethod}" requires SMTP (SMTP_HOST + SMTP_FROM) to be configured.`,
  );
}

if (emailEnabled && authMethod === "otp") {
  conditionalPlugins.push(
    emailOTP({
      sendVerificationOTP({ email, otp }) {
        queueEmail({
          to: email,
          subject: "Your login code",
          html: loginCodeEmailTpl({ otp }),
        });
      },
    }),
  );
} else if (emailEnabled && authMethod === "magic-link") {
  conditionalPlugins.push(
    magicLink({
      sendMagicLink({ email, url }) {
        queueEmail({
          to: email,
          subject: "Your login link",
          html: magicLinkEmailTpl({ url }),
        });
      },
    }),
  );
}

if (organizationsEnabled) {
  conditionalPlugins.push(organizationPlugin());
}

export const auth = betterAuth({
  database: prismaAdapter(authDb, {
    provider: "postgresql",
  }),
  advanced: {
    cookiePrefix,
    ipAddress: trustedProxies.length ? { trustedProxies } : undefined,
  },
  // On in production only (better-auth's default). Counters live in the
  // database rather than in memory, so they hold across instances and
  // restarts — the `rateLimit` table in schema.prisma. better-auth already
  // limits sign-in, sign-up and its own email-sending endpoints; these are the
  // ones this app adds that send email too.
  rateLimit: {
    storage: "database",
    customRules: {
      "/delete-user": { window: 60, max: 3 },
      "/organization/invite-member": { window: 60, max: 10 },
    },
  },
  // Route better-auth's own warnings and errors through the app logger so they
  // share its format.
  logger: {
    log: (level, message, ...args) => {
      const [first, ...rest] = args;
      const context =
        first instanceof Error
          ? { err: first, ...(rest.length && { args: rest }) }
          : { ...(args.length && { args }) };
      logger[level](message, { source: "better-auth", ...context });
    },
  },
  databaseHooks: {
    session: organizationsEnabled
      ? {
          create: {
            // Sessions start without an active organization; pick one here so
            // every sign-in method lands in one without a round trip.
            before: async (session) => ({
              data: {
                ...session,
                activeOrganizationId: await defaultOrganizationId(
                  session.userId,
                ),
              },
            }),
          },
        }
      : undefined,
    user: {
      create: {
        // An avatar is only ever one of the user's own uploads (see the
        // /update-user check below), and a new account has none. Sign-up
        // accepts an `image` all the same, so drop it here — the one place
        // every way of creating a user passes through.
        //
        // A sign-up link carries only a `name`, in which the register page puts
        // a line break between the first and the last one. Any other `name` is
        // kept as it is, and so are names that came in fields of their own.
        before: (user, context) => {
          const parts =
            context?.path === "/magic-link/verify" &&
            !user.firstName &&
            !user.lastName
              ? user.name.split("\n").map((part) => part.trim())
              : [];
          const names = parts.length === 2 &&
            parts.every(Boolean) && {
              name: parts.join(" "),
              firstName: parts[0],
              lastName: parts[1],
            };
          return { data: { ...user, ...names, image: null } };
        },
      },
      delete: {
        // Covers self-deletion and the admin plugin's removeUser alike.
        //
        // Deletes the account here rather than leaving it to better-auth,
        // which removes sessions and accounts (password included) one by one
        // before the user: refusing at that point would strand someone who
        // can't sign in. In one transaction it is all or nothing, and
        // better-auth then finds nothing left to delete.
        before: async (user) => {
          const image = await keepAnAdmin(async (tx) => {
            // Locked, so they can't join an organization or change their
            // avatar in the meantime.
            const [current] = await tx.$queryRaw`
              SELECT image FROM "user" WHERE id = ${user.id} FOR UPDATE`;
            await releaseOrganizations(user.id, tx);
            await tx.user.deleteMany({ where: { id: user.id } });
            return current?.image;
          });

          // The storage client is loaded only here, so everything else
          // importing this file — proxy.js included — doesn't pull it in.
          const { removeAvatarFile } = await import("./upload");
          await removeAvatarFile(user.id, image);
        },
      },
      update: {
        // `name` is derived, never editable in the UI, so keep it in sync
        // whenever firstName/lastName move. Every write of a name goes through
        // better-auth (profile form, admin plugin, OAuth), so this is the one
        // place that sees them all.
        before: (data, context) => {
          if (data.firstName === undefined && data.lastName === undefined)
            return;
          // The hook only receives the changed fields, so fill the other half
          // from the session user when a caller updates just one of them.
          const current = context?.context?.session?.user;
          const firstName = data.firstName ?? current?.firstName;
          const lastName = data.lastName ?? current?.lastName;
          const name = [firstName, lastName].filter(Boolean).join(" ").trim();
          // `name` is non-null in the schema — never blank it out.
          if (!name) return;
          return { data: { ...data, name } };
        },
      },
    },
  },
  user: {
    additionalFields: {
      firstName: {
        type: "string",
        required: false,
      },
      lastName: {
        type: "string",
        required: false,
      },
    },
    // Code and link sign-ins create an account for any unknown address, and
    // with an empty name. Only the register page sends one, so requiring it
    // keeps signing in from ever creating an account — the same line
    // `requestSignUp` draws for social sign-in — and a deleted account from
    // quietly coming back on the next login.
    validateUserInfo: ({ user, source }) => {
      const passwordless =
        source.method === "email-otp" || source.method === "magic-link";
      if (source.action === "create-user" && passwordless && !user.name?.trim())
        return {
          // Reuses better-auth's own code, which /auth-error already explains.
          error: "signup_disabled",
          errorDescription:
            "No account found with this email. Please sign up first.",
        };
    },
    deleteUser: {
      enabled: true,
      // A session alone must not be enough to delete the account behind it.
      // With email, the request only sends a link and the account goes when
      // it is opened; without, the /delete-user check below asks for the
      // password instead.
      sendDeleteAccountVerification: emailEnabled
        ? ({ user, url }) => {
            queueEmail({
              to: user.email,
              subject: "Confirm deleting your account",
              html: deleteAccountEmailTpl({
                firstName: greetingName(user),
                url,
              }),
            });
          }
        : undefined,
      deleteTokenExpiresIn: DELETE_ACCOUNT_LINK_TTL,
      beforeDelete: (user) => assertNoOrphanedOrganizations(user.id),
    },
  },
  emailAndPassword: {
    // Gates only the sign-in and sign-up endpoints, so in code and link modes a
    // password left over from an earlier mode can't log anyone in, while
    // two-factor's password check keeps working for turning it off.
    enabled: passwordLogin,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    requireEmailVerification: emailEnabled,
    // Whoever prompted the reset may be the reason for it — a session they
    // already hold must not outlive the old password.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: emailEnabled
      ? ({ user, url }) => {
          queueEmail({
            to: user.email,
            subject: "Reset your password",
            html: resetPasswordEmailTpl({
              firstName: greetingName(user),
              url,
            }),
          });
        }
      : undefined,
  },
  account: {
    accountLinking: {
      enabled: false,
    },
  },
  emailVerification: emailEnabled
    ? {
        sendOnSignUp: true,
        autoSignInAfterVerification: true,
        sendVerificationEmail: ({ user, url }) => {
          queueEmail({
            to: user.email,
            subject: "Verify your email",
            html: verifyEmailTpl({ firstName: greetingName(user), url }),
          });
        },
      }
    : undefined,
  socialProviders,
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Only the avatar actions swap the image and clean up the displaced file.
      if (
        (ctx.path === "/update-user" &&
          Object.hasOwn(ctx.body ?? {}, "image")) ||
        (ctx.path === "/admin/update-user" &&
          Object.hasOwn(ctx.body?.data ?? {}, "image"))
      ) {
        throw new APIError("BAD_REQUEST", {
          message: "Use the avatar upload or removal action.",
        });
      }

      if (ctx.path === "/organization/delete") {
        // Give only this endpoint a real adapter transaction. The other
        // membership and account operations already own their transactions.
        // Lock the parent before better-auth starts deleting children, in
        // the same order as changeMember and releaseOrganizations.
        const transaction = (run) =>
          db.$transaction(async (tx) => {
            await tx.$queryRaw`
              SELECT id FROM organization WHERE id = ${ctx.body.organizationId} FOR UPDATE`;
            const adapter = prismaAdapter(tx, { provider: "postgresql" });
            return run(adapter(ctx.context.options));
          });
        return { context: { context: { adapter: { transaction } } } };
      }

      if (ctx.path === "/delete-user") {
        const session = await getSessionFromCtx(ctx);
        // Signed out: leave the 401 to the endpoint.
        if (session) {
          // The endpoint runs this too, but only once the emailed link is
          // opened — say so now rather than after sending it.
          await assertNoOrphanedOrganizations(session.user.id);
          if (
            isAdmin(session.user) &&
            (await adminLevel(db, session.user.id)) < 2
          ) {
            throw lastAdminError();
          }

          // No email to confirm through, so the password stands in for it.
          // Accounts without one (social, passkey) fall back to better-auth's
          // own rule: the session must be less than a day old.
          if (!emailEnabled && !ctx.body?.password && !ctx.body?.token) {
            const account =
              await ctx.context.internalAdapter.findCredentialAccount(
                session.user.id,
              );
            if (account?.password) {
              throw new APIError("BAD_REQUEST", {
                code: "PASSWORD_REQUIRED",
                message: "Enter your password to delete your account.",
              });
            }
          }
        }
      }

      // The admin plugin's removeUser has no beforeDelete of its own, so the
      // early ownership check runs here. Only for admins: anyone else is
      // rejected by the endpoint, and must not learn which organizations the
      // target owns from this error.
      if (
        organizationsEnabled &&
        ctx.path === "/admin/remove-user" &&
        ctx.body?.userId
      ) {
        const session = await getSessionFromCtx(ctx);
        if (!isAdmin(session?.user)) return;
        await assertNoOrphanedOrganizations(ctx.body.userId);
      }
    }),
  },
  plugins: [
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
    }),
    twoFactor({
      issuer: "forge",
    }),
    passkey({
      rpName: "forge",
      registration: {
        requireSession: true,
      },
      advanced: {
        // Defaults to "better-auth-passkey", which cookiePrefix would only
        // wrap, not replace.
        webAuthnChallengeCookie: "passkey_challenge",
      },
    }),
    ...conditionalPlugins,
    // Must stay last: forwards Set-Cookie from auth.api.* calls made inside
    // Server Actions, which otherwise silently drop the session cookie.
    nextCookies(),
  ],
});
