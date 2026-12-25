import { Suspense } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { organizationsEnabled } from "@/lib/app-config";
import { listUsers } from "@/lib/data-helper";
import { requireAdmin } from "@/lib/session";
import { getInitials, isAdmin } from "@/lib/user";

import { SearchInput } from "./search-input";
import { UserActions } from "./user-actions";

const LIMIT_OPTIONS = [10, 20, 50];
const DEFAULT_LIMIT = 10;
// Fits a 32-bit int, the narrowest type the offset could be bound as.
const MAX_OFFSET = 2 ** 31 - 1;

function buildUrl(query, page, limit, search) {
  const params = new URLSearchParams();
  // Carry over params we don't own (future sort, filters, …). Repeated keys
  // are kept repeated — that's how a multi-select filter would encode itself.
  for (const [key, value] of Object.entries(query)) {
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v !== undefined) params.append(key, v);
    }
  }
  // set() after append() collapses any duplicates of the keys we do own.
  params.set("page", String(page));
  params.set("limit", String(limit));
  if (search) params.set("search", search);
  else params.delete("search");
  return `/admin/users?${params.toString()}`;
}

function getPageNumbers(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "...", total];
  if (current >= total - 3)
    return [1, "...", total - 4, total - 3, total - 2, total - 1, total];
  return [1, "...", current - 1, current, current + 1, "...", total];
}

function Highlight({ text, query }) {
  if (!text || !query) return text;
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index === -1) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="rounded-sm bg-yellow-200 px-0 dark:bg-yellow-800">
        {text.slice(index, index + query.length)}
      </mark>
      {text.slice(index + query.length)}
    </>
  );
}

// The first organization by name, the rest as a count: the column is there to
// tell accounts apart at a glance, not to list every membership.
function OrganizationNames({ organizations }) {
  if (organizations.length === 0) return "—";
  const [first, ...rest] = organizations;
  return (
    <span title={organizations.map((org) => org.name).join(", ")}>
      {first.name}
      {rest.length > 0 && ` +${rest.length}`}
    </span>
  );
}

async function UsersTable({ query, page, limit, search }) {
  const [session, firstTry] = await Promise.all([
    requireAdmin(),
    listUsers({ search, limit, offset: (page - 1) * limit }),
  ]);

  const columns = organizationsEnabled ? 7 : 6;
  const currentUserId = session.user.id;

  const total = firstTry?.total ?? 0;
  const totalPages = Math.ceil(total / limit);
  const safePage = Math.min(page, totalPages || 1);
  const skip = (safePage - 1) * limit;

  // The total is only known once the query ran, so a page past the end (a
  // stale link, accounts deleted since) costs a second query for the last one.
  const usersData =
    safePage === page
      ? firstTry
      : await listUsers({ search, limit, offset: skip });

  const users = usersData?.users ?? [];
  const pageNumbers = getPageNumbers(safePage, totalPages);

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>User</TableHead>
            <TableHead>Email</TableHead>
            {organizationsEnabled && <TableHead>Organizations</TableHead>}
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Joined</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={columns}
                className="text-muted-foreground py-8 text-center"
              >
                No users found.
              </TableCell>
            </TableRow>
          ) : (
            users.map((user) => {
              const initials = getInitials(user);
              return (
                <TableRow key={user.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar className="h-8 w-8">
                        {user.image && (
                          <AvatarImage src={user.image} alt={initials} />
                        )}
                        <AvatarFallback className="text-xs">
                          {initials}
                        </AvatarFallback>
                      </Avatar>
                      <span className="font-medium">
                        <Highlight text={user.name} query={search} />
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {user.email}
                  </TableCell>
                  {organizationsEnabled && (
                    <TableCell className="text-muted-foreground max-w-48 truncate">
                      <OrganizationNames organizations={user.organizations} />
                    </TableCell>
                  )}
                  <TableCell>
                    <Badge variant={isAdmin(user) ? "default" : "secondary"}>
                      {user.role ?? "user"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={user.banned ? "destructive" : "outline"}>
                      {user.banned ? "Banned" : "Active"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {new Date(user.createdAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </TableCell>
                  <TableCell>
                    <UserActions user={user} currentUserId={currentUserId} />
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>

      {totalPages > 1 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-sm">
            {skip + 1}–{Math.min(skip + limit, total)} of {total} users
          </p>
          <Pagination className="w-auto">
            <PaginationContent className="flex-wrap justify-center">
              <PaginationItem>
                <PaginationPrevious
                  href={buildUrl(query, safePage - 1, limit, search)}
                  aria-disabled={safePage === 1}
                  className={
                    safePage === 1 ? "pointer-events-none opacity-50" : ""
                  }
                />
              </PaginationItem>
              {pageNumbers.map((n, i) =>
                n === "..." ? (
                  <PaginationItem key={`ellipsis-${i}`}>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : (
                  <PaginationItem key={n}>
                    <PaginationLink
                      href={buildUrl(query, n, limit, search)}
                      isActive={n === safePage}
                    >
                      {n}
                    </PaginationLink>
                  </PaginationItem>
                ),
              )}
              <PaginationItem>
                <PaginationNext
                  href={buildUrl(query, safePage + 1, limit, search)}
                  aria-disabled={safePage === totalPages}
                  className={
                    safePage === totalPages
                      ? "pointer-events-none opacity-50"
                      : ""
                  }
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      )}
    </>
  );
}

function UsersTableSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      <div className="bg-muted/60 h-9 w-full animate-pulse rounded-md" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="bg-muted/40 h-8 w-8 shrink-0 animate-pulse rounded-full" />
          <div className="bg-muted/40 h-4 flex-1 animate-pulse rounded" />
        </div>
      ))}
    </div>
  );
}

// Metadata resolves apart from the page, so a static title would still name
// the 404 a non-admin gets — telling them the route exists after all.
export async function generateMetadata() {
  await requireAdmin();

  return { title: "Users" };
}

export default async function Users({ searchParams }) {
  // Before anything renders: the table's own check runs inside the Suspense
  // boundary, after the shell has already been sent.
  await requireAdmin();

  const query = await searchParams;
  const { page: pageParam, limit: limitParam, search: searchParam } = query;

  const limit = LIMIT_OPTIONS.includes(Number(limitParam))
    ? Number(limitParam)
    : DEFAULT_LIMIT;
  // Both reach the query as-is, so anything a hand-edited URL can produce — a
  // fraction, Infinity, a repeated key arriving as an array — falls back here.
  // The offset is capped too, since the first query runs before the total is
  // known; any page past the end lands on the last one anyway.
  const pageNumber = Number(pageParam);
  const page = Math.min(
    Number.isSafeInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1,
    Math.floor(MAX_OFFSET / limit) + 1,
  );
  const search = typeof searchParam === "string" ? searchParam : "";

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      {/* Rendered outside the boundary so the shell — and the search box the
          user is typing into — flushes without waiting on the query. */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <SearchInput defaultValue={search} limit={limit} />
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <span>Rows per page</span>
            <div className="flex gap-1">
              {LIMIT_OPTIONS.map((opt) => (
                <PaginationLink
                  key={opt}
                  href={buildUrl(query, 1, opt, search)}
                  isActive={opt === limit}
                  size="sm"
                  replace
                >
                  {opt}
                </PaginationLink>
              ))}
            </div>
          </div>
        </div>
      </div>

      <Suspense fallback={<UsersTableSkeleton />}>
        <UsersTable query={query} page={page} limit={limit} search={search} />
      </Suspense>
    </div>
  );
}
