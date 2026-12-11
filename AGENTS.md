# AGENTS.md — Project rules

These rules come from the concerns doc (`docs/CONCERNS.md`) and lessons captured during the browser QA pass. Future agents and contributors must follow them.

## Repo skills

Read [the architecture guide](ARCHITECTURE.md) before changing a feature boundary. Load the matching skill below, or read it directly. When a change moves an entry point, alters a rule, or replaces a test that a guide references, update the guide in the same change.

| Skill | Load when |
| --- | --- |
| [Publishing](.agents/skills/weaseln-publishing/SKILL.md) | Posts, drafts, the composer, covers, customization, or Markdown |
| [Identity and portfolio](.agents/skills/weaseln-identity-portfolio/SKILL.md) | Sign-in, profiles, experience, showcases, or resumes |
| [Organizations](.agents/skills/weaseln-organizations/SKILL.md) | Organization settings, publishing, membership, or roles |
| [MCP and OAuth](.agents/skills/weaseln-mcp-oauth/SKILL.md) | Agent tools, registered clients, consent, tokens, or scopes |
| [Data and migrations](.agents/skills/weaseln-data-migrations/SKILL.md) | Database schema, migrations, seed data, or search artifacts |

## Pre-completion checklist

Before declaring work done, run **both** of the following and confirm exit 0:

- `npx eslint .` — catches React 19 strict-rule violations, unused vars, accessibility regressions, etc.
- `npx tsc --noEmit` — catches type errors that `eslint` does not see.

Running only one is **not** sufficient. The 26 pre-existing lint errors in `Tiptap.tsx` (see `docs/CONCERNS.md` Group D) accumulated precisely because prior PRs ran only `tsc` and skipped eslint. Do not repeat that mistake.

## Authentication

- **Auth library:** Auth.js v5 (`next-auth@5.0.0-beta.32`). Use `await auth()` from `@/auth`, not `getServerSession()`.
- **Pages and route handlers must guard on `session?.user`** before using `session.user.id`. The explicit pattern is:
  ```ts
  const session = await auth();
  if (!session?.user) redirect(signInUrl("/protected-route"));
  ```
  Import `signInUrl` from `@/utils/signInUrl` and pass the page's canonical path so Auth.js sends returning readers back there after sign-in. First-time accounts still follow the configured `pages.newUser` onboarding route. Each route that needs an authenticated user is responsible for this guard. Do not rely on `proxy.ts`/middleware alone — it is the second line of defense, not the only one.
- **No non-null assertions on session fields.** Do not write `session!.user.id` or `token.sub!`. If a required field is missing, throw or return an explicit failure so the bug is loud, not silent. See `docs/CONCERNS.md` A2.
- **Per-user browser sessions must use isolated contexts.** NextAuth sessions live in cookies; logging in as a second user in the same browser context overwrites the first. Use `browser.newContext()` per user, or `context.clearCookies()` between switches.

## Next.js

- **Next.js 16.3.0**, App Router only. Async `params`, async `cookies()`, async `headers()`, async `draftMode()` are required. The codemod `npx @next/codemod@latest upgrade latest` handles the mechanical sweep; verify by hand for `page.tsx`, `generateMetadata`, and route handlers.
- **`proxy.ts` not `middleware.ts`.** Next 16 renamed the middleware file. If a `middleware.ts` appears, delete it and move the logic to `proxy.ts` using `auth(...)` from `@/auth`.
- **Turbopack is the default.** Do not add `--turbopack` to scripts; remove it if you see it. The `turbopack` block in `next.config.mjs` uses defaults; do not add custom rules.

## Database / Prisma

