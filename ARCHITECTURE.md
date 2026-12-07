# Weaseln architecture

Weaseln is a publishing platform with author profiles, portfolios, organizations, and an MCP server. This guide shows where changes belong. [Project rules](AGENTS.md) define the invariants; the [README](README.md) covers setup and [QA](docs/QA.md) covers browser verification.

## Layers

| Layer | Responsibility | Start here |
| --- | --- | --- |
| Pages and layouts | Render feeds, posts, profiles, and settings. Server pages can load data directly; pages that need a session guard it themselves. | [`src/app`](src/app), especially [`(base-layout)`](src/app/(base-layout)) |
| Components | Render reusable UI and own client interactions such as composing posts. | [`src/components`](src/components) |
| HTTP and MCP | Resolve the actor, translate request data, and return transport-specific results. Existing routes may still query directly; MCP tools delegate to services. | [HTTP routes](src/app/api), [MCP route](src/app/api/mcp/route.ts), [tool adapters](src/modules/mcp/tools) |
| Domain modules | Hold shared operations, validation, and data transformations. Keep ownership checks with the write; check existing paths rather than assuming all callers enforce the same policy. | [`src/modules`](src/modules) |
| Persistence | The shared database client uses the generated schema types. The build runner applies only its explicitly registered SQL files to the runtime database. | [Client](src/db.ts), [schema](prisma/schema.prisma), [SQL runner](scripts/apply-perf-migration.ts) |

## Follow the boundary when changing behavior

- **Browser identity:** [Auth configuration](src/auth.ts) owns sessions. A [proxy rule](src/proxy.ts) is not a substitute for the page or handler's own session check.
- **Agent identity:** The MCP entry point verifies an OAuth token; [tool adapters](src/modules/mcp/tools) resolve their actor from trusted auth context. The [profile HTTP handler](src/app/api/user/route.ts) and [profile tool](src/modules/mcp/tools/profile.ts) show two entry points calling the same [write service](src/modules/profile/service.ts).
- **Publishing:** The [composer](src/components/wysiwyg/Tiptap.tsx) sends browser writes to the [post](src/app/api/post/route.ts) and [draft](src/app/api/post/draft/route.ts) handlers. The [post card](src/components/post/PostContainer.tsx) and [preview](src/components/wysiwyg/previewUtils.tsx) use the same [surface mapping](src/modules/post-customization/surface.ts); change that contract in one place.
- **External services:** [Image helpers](src/modules/images) sit at the upload boundary. The [socket client](src/socket.ts) connects to the separate realtime service described in the README; that service is not required for static-render QA.

For a feature change, start with the matching [repo skill](AGENTS.md#repo-skills), then follow its links to the relevant callers and tests.
