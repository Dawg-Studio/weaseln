---
name: weaseln-organizations
description: Use when changing Weaseln organization settings, organization publishing, the member list, or owner, admin, and member permissions.
---

# Weaseln organizations

Organization roles are relationships, not labels supplied by the request. Resolve the actor at the entry point and enforce permissions in the operation that changes the organization. Do not assume this is already true of every organization-related write.

## Source map

- [Organization HTTP handler](../../../src/app/api/organization/route.ts): browser create and update, including image upload.
- [Organization service](../../../src/modules/organization/service.ts): role resolution and membership mutations. [MCP organization tools](../../../src/modules/mcp/tools/organization.ts) adapt verified requests to this service.
- [Organization page](../../../src/app/(base-layout)/organization/%5BorgId%5D/page.tsx): server-rendered organization and member list.

## Common mistakes

- Treating every collaborator as an owner: service updates and admin promotion or demotion are owner-only; adding or removing ordinary members permits an admin as well. Demotion cannot remove the owner's role.
- Checking ownership once and then writing by organization ID alone: keep the actor predicate on the write. The HTTP update checks ownership before uploading an image and the service checks it again on the write.
- Rendering the same person twice: the browser organization page gives owner precedence over admin, and admin over member. The MCP organization response currently concatenates the relationships and can include duplicates.

## Verify

Use [service tests](../../../src/modules/organization/service.test.ts), [HTTP tests](../../../src/app/api/organization/route.test.ts), and [MCP tool tests](../../../src/modules/mcp/tools/organization.test.ts). For role rendering, follow the organization checks in [QA](../../../docs/QA.md).
