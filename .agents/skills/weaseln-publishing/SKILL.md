---
name: weaseln-publishing
description: Use when changing a Weaseln draft, published post, composer, cover image, post background, feed card, or Markdown import or export.
---

# Weaseln publishing

The composer and MCP are different entry points. Trace the one you are changing, then check that draft, preview, and published rendering still agree.

## Source map

- [Composer](../../../src/components/wysiwyg/Tiptap.tsx): title, description, and body editors; draft and publish requests.
- [Publish handler](../../../src/app/api/post/route.ts) and [draft handler](../../../src/app/api/post/draft/route.ts): browser form input and cover handling.
- The [post service](../../../src/modules/posts/service.ts) handles creation from both the publish handler and the [MCP post tools](../../../src/modules/mcp/tools/posts.ts). The MCP tools use the [Markdown converter](../../../src/modules/post-content/markdown.ts) for content translation.
- [Customization validation](../../../src/modules/post-customization/validation.ts) and [surface mapping](../../../src/modules/post-customization/surface.ts): validate incoming settings and derive rendering props. For a rendering change, inspect the [feed card](../../../src/components/post/PostContainer.tsx), [post page](../../../src/app/(base-layout)/%5BuserId%5D/%5Bslug%5D/page.tsx), and [preview](../../../src/components/wysiwyg/previewUtils.tsx).

## Common mistakes

- Treating a cover as required: absent covers stay absent; do not render a placeholder. Use the existing QA bypass only for the flow described in [QA](../../../docs/QA.md).
- Storing raw colors or painting one surface by hand: store a palette slug and let the shared mapping and stylesheet render it in both themes.
- Flattening editor content through Markdown without consent: the stored body is Tiptap JSON; an agent update that would lose unsupported nodes must opt in.
- Assuming shared creation means shared authorization: verify that both entry points enforce the same [organization rules](../weaseln-organizations/SKILL.md) when changing publishing.

## Verify

Use [publish route tests](../../../src/app/api/post/route.test.ts), [surface tests](../../../src/modules/post-customization/surface.test.ts), and [converter tests](../../../src/modules/post-content/markdown.test.ts). For user-facing changes, follow the post creation and customization checks in [QA](../../../docs/QA.md).
