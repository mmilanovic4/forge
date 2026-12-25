"use client";

import Link from "next/link";

import { LogOut, Settings, Users } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAction } from "@/hooks/use-action";
import { authClient } from "@/lib/auth-client";
import { getInitials, isAdmin } from "@/lib/user";

// What belongs to the signed-in user: their account and, for admins, the
// management of everyone else's. Anything about an organization is in the
// organization switcher instead.
export function UserMenu({
  user: { name, firstName, lastName, email, image, role },
}) {
  const { pending, run } = useAction();

  const initials = getInitials({ firstName, lastName, name });

  const handleSignOut = () =>
    run("sign-out", () => authClient.signOut(), { redirectTo: "/login" });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* A real button, so the menu opens from the keyboard too. */}
        <button
          type="button"
          aria-label="Account menu"
          className="focus-visible:ring-ring/50 cursor-pointer rounded-full outline-none focus-visible:ring-[3px]"
        >
          <Avatar>
            {image && <AvatarImage src={image} alt="" />}
            <AvatarFallback className="text-xs">{initials}</AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <div className="px-2 py-1.5">
          <p className="text-sm font-medium">{name}</p>
          <p className="text-muted-foreground text-xs">{email}</p>
        </div>
        <DropdownMenuItem asChild className="cursor-pointer">
          <Link href="/settings/profile">
            <Settings className="mr-2 h-4 w-4" />
            Settings
          </Link>
        </DropdownMenuItem>
        {isAdmin({ role }) && (
          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href="/admin/users">
              <Users className="mr-2 h-4 w-4" />
              Users
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="cursor-pointer"
          disabled={pending !== null}
          onClick={handleSignOut}
        >
          <LogOut className="mr-2 h-4 w-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
