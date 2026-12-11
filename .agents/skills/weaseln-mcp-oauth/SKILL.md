---
name: weaseln-mcp-oauth
description: Use when changing Weaseln MCP tools, access tokens, OAuth discovery, client registration in Settings, consent, or scopes.
---

# Weaseln MCP and OAuth

The authorization server issues the grant. The MCP route validates the bearer token for its resource. Feature tools enforce their required scopes before calling the service as the verified actor. The [identity tool](../../../src/modules/mcp/tools/identity.ts) requires a verified token but no additional scope.

## Source map

- [Client settings](../../../src/app/(base-layout)/settings/mcp-clients/page.tsx) and the [consent screen](../../../src/app/oauth/authorize/page.tsx) render the browser flows. The [OAuth actions](../../../src/utils/actions/oauth.ts) handle client registration and recheck authorization before issuing a code. The [token endpoint](../../../src/app/oauth/token/route.ts) handles code exchange and refresh.
- [OAuth modules](../../../src/modules/oauth) hold client, redirect URI, PKCE, token, and scope logic. [Discovery handlers](../../../src/app/.well-known) describe the authorization server and protected resource.
- [MCP route](../../../src/app/api/mcp/route.ts), [verifier](../../../src/modules/mcp/verifier.ts), [registry](../../../src/modules/mcp/server.ts), and [tool helpers](../../../src/modules/mcp/tools/shared.ts) wire verification and dispatch.

## Common mistakes

- Importing the reference project's OAuth flow: Weaseln uses authorization code and PKCE `S256`, not dynamic registration or `plain` PKCE. Distinguish confidential clients registered in Settings from public clients identified by a Client ID Metadata Document.
- Confusing a scope with permission to mutate a row: scope permits the action type, not ownership of its target. Never accept an actor ID from tool arguments or query the database directly from a tool.
- Treating a valid token as portable: a token is bound to its user, client, and resource. Keep the audience check and return OAuth-shaped errors instead of stack traces.

## Verify

Use [token route tests](../../../src/app/oauth/token/route.test.ts), [scope tests](../../../src/modules/oauth/scopes.test.ts), [MCP route tests](../../../src/app/api/mcp/route.test.ts), and the relevant tests in [the tool directory](../../../src/modules/mcp/tools).
