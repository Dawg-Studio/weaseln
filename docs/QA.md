# QA Guide — Browser Testing

End-to-end browser tests for the seeded fixture set, plus the magic-link login flow for an AI QA agent. Setup is done elsewhere; this document assumes the dev server is already running with `ENABLE_DEV_LOGIN=true` and the database is seeded.

---

## 1. Seeded data reference

What's in the DB after `npm run db:seed`. Use this to know what to look for in the browser.

Re-running the QA seed resets posts, organizations, and related fixture activity owned by the three dedicated seeded QA accounts before recreating the standard fixtures.

### Users

| Email             | Display name    | Role                              |
| ----------------- | --------------- | --------------------------------- |
| `alice@test.com`  | Alice Anderson  | Org owner, follows bob + carol    |
| `bob@test.com`    | Bob Brown       | Org admin, follows alice          |
| `carol@test.com`  | Carol Carter    | Org member, follows alice + bob   |

All usernames match the local part of the email — `/alice`, `/bob`, `/carol` are their profile URLs.

### Organization
- **"Weaseln Test Org"** — `/organization/weaseln-test-org` (the route is `/organization/[orgId]` and accepts either the cuid or the username)
- Owner: alice · Admins: bob · Members: bob, carol
- 4 of the 10 posts below are org posts (marked in the next table).

### Posts (10 total — 9 published, 1 draft)

Visit each at `/<author-username>/<titleId>`. The author-username is the handle, not display name.

| titleId                  | author username | org? |
| ------------------------ | --------------- | ---- |
| `welcome-to-weaseln`     | alice           | ✓    |
| `designing-for-readers`  | alice           | ✓    |
| `the-state-of-blogging`  | bob             |      |
| `comment-as-feature`     | carol           |      |
| `reading-history-ux`     | carol           | ✓    |
| `api-keys-explained`     | alice           |      |
| `why-i-write-here`       | bob             |      |
| `notes-on-notifications` | carol           |      |
| `starting-threads`       | alice           | ✓    |
| `draft-wip`              | bob             |      |

`draft-wip` is the only unpublished post. It does **not** appear in feeds or search; it's visible only to bob at `/manage/posts`.

Two of the ten posts carry a visual customization (§6). The other eight are deliberately left at their schema defaults, so any feed shows customized and uncustomized posts side by side:

| titleId | backgroundColor | backgroundPattern | backgroundImage | backgroundFit |
| --- | --- | --- | --- | --- |
| `designing-for-readers` | `moss` | `dots` | — | `cover` |
| `the-state-of-blogging` | `dusk` | `none` | `/covers/cover-2.svg` | `cover` |

`the-state-of-blogging` keeps its own cover image (`/covers/cover-3.svg`): the cover `<figure>` and the surface background are different pictures on purpose, so a QA run can tell the two fields apart.

### Comments (4 total)
- `welcome-to-weaseln` — bob's top comment, alice's threaded reply ("Thanks Bob!").
- `designing-for-readers` — carol's top comment ("I love how this focuses on the reader.").
- `the-state-of-blogging` — alice's top comment ("Where do you see this going in five years?").

### Reactions (4 likes)
- `welcome-to-weaseln`: 👍 bob, 👍 carol.
- `designing-for-readers`: 👍 alice.
- `reading-history-ux`: 👍 bob.

### Follows
- alice → bob, alice → carol
- bob → alice
- carol → alice, carol → bob

### Bookmarks
Alice has bookmarked 2 posts: `welcome-to-weaseln`, `the-state-of-blogging`. Visible at `/readinglist` while signed in as alice.

---

## 2. Login flow

The agent's browser authenticates by POSTing to the dev-login endpoint and navigating to the returned magic-link URL. No real email is sent.

```js
const { url } = await fetch("http://localhost:3000/api/dev-login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "alice@test.com" }),
}).then((r) => r.json());

await page.goto(url);
// Authenticated as Alice.
```

### One context per user

NextAuth sessions live in cookies. Logging in as a second user in the **same** browser context overwrites the first session. Use a fresh `browser.newContext()` per user, or call `context.clearCookies()` between switches.

```js
// Multi-user setup:
const aliceCtx = await browser.newContext();
const alicePage = await aliceCtx.newPage();
await loginAs(alicePage, "alice@test.com");

const bobCtx = await browser.newContext();
const bobPage = await bobCtx.newPage();
await loginAs(bobPage, "bob@test.com");
```

### Verify the session is real
After `page.goto(url)`, two checks prove the login worked:

```js
// 1. Session cookie set:
const cookies = await aliceCtx.cookies();
const session = cookies.find((c) => c.name.includes("session-token"));
console.assert(session, "no session cookie after login");

// 2. Auth-gated route resolves:
await alicePage.goto("http://localhost:3000/settings/profile");
console.assert(
    alicePage.url().endsWith("/settings/profile"),
    "auth gate did not pass — still on sign-in?",
);
```

### Sign out
```js
await alicePage.goto("http://localhost:3000/api/auth/signout");
// Click "Sign out" if a confirmation page appears.
```

### Where the anonymous bounce lands

`src/auth.ts` sets `pages.signIn = "/login"`, so a gated route costs two hops while preserving the protected destination:

1. `GET /settings/profile` (anonymous) → **307** → `/api/auth/signin?callbackUrl=%2Fsettings%2Fprofile` — from the page-level `redirect()` guard, not from `proxy.ts`.
2. `GET /api/auth/signin?callbackUrl=%2Fsettings%2Fprofile` → **302** → `/login?callbackUrl=<same-origin /settings/profile URL>` → 200, the branded page in `src/app/login`.

