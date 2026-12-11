---
name: weaseln-identity-portfolio
description: Use when changing Weaseln sign-in, onboarding, profiles, profile customization, portfolio showcases, experience, or resume visibility.
---

# Weaseln identity and portfolio

Keep profile text, portfolio content, and resume access separate. Load the actor from the session or verified MCP context, never from input to a self-service operation.

## Source map

- [Session and sign-in configuration](../../../src/auth.ts) and [callback URL helper](../../../src/utils/signInUrl.ts).
- [Profile HTTP handler](../../../src/app/api/user/route.ts) and [profile tool](../../../src/modules/mcp/tools/profile.ts) call the shared [profile write service](../../../src/modules/profile/service.ts).
- [Profile customization](../../../src/modules/profile-customization/service.ts) and [portfolio service](../../../src/modules/portfolio/service.ts) hold separate persistence rules.
- [Resume service](../../../src/modules/portfolio/resume.ts) handles storage, visibility, and import; the [download handler](../../../src/app/api/portfolio/resume/download/route.ts) is the HTTP entry point for downloads.

## Common mistakes

- Relying on page layout or proxy auth for a protected route: check the session at the entry point and preserve the canonical sign-in callback.
- Applying a partial profile save as a full author update: sync only the fields the request named. For example, changing only a bio must not restamp post usernames.
- Treating a public profile as consent to expose the PDF: use the resume service's download visibility check. Do not link directly to the storage object.

## Verify

Use [profile service tests](../../../src/modules/profile/service.test.ts), [portfolio service tests](../../../src/modules/portfolio/service.test.ts), and [resume download tests](../../../src/app/api/portfolio/resume/download/route.test.ts). Use separate browser sessions for each user in [QA](../../../docs/QA.md).