- **Prisma 7.10.0 (driver adapters).** Never write `new PrismaClient()` without an adapter — construct via `PrismaPg({ connectionString: process.env.DATABASE_URL })` (see `src/db.ts`), and import the client from `@/generated/prisma/client`, never from `@prisma/client`. Generate with `npx prisma generate`, seed with `npm run db:seed`. CLI database commands connect through `DIRECT_URL` (see `prisma.config.ts`).
- **`npx prisma db push` must never run against production.** The deployed database holds tables the schema does not know (the legacy `blogs."Blog"` table) and the perf artifacts (`search_doc`), so Prisma's diff answers "drop them". Schema changes reach production as SQL in `prisma/migrations/*/migration.sql`, applied by `scripts/apply-perf-migration.ts` on every build (`predev`, `db:setup`, `build`). Add the SQL, list the file in that script's `SQL_PATHS`, and `prisma/schema.test.ts` fails until you do.
- **`socials Json[]` may be `null` in the database** even when the seed sets `[]`. Always default to `[]` before spreading on the client: `const socialData = [...(socials ?? [])] as FormSocials[]`. Spreading `null` throws `socials is not iterable` and crashes the page with HTTP 500 — see `docs/CONCERNS.md` A3 and the QA history.
- **Implicit M2M `following.connect(...)` is unreliable for seeding.** Prisma silently drops some pairs. Write follow rows directly via `prisma.$executeRaw` into `users._UserFollows` with `ON CONFLICT ("A", "B") DO NOTHING`. See `prisma/seed.ts` `SEEDED_FOLLOWS`.
- **Posts: `_count.post` should count drafts too** when shown on profile pages, not only published. Use `{ _count: { select: { post: true } } }` and add `_count.following` for the following count. See `src/app/(base-layout)/[userId]/page.tsx`.

## Cloudinary / cover images

- **Cover image is optional.** `Post.coverImage` is `String?` in the schema, the `/api/post` route accepts no cover, and the renderers (`PostContainer` and the post page) skip the cover `<figure>` entirely when null — no placeholder, no watermark. The composer still uploads a picked file to Cloudinary and stores the resulting URL on `Post.coverImage` when one is provided.
- **QA bypass:** when `NEXT_PUBLIC_QA_NO_COVER=1`, the editor seeds `/covers/cover-1.svg` as the cover, sends it as a string in the FormData, and `/api/post` (and `/api/post/draft`) detect the URL prefix and store it directly without a Cloudinary round trip. This lets a QA run exercise the full publish path without external credentials.
- The detection heuristic in both routes is:
  ```ts
  const coverIsUrl =
      typeof coverField === "string" &&
      (coverField.startsWith("/covers/") || coverField.startsWith("http"));
  ```

## Post customization

- **A post stores a palette SLUG, never a CSS colour.** `Post.backgroundColor` (and `PostDraft.backgroundColor`) holds one of the `POST_BACKGROUNDS` values — `default`, `clay`, `apricot`, … — from `src/modules/post-customization/types.ts`. The app flips its ink per `data-theme`, so a stored hex that reads at 12:1 in light can invert to unreadable in dark; a slug lets `globals.css` supply the light/dark pair and keeps contrast a property of the design system. Do not copy the free-form hex approach `src/modules/profile-customization` uses for profiles.
- **`postSurfaceProps()` in `src/modules/post-customization/surface.ts` is the only place a customization becomes pixels.** Hand it a Prisma post row and spread the result onto the element that carries the background; it emits `data-post-bg` / `data-post-pattern` / `data-post-fit` and the inline `--post-image` property, and `{}` for an uncustomized post. Both live post render surfaces — `PostContainer` and the post page `src/app/(base-layout)/[userId]/[slug]/page.tsx` — spread it and do nothing else, which is why they cannot drift. The editor preview uses the same helper to reflect the published result. Never hand-write those attributes or add another post-rendering code path.
- **The four columns are scalars on `Post` and `PostDraft`, not a relation**, so every existing `findMany`/`findUnique` already returns them — no `include` changes anywhere. Validate on the way in with `validatePostCustomizationInput` (throws, so a bad write is a 400) and on the way out with `normalizePostCustomization` (never throws, so one corrupt row degrades to the default instead of taking down a feed).
- **Background images are allowlisted to `/covers/…` and `https://res.cloudinary.com/…`.** The stored URL is interpolated into a CSS `url("…")` token, so `validation.ts` also enforces a positive charset allowlist. Widening either list means revisiting both.

## UI / accessibility

- Every interactive control must have an accessible name. Anonymous-view gotchas to watch:
  - The drawer-toggle checkbox in `src/components/ui/Navigation.tsx` (`<input id="sidemenu-drawer" type="checkbox" />`) needs `aria-label="Open sidebar"`.
  - The submit button in `src/components/ui/SearchBar.tsx` (`<button><FontAwesomeIcon icon={faSearch} /></button>`) needs `aria-label="Search"` and `type="button"`.