Following redirects, an anonymous `page.goto()` therefore finishes on `/login?...`, **not** on `/api/auth/signin`. Assert the 307 with redirects disabled, or assert that the final URL starts with `/login`.

Each static page guard supplies its canonical path through `signInUrl()`. Auth.js validates it, stores the resulting same-origin URL for the provider flow, and forwards it to `/login`, so returning readers are sent back to the canonical page they requested. A first-time account still follows `pages.newUser` to `/settings/profile` for onboarding.

| Protected route | First 307 `Location` |
| --- | --- |
| `/new` | `/api/auth/signin?callbackUrl=%2Fnew` |
| `/readinglist` | `/api/auth/signin?callbackUrl=%2Freadinglist` |
| `/manage/posts` | `/api/auth/signin?callbackUrl=%2Fmanage%2Fposts` |
| `/manage/series` | `/api/auth/signin?callbackUrl=%2Fmanage%2Fseries` |
| `/manage/following` | `/api/auth/signin?callbackUrl=%2Fmanage%2Ffollowing` |
| `/manage/organization` | `/api/auth/signin?callbackUrl=%2Fmanage%2Forganization` |
| `/settings/profile` | `/api/auth/signin?callbackUrl=%2Fsettings%2Fprofile` |
| `/settings/profile/customization` | `/api/auth/signin?callbackUrl=%2Fsettings%2Fprofile%2Fcustomization` |

The magic-link form on `/login` parks the reader at `/login/verify` (`pages.verifyRequest`). The `/api/dev-login` recipe above touches neither page: it goes straight to `/api/auth/callback/nodemailer`, so the callback-preserving guards do not change that shortcut.

---

## 3. Per-user browser smoke tests

For each user, log in fresh and walk through these checks.

### Day/night theme (run once in any context)

1. Open `/` with `localStorage.theme` cleared. The root element has
   `data-theme="light"`, and the navigation control is named "Switch to dark
   theme".
2. Activate the theme control. The root changes to `data-theme="dark"`, the
   page surfaces visibly switch to the dark palette, the control is now named
   "Switch to light theme", and `localStorage.theme` is `dark`.
3. Navigate to another route and reload. Dark mode remains active before the
   page paints; there must be no light-theme flash or hydration warning.
4. Activate the control again. The root and stored value return to `light`, and
   that choice also survives a reload.

### As alice (`alice@test.com`)
1. **Home feed (`/`)** — see Alice's authored posts; org badge visible on the 4 org posts.
2. **`/alice`** — profile shows 4 authored posts (published + drafts), 2 followings (bob, carol), 2 followers.
3. **`/readinglist`** — 2 bookmarked posts (`welcome-to-weaseln`, `the-state-of-blogging`).
4. **`/alice/welcome-to-weaseln`** — comment thread shows bob's comment with alice's "Thanks Bob!" nested as a reply.
5. **`/settings/profile`** — name "Alice Anderson", bio "QA seed user — Alice.", image URL contains `seed=alice`. Form fields render without crashing (verifies the `socials is not iterable` fix).

### As bob (`bob@test.com`)
1. **`/bob`** — 3 authored posts (the QA doc expects 3: 2 published + 1 draft `draft-wip`), 1 following (alice), 2 followers, and admin-of-org badge on the `Weaseln Test Org` card on the org page.
2. **`/bob/the-state-of-blogging`** — alice's comment visible ("Where do you see this going in five years?").
3. **`/bob/draft-wip`** — **404 / not found** (draft not visible to anyone, including the author via direct URL). Draft appears in `/manage/posts`.
4. **`/organization/weaseln-test-org`** — org page lists posts where `org?` column is ✓ in §1, and shows a members section listing Alice (owner), Bob (admin), Carol (member) with role badges.

### As carol (`carol@test.com`)
1. **`/carol`** — 3 authored posts, 2 followings (alice, bob), 2 followers.
2. **`/carol/comment-as-feature`** — her own post, no comments.
3. **`/carol/reading-history-ux`** — bob's like reaction visible.

### Anonymous (no session)
1. **`/alice`** — visible (profiles are public).
2. **`/settings/profile`** — redirects to `/api/auth/signin?callbackUrl=%2Fsettings%2Fprofile` (HTTP 307, then **302** → `/login`). The Profile form must not be rendered; a returning-user sign-in returns to `/settings/profile`.
3. **`/readinglist`** — redirects to `/api/auth/signin?callbackUrl=%2Freadinglist` (HTTP 307, then **302** → `/login`). The "Reading List" heading must not be rendered; a returning-user sign-in returns to `/readinglist`.

---

## 4. Cross-user interactions

Tests that require two browser contexts at once.

### Reply thread (alice → bob's comment)
1. Log in as alice (context A).
2. Log in as bob (context B).
3. In alice's context, navigate to `/alice/welcome-to-weaseln` and post a top-level comment.
4. In bob's context, reload `/alice/welcome-to-weaseln`.
5. **Expected:** bob sees alice's new comment.

### Bookmark sync (alice)
1. Log in as alice.
2. Visit any post and click the bookmark icon to toggle it on.
3. Reload the page; bookmark remains on.
4. Visit `/readinglist` — new bookmark appears.

### Org membership visibility
1. As alice, visit `/organization/weaseln-test-org`.
2. **Expected:** org page shows a "Members" section with Alice (owner badge), Bob (admin badge), and Carol (member badge). Bob is also listed as admin (so owner and admin can both appear, deduplicated).

---

## 5. Post creation

The post composer lives at `/new`. Auth is gated; anonymous visits redirect to `/api/auth/signin?callbackUrl=%2Fnew` (then **302** → `/login`; see §2), and a returning-user sign-in returns to `/new`. The user is then offered the `Tiptap` editor with title, description, body, cover image, tags, and (optionally) an organization selector.

