import { headers } from "next/headers";
import Link from "next/link";

import { ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { organizationsEnabled } from "@/lib/app-config";
import { auth } from "@/lib/auth";
import { activeProviders, emailEnabled } from "@/lib/auth-config";
import { requireSession } from "@/lib/session";
import { isAdmin, isNewAccount } from "@/lib/user";

import { SecurityChecklist } from "./security-checklist";
import { StatCards } from "./stat-cards";

export const metadata = {
  title: "Dashboard",
};

export default async function Dashboard() {
  // The layout's guard doesn't stop this page from rendering alongside it, so
  // a signed-out visitor must be sent away here, before the calls below throw.
  const session = await requireSession();
  const hdrs = await headers();

  const [accounts, passkeys] = await Promise.all([
    auth.api.listUserAccounts({ headers: hdrs }),
    auth.api.listPasskeys({ headers: hdrs }),
  ]);

  const user = session.user;

  // An account linked to a provider that has since been switched off stays
  // stored, but can't be signed in with.
  const providerLabels = new Map(activeProviders.map((p) => [p.id, p.label]));
  const socialAccounts = accounts
    .filter((account) => providerLabels.has(account.providerId))
    .map((account) => ({
      id: account.providerId,
      label: providerLabels.get(account.providerId),
    }));
  const hasPassword = accounts.some(
    (account) => account.providerId === "credential",
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center">
        <div>
          <h1 className="text-2xl font-bold">
            {isNewAccount(user) ? "Welcome" : "Welcome back"}, {user.name}!
          </h1>
          <p className="text-muted-foreground">{user.email}</p>
        </div>
      </div>

      {(organizationsEnabled || isAdmin(user)) && <StatCards />}

      {isAdmin(user) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4" />
              Admin
            </CardTitle>
            <CardDescription>Manage users, roles, and bans.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/admin/users">Go to user management</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <SecurityChecklist
        email={user.email}
        emailEnabled={emailEnabled}
        emailVerified={user.emailVerified}
        twoFactorEnabled={user.twoFactorEnabled}
        hasPassword={hasPassword}
        passkeyCount={passkeys.length}
        socialAccounts={socialAccounts}
        hasSocialProviders={activeProviders.length > 0}
      />
    </div>
  );
}