- The Tiptap post composer has three editors stacked in DOM order: title → description → body. Give each an explicit `aria-label` (`"Post title"`, `"Post description"`, `"Post body"`) so automated agents and screen-reader users land in the right region when clicking the prose area.
- The org page must list members with role badges (`OWNER`, `ADMIN`, `MEMBER`). Build the array server-side by joining `owner`, `admins`, and `members` and deduplicating the owner from admin/member lists. See `src/app/(base-layout)/organization/[orgId]/page.tsx`.

## QA workflow

- The QA doc (`docs/QA.md`) is the source of truth for what "passing" looks like. Update it whenever you add or change a user-facing flow.
- The dev server must be started with `ENABLE_DEV_LOGIN=true` for automated QA. Without it, `/api/dev-login` returns 404 and the test agent cannot authenticate.
- One browser context per seeded user (Alice, Bob, Carol). The seeded emails and usernames live in `prisma/seed.ts` and are referenced in `docs/QA.md` §1.
- Anonymous routes that need a session must return **HTTP 307 → `/api/auth/signin?callbackUrl=<encoded protected path>`**, not 200 with the page rendered. Since `pages.signIn` is set, that endpoint then 302s to `/login?callbackUrl=<same-origin protected URL>`, so assert the 307 with redirects disabled or expect a final URL of `/login` (see `docs/QA.md` §2). If a route returns 500 for anonymous, you almost certainly forgot the auth gate (see `src/app/new/page.tsx` history).
- The standalone Socket.IO server on `ws://localhost:5000` is **not** required for the static-render checks in `docs/QA.md`. Browser console errors about `ws://localhost:5000` are expected if the Socket.IO server isn't running and do not block a "passing" run.

## MCP server

- **MCP tools call the service modules and never Prisma.** A tool in `src/modules/mcp/tools/` resolves the caller from the verified token (`ctx.http.authInfo`) and passes that user to a service function. A tool that reads or writes Prisma directly has duplicated an ownership rule, and the duplication is the bug.
- **A service function takes the actor explicitly.** The actor is the first argument and one options object is the second. The ownership predicate stays in the `where` clause of the write, so a concurrent change cannot reopen the hole.
- **OAuth uses authorization code with refresh.** Code exchange requires PKCE `S256`; `plain` is refused. Confidential clients registered in Settings keep first priority; a public client may identify itself with a Client ID Metadata Document whose `client_id` equals its own URL and whose `token_endpoint_auth_method` is `none`, and the consent screen shows that document's host. No dynamic client registration. The token endpoint returns the OAuth error shape, never a stack trace.
- **The scopes are exactly ten.** `posts:read`, `posts:write`, `org:read`, `org:write`, `design:read`, `design:write`, `profile:read`, `profile:write`, `portfolio:read`, `portfolio:write`. A registered client can only be granted the scopes it was created with, and a metadata client can only request a scope from this list. `profile:*` is the account text; `portfolio:*` is the resume, the experience list and the project showcases.
- **The profile write lives in `src/modules/profile/service.ts`.** `PATCH /api/user` and the `update_profile` tool both call `updateOwnProfile`, so the allowlist, the socials merge and the post-author sync exist once. The post sync writes only the fields the request named: a save that changed nothing but the bio must not restamp `authorUsername` on every post.
- **The resume travels over MCP as base64** and the body cap on `/api/mcp` is 8 MiB, derived from the 5 MiB resume limit. On Vercel the platform's 4.5 MB function limit is the real ceiling, so a resume that reaches an agent there is under about 3.4 MiB.
- **A token is bound to one user and one resource.** The token is bound to the user who consented, and a registered client may only be authorized by the account that registered it. The access token carries an audience, and the endpoint refuses a token minted for another one.
- **A post body is markdown at the edges and Tiptap JSON in the database.** `src/modules/post-content/markdown.ts` converts both ways. An update that would drop a node the converter cannot represent refuses unless `allowFlatten` is set.
- **The OAuth tables live in the `oauth` Postgres schema.** `prisma/migrations/20261124000000_portfolio_oauth/migration.sql` creates them, and the build applies that file. A schema change is additive: never edit a deployed table by hand.

## Cross-references

- `docs/CONCERNS.md` — known correctness/refactor issues, including the `socials` crash (A3), the `gemini-pro` shutdown (A5), and the load-bearing typo `StautsNotif` (A4).
- `docs/QA.md` — seeded fixtures and per-user browser smoke checks, including post creation (§5) and post customization (§6).
- `README.md` — local dev setup, dev-login flag, and seeded credentials.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