### Required fields (gated by the composer before publish)
- Title (non-blank)
- Description (non-blank)
- Body: at least 50 words (the publish button refuses otherwise with an "Insufficient words" toast)
- Tags (the editor accepts any tag; an arbitrary new tag may be added by typing)

### Optional fields
- **Cover image** — the composer uploads it to Cloudinary and stores the resulting URL on `Post.coverImage`. The field is **nullable** in the schema; publishing without one is allowed. When a post has no cover, the feed card (`PostContainer`) and the post page (`/[userId]/[slug]`) skip the cover `<figure>` entirely — no placeholder, no watermark.

### 5.1 Happy-path publish as alice
1. Log in as alice.
2. Navigate to `/new`. The Tiptap editor renders with title and description fields, a cover-image button, a tags input, and a body editor.
3. Set title to `qa-hello-world-<timestamp>`.
4. Set description to `A short description for QA.`
5. Upload a cover image (any local image ≥ a few KB) — or skip; cover is optional.
6. Type ≥ 50 words in the body editor (e.g., a couple of paragraphs of lorem-style text).
7. Add a tag `qa`.
8. Leave the organization selector as "None" (or pick `Weaseln Test Org`; both are valid).
9. Click **Publish**.
10. **Expected:** redirected to `/alice/qa-hello-world-<timestamp>` (the post page). Title, description, body, and (if uploaded) cover image render.

Organization owners, admins, and members can publish under their organization. A denied publish keeps the saved draft. The post service and route unit tests cover the permission checks with mocked persistence.

### 5.2 Happy-path publish as bob (no org)
1. Log in as bob (fresh context).
2. Navigate to `/new`.
3. Fill the same fields, set the title to `qa-bob-<timestamp>`.
4. Click **Publish**.
5. **Expected:** redirected to `/bob/qa-bob-<timestamp>`. The new post now appears at the top of `/bob`'s profile feed.

### 5.3 Draft autosave
1. Log in as alice.
2. Navigate to `/new`.
3. Type a title and a couple of paragraphs (don't click Publish).
4. Either wait a moment (the editor autosaves) or click the **Save draft** control.
5. **Expected:** visiting `/manage/posts` shows the in-progress draft with the latest content.

### 5.4 Publish gating (each must show an error and not navigate)
For each of the following, attempt to publish from a fresh `/new` session as alice:
- Missing title → must show "Required Fields" with `title` listed.
- Missing description → must show `description` listed.
- Body under 50 words → must show "Insufficient words, need a minimum of 50 words to publish."

Cover image is NOT in the gating list — it is optional. Publishing without a cover must succeed (covered by §5.1a).

### 5.1a Happy-path publish without a cover image
1. Log in as alice.
2. Navigate to `/new`.
3. Set title to `qa-nocover-<timestamp>`.
4. Set description to `A no-cover QA post.`
5. Skip the cover upload (cover is optional).
6. Type ≥ 50 words in the body editor.
7. Add a tag `qa`.
8. Click **Publish**.
9. **Expected:** redirected to `/alice/qa-nocover-<timestamp>`. The post page renders title, description, and body — the cover `<figure>` is **not** rendered (no placeholder, no watermark). The feed card on `/` and `/alice` likewise omits the cover region.

### 5.5 Verify the new post in the home feed
After publishing `qa-hello-world-<timestamp>` as alice:
1. As alice, navigate to `/`.
2. **Expected:** the new post is visible (top of the Relevant / Latest columns).

### 5.6 Verify the new post appears in the author's profile
After publishing `qa-bob-<timestamp>` as bob:
1. As bob, navigate to `/bob`.
2. **Expected:** the post count is one higher than before, and the new post appears in the feed.

### 5.7 Anonymous /new redirects
1. In an unauthenticated browser context, navigate to `/new`.
2. **Expected:** redirect to `/api/auth/signin?callbackUrl=%2Fnew` (HTTP 307, then **302** → `/login`). The Tiptap editor must not render; a returning-user sign-in returns to `/new`.

---

## 6. Post customization

An author can give a post a background colour, a texture pattern and a background image from the composer at `/new`, and change them later from `/<author>/<titleId>/edit`. The four values persist as scalar columns on `Post` — `backgroundColor`, `backgroundPattern`, `backgroundImage`, `backgroundFit` — and on the same four columns of `PostDraft`, so a background picked mid-compose survives autosave.

`backgroundColor` stores a **palette slug** (`default`, `clay`, `apricot`, `sand`, `moss`, `fern`, `fog`, `slate`, `dusk`, `blossom`), never a CSS colour: the stylesheet supplies a light/dark pair per slug, so a customized post has to stay readable across a theme flip. `backgroundImage` accepts only `/covers/…` or `https://res.cloudinary.com/…`.

### Where the controls are

The composer action bar carries a **Background** button (its dot shows the current swatch) that opens a **Post background** dialog. The dialog holds a live sample plus up to four radio groups, each one tab stop with arrow keys moving the selection:

| Group | Options |
| --- | --- |
| **Background colour** | `Default`, `Clay`, `Apricot`, `Sand`, `Moss`, `Fern`, `Fog`, `Slate`, `Dusk`, `Blossom` |
| **Texture** | `None`, `Dots`, `Grid`, `Hatch`, `Wash` |
| **Background image** | `Remove image`, `Cover 1`–`Cover 4` |
| **Image fit** | `Fill`, `Tile` — shown only while an image is set |

**Done** closes the dialog. Nothing here is a separate save: the choice rides along with the publish (or the autosave) as a `customization` field.

### How to assert it in the browser

All three render surfaces — the feed card, the feed container and the post page — spread the output of a single function, so a customization shows up in the DOM as data attributes and nothing else:

| Stored value | Rendered as |
| --- | --- |
| `backgroundColor: "moss"` | `data-post-bg="moss"` on the card / article surface |
| `backgroundPattern: "dots"` | `data-post-pattern="dots"` |
| `backgroundImage: "/covers/cover-2.svg"` | `data-post-fit="cover"` plus an inline `--post-image` custom property holding `url("/covers/cover-2.svg")` |
| everything at its default | **no** `data-post-*` attribute and no inline style at all |

A background image beats a pattern (both drive `background-image`), so a post with an image renders `data-post-fit` and no `data-post-pattern`.

### 6.1 Seeded baseline — customized and uncustomized in one feed
1. Log in as alice.
2. Navigate to `/` (check the Relevant and Latest columns; both posts are published, and alice follows bob).
3. **Expected:** the `designing-for-readers` card carries `data-post-bg="moss"` and `data-post-pattern="dots"`; the `the-state-of-blogging` card carries `data-post-bg="dusk"`, `data-post-fit="cover"` and the `--post-image` property. Every other card in the same feed carries **no** `data-post-*` attribute.
4. Flip the theme (light ↔ dark).
5. **Expected:** both customized cards keep legible title, body and metadata text. The tint changes with the theme; ink is never left dark-on-dark or light-on-light.

### 6.2 Pick a background colour in the composer
1. Log in as alice.
2. Navigate to `/new` and fill the required fields from §5 — title `qa-bg-<timestamp>`, a description, ≥ 50 words of body, a tag.
3. Click **Background**, and in the **Background colour** group choose **Clay**. Select it by its accessible name, not by pixel position.
4. **Expected:** the live sample at the top of the dialog takes the clay tint immediately, and the dot on the **Background** button matches it.
5. Tab to the **Background colour** group and press → / ←.
6. **Expected:** the group is a single tab stop and the arrow keys move the selection through the swatches, wrapping at both ends. Leave **Clay** selected and click **Done**.
7. Click **Publish**.
8. **Expected:** redirected to `/alice/qa-bg-<timestamp>`, and the article surface there carries `data-post-bg="clay"`.

### 6.3 Pick a bundled background image
1. As alice, open `/new` and fill the required fields; title `qa-bgimg-<timestamp>`.
2. Click **Background**, pick a **Texture** (say **Dots**), then in the **Background image** group choose **Cover 2**. The four bundled covers are served from `public/covers/`, so no Cloudinary credentials are needed.
3. **Expected:** the live sample shows the image, the **Texture** group's hint changes to say it is hidden while an image is set, and an **Image fit** group appears with **Fill** selected.
4. Choose **Remove image**.
5. **Expected:** the **Image fit** group disappears and the **Dots** texture renders in the sample again — clearing the image falls back to the texture rather than to nothing.
6. Choose **Cover 2** again, then click **Done**.
7. Click **Publish**.
8. **Expected:** the post page surface carries `data-post-fit="cover"` (the `Fill` option) and an inline `--post-image` of `url("/covers/cover-2.svg")`, and **no** `data-post-pattern` — the image beat the texture. The post's own cover `<figure>` (§5) is untouched: cover image and background image are separate fields.

### 6.4 The same styling on the feed card and the post page
1. After §6.2 and §6.3, as alice navigate to `/`.
2. **Expected:** the cards for `qa-bg-<timestamp>` and `qa-bgimg-<timestamp>` carry exactly the `data-post-*` values their post pages carry.
3. Navigate to `/alice`.
4. **Expected:** the same values again on the profile feed cards.
5. Open both post pages and compare.
6. **Expected:** identical on all three surfaces. A divergence is a bug: the card, the container and the post page all read the same function, so there is no second implementation to disagree with.
7. Repeat step 2 in an anonymous context.
8. **Expected:** signed-out readers see the same customization — it is resolved server-side, not from the session.

### 6.5 An uncustomized post is unchanged
1. As alice, publish a post without touching the background controls (§5.1 is enough), or pick any seeded post other than the two listed in §1.
2. **Expected:** its feed card and post page carry no `data-post-bg`, no `data-post-pattern`, no `data-post-fit` and no inline `--post-image`; the surface keeps the normal card background.
3. **Expected:** it sits in the same feed as the customized posts from §6.1 with no visual change of its own — no faint tint, no extra border, no spacing shift.

### 6.6 The choice survives a draft save
1. As alice, open `/new`.
2. Enter a title and a paragraph, then open **Background** and choose the **Fern** swatch and the **Grid** texture. Do not publish.
3. Wait for the autosave, or click **Save draft** (§5.3).
4. Open `/manage/posts` and reopen the draft.
5. **Expected:** the **Background** button shows the fern dot, and inside the dialog **Fern** and **Grid** are still the checked radios — `PostDraft` carries the same four columns as a published post.
6. Publish the draft.
7. **Expected:** the published post renders `data-post-bg="fern"` and `data-post-pattern="grid"`. Nothing is lost in the draft → post hand-off.

### 6.7 The choice survives an edit
1. As alice, open `/alice/qa-bg-<timestamp>/edit`.
2. **Expected:** the **Background** button already shows the clay dot, and the dialog opens with **Clay** checked — not reset to **Default**.
3. Change the swatch to **Blossom**, set the texture to **Hatch**, and save.
4. **Expected:** the post page now renders `data-post-bg="blossom"` and `data-post-pattern="hatch"`, and so do its cards on `/` and `/alice`. No trace of `clay` remains on any surface.
5. Edit once more: set the colour back to **Default**, the texture to **None**, choose **Remove image**, and save.
6. **Expected:** the post drops every `data-post-*` attribute and returns to the plain appearance of §6.5. Clearing a customization has to be possible, not one-way.

### 6.8 Negative — an unsupported value is rejected
This step checks the server-side guard. Optional but recommended:
1. As alice, open DevTools → Network and capture the composer's `POST /api/post` (or the draft save to `/api/post/draft`). The choice travels as a `customization` FormData field holding JSON.
2. Replay the request with that field set to `{"backgroundColor":"#ff0000"}` — a CSS colour instead of a slug. Repeat with `{"backgroundImage":"https://evil.example.com/x.png"}`, and again with a field that is not JSON at all.
3. **Expected:** HTTP 400 with a JSON error every time, and no row written or changed. Writes validate strictly and refuse; an unsupported value is never quietly sanitised into a valid one.
4. Reload the post.
5. **Expected:** the previously saved customization is intact.

---

## 7. Profile customization

The profile customization editor lives at `/settings/profile/customization`. Auth is gated; anonymous visits redirect to `/api/auth/signin?callbackUrl=%2Fsettings%2Fprofile%2Fcustomization` (then **302** → `/login`; see §2), and a returning-user sign-in returns to the editor. The user gets preset/layout/sections/colors/background/cards/typography controls, all debounced-saved (≈800ms) to `/api/user/profile-customization` (PATCH). The settings affect how the author appears on `/<username>` for everyone, including anonymous viewers.

### Default state (no prior customization)
A fresh user who has never saved a customization sees the editor pre-filled with:
- `preset: "minimal"`
- `layout.variant: "standard"`, full `sectionOrder`, empty `hiddenSections`
- `backgroundColor`, `backgroundImage`, `cardColor`, `textColor`, `mutedTextColor`, `accentColor`, `backgroundOverlay`, `pageGradient` all `null`
- `cardOpacity: 100`, `cardRadius: "medium"`, `cardShadow: "subtle"`, `borderStyle: "none"`
- `fontFamily: "system"`, `headingSize: "large"`, `textAlign: "center"`, `spacingDensity: "comfortable"`

### 7.1 Anonymous redirect
1. In an unauthenticated browser context, navigate to `/settings/profile/customization`.
2. **Expected:** redirect to `/api/auth/signin?callbackUrl=%2Fsettings%2Fprofile%2Fcustomization` (HTTP 307, then **302** → `/login`). The editor must not render. No request to `/api/user/profile-customization` succeeds; a returning-user sign-in returns to `/settings/profile/customization`.

### 7.2 Editor loads with defaults (alice)
1. Log in as alice (fresh context).
2. Navigate to `/settings/profile/customization`.
3. **Expected:** page renders the editor without errors. The Preset select shows `minimal`, Layout variant shows `standard`, all eight section checkboxes are checked (none hidden), background color swatch is white (placeholder), Background Image preview is absent, and the Cards/Typography selects show the defaults listed above. No "Saving..." or "Saved" indicator on first paint.

### 7.3 Change preset and verify live save
1. As alice, open `/settings/profile/customization`.
2. Change the Preset select from `minimal` to `editorial`.
3. Wait ~1s (the editor debounces ≈800ms before PATCHing).
4. **Expected:** the save indicator transitions Saving… → Saved.
5. Reload the page.
6. **Expected:** Preset is still `editorial`. The other defaults are preserved (SectionOrder unchanged, all defaults still in place).

### 7.4 Change background color and verify
1. As alice, open `/settings/profile/customization`.
2. Set the Background color swatch to a specific hex (e.g. `#1f2937`).
3. Wait for the Saved indicator.
4. Reload the page.
5. **Expected:** the Background color swatch still shows `#1f2937` (the saved value, not the white placeholder). All other defaults remain.

### 7.5 View customization on public profile
1. While still logged in as alice, open a **separate anonymous context** (`browser.newContext()`).
2. Navigate to `/alice`.
3. **Expected:** the public profile page renders the customization: the page background reflects the chosen background color (`#1f2937` or whatever was set), and the layout variant (`standard`) is applied. No errors in the network panel; `/api/user/profile-customization` does not need to be hit by anonymous viewers — the customization is fetched server-side at `/<username>` page load.

### 7.6 Reset to defaults
1. As alice, return to `/settings/profile/customization`.
2. Click **Reset to defaults**, confirm the browser `confirm` dialog.
3. **Expected:** a success toast appears; the editor fields snap back to the defaults listed above (Preset `minimal`, Layout `standard`, all sections visible, all colors `null`, Background Image absent).
4. Reload the page.
5. **Expected:** defaults are still in place after reload — the reset was persisted.

### 7.7 Public profile returns to default rendering
1. After the reset in §7.6, reload `/alice` in the anonymous context.
2. **Expected:** the page background and layout revert to the seed/default look (no custom background color applied). No 500s, no console errors.

### 7.8 Background image upload
1. As alice, open `/settings/profile/customization`.
2. Pick any local image file (PNG/JPEG/WebP, a few KB) via the **Choose background** file input.
3. **Expected:** the preview image appears immediately. While uploading, the button label reads "Uploading..." and is disabled. When the upload completes, a success toast appears and the backgroundImage field is set to a `https://res.cloudinary.com/...` URL (or `/covers/...` if the QA bypass is in effect).
4. Wait for the Saved indicator.
5. Reload the page.
6. **Expected:** the preview still shows the image, the URL persists in the Background Image preview, and `/alice` (anonymous context) renders the uploaded image as the page background.

### 7.9 Negative — invalid color is rejected
This step verifies the server-side guard. Optional but recommended:
1. As alice, open `/settings/profile/customization`.
2. Open DevTools → Network and capture a `PATCH /api/user/profile-customization`.
3. With the page idle (no Save indicator spinning), repeat the patch with a body containing `backgroundColor: "not-a-color"`.
4. **Expected:** the API returns HTTP 400 with a JSON error. The existing saved customization is unchanged — the next reload still shows the previously saved hex.

---

## 8. Portfolio profiles

The seed gives alice two showcases (`photography` in the `gallery` layout with two items, `projects` in `grid` with one) and two experience rows. Her resume is **not** seeded — upload one by hand.

The profile is three routes: `/alice` is the **Posts** tab, `/alice/projects` the **Projects** tab and `/alice/resume` the **Resume** tab. The navigation sits under the profile card on all three.

### 8.1 The profile opens on the Posts tab
1. Anonymous context, open `/alice`.
2. **Expected:** the profile card (avatar, name, bio), then the navigation with **Posts**, **Projects** and **Resume**, then the post feed. **Posts** is the marked current tab.
3. **Expected:** no **Resume** download, because `resumePublic` is off for a seeded user.

### 8.2 The navigation opens the other two views
1. Click **Projects** in the navigation.
2. **Expected:** `/alice/projects` opens, **Projects** is the marked current tab, and the two seeded showcases render — "Photography" as an image grid and "Projects" as a card with a link.
3. Click the **Photography** heading.
4. **Expected:** `/alice/portfolio/photography` opens.
5. Click **Resume** in the navigation.
6. **Expected:** `/alice/resume` opens with the three skill chips and the two seeded experience rows, split into **Work** and **Education**.

### 8.3 Showcase and item pages open
1. From `/alice/projects`, click a Photography image.
2. **Expected:** the item page at `/alice/portfolio/photography/<slug>` opens, showing the gallery images, the summary, the date, and the tags.
3. Click the showcase title in the breadcrumb.
4. **Expected:** `/alice/portfolio/photography` lists both items.

### 8.4 The settings page splits the sections and still saves
1. As alice, open `/settings/profile/customization`.
2. **Expected:** the **Sections** list holds the profile sections (Hero, Stats, About, Social Links, Featured Post, Interests, Organizations) with their up/down buttons, and a **Tabs** list below it holds **Projects**, **Resume timeline** and **Resume file**, each with a checkbox. A line says the Posts tab is always shown.
3. Move **Stats** up and wait for the **Saved** indicator.
4. **Expected:** the order persists after a reload and no request fails.
5. Hide **Projects** in the Tabs list, wait for the **Saved** indicator, reload `/alice`.
6. **Expected:** the **Projects** tab is gone from the navigation. With Showcases still hidden, `/alice/projects` still lists the showcase blocks — hiding is presentational.
7. Show **Projects** again.

### 8.5 Hiding half of the resume
1. As alice, open `/settings/profile/customization`.
2. Untick **Resume timeline**, wait for the **Saved** indicator, reload `/alice/resume`.
3. **Expected:** the **Resume** tab is still in the navigation, and it shows the download button but no skill chips and no **Work** or **Education** list — the skills follow the Experience section, so they go with the timeline.
4. Untick **Resume file** as well.
5. **Expected:** the **Resume** tab is gone from the navigation. Tick both back on.

### 8.6 Another user cannot open alice's editor
1. As bob, open `/settings/portfolio/showcase/<alice's showcase id>`.
2. **Expected:** HTTP 404. Never 200, and never a 403 that confirms the id exists.
3. `PATCH /api/portfolio/showcase` with alice's `showcaseId` and bob's session.
4. **Expected:** HTTP 404 and alice's showcase is unchanged.

### 8.7 Resume upload is stored but changes nothing until applied
1. As alice, open `/settings/portfolio`.
2. Upload a text-based PDF resume (≤ 5 MiB).
3. **Expected:** a success toast, then a checklist of the experience rows found, with editable fields, a skills field, and an "Add N entries" button. `/alice/resume` has **not** changed yet.
4. Untick one row, press **Add N entries**.
5. **Expected:** only the ticked rows are added to `/alice/resume`.

### 8.8 Negative — a non-PDF is refused
1. As alice, rename any non-PDF file to `resume.pdf` and upload it.
2. **Expected:** HTTP 415 and an error toast; `resumeUrl` is unchanged.

### 8.9 Resume privacy
1. With a resume uploaded, leave **Show a download link on my profile** off.
2. Open `/api/portfolio/resume/download?userId=<alice id>` in the anonymous context.
3. **Expected:** 404.
4. Turn the toggle on, reload `/alice/resume`.
5. **Expected:** a working **Download resume** link; the anonymous request above now redirects to a signed Cloudinary URL that serves the PDF.
6. Press **Remove resume**.
7. **Expected:** the file is gone from Cloudinary (check the media library), the columns are null, and `/alice/resume` shows no download link.

### 8.10 Negative — the 13th gallery image
1. As alice, open a showcase editor and add images until the gallery reads **12 of 12**.
2. **Expected:** the gallery file input is disabled; the server also refuses a 13th URL with HTTP 400.

### 8.11 The organization profile is unchanged
1. Open `/organization/weaseln-test-org`.
2. **Expected:** the single scroll it has today — no navigation, and the members list with its role badges.

## 9. Text-to-Audio (Issue #22)

The post page (`/<userId>/<slug>`) exposes a **Listen** panel: server-synthesized audio (`Generate audio` → `<audio controls>`) plus a **Browser voice** fallback (`speechSynthesis`). Both are optional and never block publishing or reading. Default provider is the zero-deps `mock` WAV (tone) — enable VoxCPM via env (see `docs/TTS_EVALUATION.md`).

### 9.1 Public read & initial state

1. As anonymous, visit `/alice/welcome-to-weaseln`.
2. **Expected:** a `Listen` section with text "Convert this post to audio", `Generate audio` and `Browser voice` buttons, no `<audio>` element, no errors. `GET /api/post/audio?postId=<id>` returns `audioStatus: "none"`, `audioUrl: null`.

### 9.2 Anonymous generate is gated

1. In the same anonymous context, `POST /api/post/audio` with `{ postId: "<id>" }` (no cookies).
2. **Expected:** `401 { code: "UNAUTHORIZED", message: "Sign in to generate audio." }`. The page's `Generate audio` button surfaces "Sign in to generate audio." when clicked.

### 9.3 Generate and play (alice, published post)

1. Log in as alice. Visit `/alice/welcome-to-weaseln`. Scroll to `Listen`.
2. Click **Generate audio**.
3. **Expected:** button → `Generating…` (spinner), then `<audio controls>` appears with `src="/audio/<postId>.wav"` and provider label `via mock` + duration. `GET /api/post/audio?postId=<id>` now returns `audioStatus: "ready"`, `audioUrl` non-null. The audio is playable (duration ~ few seconds, audible tone).
4. Reload the page.
5. **Expected:** the `<audio>` element is still there — generation was persisted on `Post.audioUrl`. No second generation needed.

### 9.4 Regenerate

1. As alice, on the same post where audio is `ready`, click **Regenerate**.
2. **Expected:** a new generation starts (spinner), then replaces the existing `audioUrl` with the same path but new file bytes. The count remains 1 file per post.

### 9.5 Browser voice fallback

1. As alice (or anonymous) on any published post, click **Browser voice**.
2. **Expected:** if `speechSynthesis` is available, speech starts; button flips to `Stop`, clicking again cancels. Info toast: "Playing with browser voice (no server cost)." — no server request is made. If `speechSynthesis` is unavailable, a warning is shown.

### 9.6 Unsupported / unavailable states

* **Empty content:** `checkEligibility` rejects posts with <10 chars or >5000 chars → `POST` returns `400 { code: "EMPTY_CONTENT" | "TOO_LONG" }`, UI shows warning. Long posts advise to shorten/split.
* **Unavailable VoxCPM:** with `TTS_PROVIDER=voxcpm` and `VOXCPM_API_URL` unset, `POST` returns `503 { code: "UNAVAILABLE", message: "VoxCPM service is not configured..." }`, UI suggests browser voice.
* **Generation failure:** if the provider throws, post is marked `audioStatus: "failed"` and `audioError` is exposed in the panel's error alert; the post body still renders.
* **Rate limit:** exceed `10/hour per user` or `5/hour per post` → `429 RATE_LIMITED` with `RetryAfter`. UI shows the message; cached `ready` reads do not count toward the limit.

### 9.7 Non-blocking publish/read

1. With TTS misconfigured (`TTS_PROVIDER=voxcpm` but no URL), publish a new QA post at `/new` (§5.1 steps). It must succeed and redirect to `/<user>/<titleId>` with no console 500s. The new post's `Listen` panel still renders (shows `UNAVAILABLE` on generate attempts) and article text still renders.

---

## 10. What a passing QA run looks like

A clean run is:
- `npm run db:seed` succeeds, `npm run dev` (with `ENABLE_DEV_LOGIN=true`) boots without errors.
- Each of the 3 users logs in via `/api/dev-login` and lands authenticated.
- All §3 per-user checks pass.
- All §4 cross-user checks pass.
- All §5 post-creation checks pass.
- All §6 post-customization checks pass.
- All §7 profile-customization checks pass.
- All §8 portfolio-profile checks pass.
- All §9 text-to-audio checks pass.
- No console errors in the browser on the visited routes (Socket.IO connection failures are expected if the standalone Socket.IO server on `ws://localhost:5000` isn't running — they don't block functional correctness).
- No 500s in the server log.

---

## 11. Agent quick-reference

```js
// Minimal helper for Playwright:
async function loginAs(page, email) {
    const res = await page.request.post("http://localhost:3000/api/dev-login", {
        headers: { "content-type": "application/json" },
        data: { email },
    });
    const { url } = await res.json();
    await page.goto(url);
}

// Always run after login:
async function assertLoggedIn(page) {
    const cookies = await page.context().cookies();
    if (!cookies.some((c) => c.name.includes("session-token"))) {
        throw new Error(`login failed for ${page.url()}`);
    }
}

// Read a post's titleId from its current URL:
// /<author>/<titleId> -> "titleId"
// /<author>/<titleId>/edit -> "titleId"
function titleIdFromUrl(url) {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] === "edit" ? parts[parts.length - 2] : parts[parts.length - 1];
}
```

**Seeded emails:** `alice@test.com`, `bob@test.com`, `carol@test.com`.
**Server flag:** `ENABLE_DEV_LOGIN=true` must be set when starting `npm run dev`. Without it, `/api/dev-login` returns 404 and no login is possible.

## 12. MCP server

The MCP endpoint and its OAuth flow need a running server and a real
database, so they are not covered by the unit tests. Run these after
`npm run db:seed` and with `ENABLE_DEV_LOGIN=true npm run dev`.

### Register a client

1. Sign in as alice and open `/settings/mcp-clients`.
2. Create a client named `OpenCode` with the redirect URI
   `http://127.0.0.1:19876/callback` and every permission.
3. The dialog shows the client id and the secret once. Copy both.

The page is reachable two ways: **Settings > MCP clients** in the left nav,
and the link in the last step of the MCP instructions on `/settings/account`.

### A client that identifies itself with a metadata document

OpenCode does this by default: `https://opencode.ai/oauth/opencode/client.json`
is its client id, and it redeems the code with no secret at all. The server
fetches that document, so the check needs outbound HTTPS.

1. Open `http://localhost:3000/.well-known/oauth-protected-resource/api/mcp`
   and check that `resource` and `authorization_servers` name this host.
2. Open `http://localhost:3000/.well-known/oauth-authorization-server` and
   check `client_id_metadata_document_supported: true`.
3. Open the authorize endpoint in the signed-in browser, with OpenCode's
   document as the client id:

   ```
   http://localhost:3000/oauth/authorize?response_type=code&client_id=https://opencode.ai/oauth/opencode/client.json&redirect_uri=http://127.0.0.1:19876/callback&state=xyz&code_challenge=iMnq5o6zALKXGivsnlom_0F5_WYda32GHkxlV7mq7hQ&code_challenge_method=S256
   ```

   The consent screen reads "Allow opencode to use your account?" and carries
   "Approved by opencode.ai" with the warning that the app registered itself.
   The request names no scope, so the grant is all ten permissions. Allow it
   and the browser lands on the loopback address with a `code`.
4. Exchange the code with no `client_secret`:

   ```bash
   curl -X POST http://localhost:3000/oauth/token \
     -H 'content-type: application/x-www-form-urlencoded' \
     -d 'grant_type=authorization_code' \
     -d 'client_id=https://opencode.ai/oauth/opencode/client.json' \
     -d 'code=<code>' \
     -d 'redirect_uri=http://127.0.0.1:19876/callback' \
     -d 'code_verifier=verifier'
   ```

   Expect `200` with an `access_token`.
5. Negative: send the same exchange with the `client_id` of the client
   registered above and no `client_secret`. Expect `401 invalid_client`: only
   a `client_id` that is a metadata document may go secretless.

### Authorize a client

Open the authorize endpoint in the signed-in browser. Replace
`<client id>` with the one from the settings page and use the `code_challenge`
below, whose `code_verifier` is `verifier`:

```
http://localhost:3000/oauth/authorize?response_type=code&client_id=<client id>&redirect_uri=http://127.0.0.1:19876/callback&scope=posts:read&posts:write&state=xyz&code_challenge=iMnq5o6zALKXGivsnlom_0F5_WYda32GHkxlV7mq7hQ&code_challenge_method=S256
```

The consent screen names the client and the permissions. Allow it and the
browser is redirected to the redirect URI with a `code` and the `state`.

The token endpoint recomputes `base64url(sha256(code_verifier))` and compares it
to the stored challenge, so a challenge that was not derived from the verifier
gets past the authorize step and then answers `400 invalid_grant`. The value
above is `base64url(sha256("verifier"))`.

### Exchange the code

```bash
curl -X POST http://localhost:3000/oauth/token \
  -H 'content-type: application/x-www-form-urlencoded' \
  -d 'grant_type=authorization_code' \
  -d 'client_id=<client id>' \
  -d 'client_secret=<secret>' \
  -d 'code=<code>' \
  -d 'redirect_uri=http://127.0.0.1:19876/callback' \
  -d 'code_verifier=verifier'
```

The response carries an `access_token` and a `refresh_token`. Sending the
same code a second time answers `400 invalid_grant`.

### Call the endpoint

```bash
curl -X POST http://localhost:3000/api/mcp \
  -H "authorization: Bearer <access token>" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

The response lists the thirty-six tools. A request without a token answers
`401` with a `WWW-Authenticate` challenge that points at
`/.well-known/oauth-protected-resource/api/mcp`.

A body over 4.5 MB never reaches the app when it is deployed on Vercel: the
platform refuses it first. The app's own cap is 8 MiB, so on that deployment
a resume that reaches an agent is under about 3.4 MiB. The web form has the
same ceiling.

### Write through a tool

Call `whoami` and check that it reports alice. Then call `create_post` with
`contentMarkdown`, open the post in the browser, and check that it renders
the markdown that was sent.

### The profile and portfolio tools

These need a client registered with `profile:read`, `profile:write`,
`portfolio:read` and `portfolio:write`; a client registered before those
existed carries only the first six and answers a scope challenge. The
settings page lists each client's permissions.

1. Call `list_portfolio` and check the shape: `{ showcases: [...], experience: [...] }`.
2. Call `get_profile` and check that it returns the account text and no
   download link.
3. Call `create_showcase` with a title and `layout: "grid"`, then
   `create_item` with the returned id, and open `/settings/portfolio` in the
   browser: the showcase and the project are there.
4. Upload a resume: call `upload_resume` with a small PDF as base64, check
   that the response carries a `proposal`, then call `apply_resume` with it
   and check that the experience list and the headline reached the profile
   page.
5. Call `update_profile` with a new bio and check the settings page shows it.
6. Call `set_resume_visibility` with `isPublic: true`, then `get_resume` and
   confirm the download link works in a signed-out browser.

### The setup instructions

`/settings/account` carries the MCP section. It is what a user reads before
connecting a client, so check it as alice.

1. Open `/settings/account` and scroll to the MCP section, below the API
   keys.
2. The endpoint reads `http://localhost:3000/api/mcp` — the host the browser
   is on, not the configured `BASE_URL`. On a preview deployment it reads
   the preview host.
3. The **Copy the MCP endpoint URL** button puts that URL on the clipboard.
4. The **Copy the MCP client configuration** button puts the OpenCode config
   on the clipboard, with the endpoint filled in and no `oauth` block, no
   `client_id` and no `client_secret`: that snippet is the zero-key form.
5. The last step offers the registered-client config under the **Copy the
   registered-client configuration** button, which does carry `<client id>`
   and `<client secret>` as its two placeholders, and links to
   `/settings/mcp-clients`.
6. All ten permissions are listed with what each one grants.
