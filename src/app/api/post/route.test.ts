import { describe, expect, it, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "./route";
import { DEFAULT_POST_CUSTOMIZATION } from "@/modules/post-customization/validation";

const mockAuth = vi.fn();
const mockPostFindUnique = vi.fn();
const mockPostCreate = vi.fn();
const mockPostUpdate = vi.fn();
const mockUserFindUnique = vi.fn();
const mockDraftDelete = vi.fn();
const mockUploadCloudinary = vi.fn();
const mockGetCloudinaryImage = vi.fn();

vi.mock("@/auth", () => ({ auth: () => mockAuth() }));
vi.mock("@/db", () => {
    const db = {
        post: {
            findUnique: (...args: unknown[]) => mockPostFindUnique(...args),
            create: (...args: unknown[]) => mockPostCreate(...args),
            update: (...args: unknown[]) => mockPostUpdate(...args),
        },
        user: {
            findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
        },
        postDraft: {
            deleteMany: (...args: unknown[]) => mockDraftDelete(...args),
        },
        $queryRaw: vi.fn(),
    };
    return { default: { ...db, $transaction: (write: (_tx: typeof db) => unknown) => write(db) } };
});
vi.mock("@/lib/cloudinary", () => ({
    uploadCloudinary: (...args: unknown[]) => mockUploadCloudinary(...args),
    getCloudinaryImage: (...args: unknown[]) =>
        mockGetCloudinaryImage(...args),
}));
// ponytail: revalidatePath needs a Next request store that a unit test cannot
// provide. Cache invalidation is not what these tests assert, so stub it out
// rather than let it throw past the assertions.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

type PostFields = Record<string, string>;

/**
 * The composer posts multipart FormData, so the tests do too. Every field the
 * route reads unconditionally has to be present or the handler throws before it
 * reaches the branch under test.
 */
function validFields(overrides: PostFields = {}): PostFields {
    return {
        title: "Backgrounds for posts",
        description: "A short description",
        tags: JSON.stringify(["design"]),
        content: JSON.stringify({ type: "doc", content: [] }),
        readPerMinute: "3",
        username: "alice",
        published: "true",
        // The composer stringifies an unpicked cover, and the route's early
        // return keys on that literal — it keeps these tests off the Cloudinary
        // path entirely.
        coverImage: "undefined",
        ...overrides,
    };
}

function postRequest(fields: PostFields): NextRequest {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) {
        body.append(key, value);
    }
    const req = new Request("http://localhost/api/post", {
        method: "POST",
        body,
    });
    return req as unknown as NextRequest;
}

async function callPost(fields: PostFields) {
    return POST(postRequest(fields));
}

function expectNoWrites() {
    expect(mockPostCreate).not.toHaveBeenCalled();
    expect(mockPostUpdate).not.toHaveBeenCalled();
    expect(mockDraftDelete).not.toHaveBeenCalled();
}

describe("POST /api/post", () => {
    beforeEach(() => {
        mockAuth.mockReset();
        mockPostFindUnique.mockReset();
        mockPostCreate.mockReset();
        mockPostUpdate.mockReset();
        mockUserFindUnique.mockReset();
        mockDraftDelete.mockReset();
        mockUploadCloudinary.mockReset();
        mockGetCloudinaryImage.mockReset();
        // The signed-in happy path: no leftover draft, and the create hands
        // back the shape the route selects.
        mockUserFindUnique.mockResolvedValue({ draft: null });
        mockPostCreate.mockResolvedValue({
            id: "post-1",
            titleId: "backgrounds-for-posts-ab12",
            content: { type: "doc", content: [] },
        });
        mockPostUpdate.mockResolvedValue({
            id: "post-1",
            titleId: "backgrounds-for-posts-ab12",
            content: { type: "doc", content: [] },
        });
        mockUploadCloudinary.mockResolvedValue({
            upload: { ok: true },
            metadata: {
                timestamp: 1,
                folder: "post",
                public_id: "post-1_0",
            },
        });
        mockGetCloudinaryImage.mockReturnValue(
            "https://res.cloudinary.com/demo/image/upload/post-1_0.jpg",
        );
    });

    it("rejects an anonymous request with 401 and touches no row", async () => {
        mockAuth.mockResolvedValue(null);

        const res = await callPost(validFields());

        expect(res.status).toBe(401);
        expect(mockPostFindUnique).not.toHaveBeenCalled();
        expect(mockUserFindUnique).not.toHaveBeenCalled();
        expectNoWrites();
    });

    it("rejects a session with no user with 401", async () => {
        // Auth.js can hand back a session object whose `user` is absent; the
        // guard has to treat that as anonymous, not index into it.
        mockAuth.mockResolvedValue({ expires: "2030-01-01T00:00:00.000Z" });

        const res = await callPost(validFields());

        expect(res.status).toBe(401);
        expectNoWrites();
    });

    it("refuses a postId owned by somebody else with 403 and writes nothing", async () => {
        // The authorization hole this covers: a mutation keyed on a
        // caller-supplied postId could let any signed-in
        // user could rewrite any post — including its background — by guessing
        // or reading an id out of a feed response.
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockPostFindUnique.mockResolvedValue({ userId: "bob" });

        const res = await callPost(
            validFields({
                postId: "bobs-post",
                title: "Hijacked",
                customization: JSON.stringify({ backgroundColor: "clay" }),
            }),
        );

        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.error).toBe("Forbidden");
        // Ownership is resolved from the stored row, not from anything the
        // request supplied.
        expect(mockPostFindUnique).toHaveBeenCalledTimes(1);
        expect(mockPostFindUnique.mock.calls[0][0].where).toEqual({
            id: "bobs-post",
        });
        expectNoWrites();
    });

    it("lets an author update their own post by id", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockPostFindUnique.mockResolvedValue({ userId: "alice", organizationId: null });

        const res = await callPost(
            validFields({
                postId: "alices-post",
                customization: JSON.stringify({ backgroundColor: "moss" }),
            }),
        );

        expect(res.status).toBe(200);
        expect(mockPostUpdate).toHaveBeenCalledTimes(1);
        expect(mockPostUpdate.mock.calls[0][0].where).toMatchObject({
            id: "alices-post",
            userId: "alice",
        });
        expect(mockPostCreate).not.toHaveBeenCalled();
    });

    it("returns 403 and preserves the draft when the post write is denied", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockUserFindUnique.mockResolvedValue({ draft: { id: "draft-1" } });
        mockPostCreate.mockRejectedValueOnce({ code: "P2025" });

        const res = await callPost(validFields({ orgId: "org-1" }));

        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ error: "Forbidden" });
        expect(mockDraftDelete).not.toHaveBeenCalled();
        expect(mockUploadCloudinary).not.toHaveBeenCalled();
    });

    it("clears the saved draft after a successful post write", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockUserFindUnique.mockResolvedValue({ draft: { id: "draft-1" } });

        const res = await callPost(validFields());

        expect(res.status).toBe(200);
        expect(mockDraftDelete).toHaveBeenCalledWith({
            where: { id: "draft-1", userId: "alice" },
        });
    });

    it("returns 400 when a content image has no source", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockPostFindUnique.mockResolvedValue(null);
        mockPostCreate.mockResolvedValue({
            id: "post-1",
            titleId: "backgrounds-for-posts-ab12",
            content: {
                type: "doc",
                content: [{ type: "image", attrs: {} }],
            },
        });

        const res = await callPost(
            validFields({
                image_total: "1",
                image_0: "image bytes",
                content: JSON.stringify({
                    type: "doc",
                    content: [{ type: "image", attrs: {} }],
                }),
            }),
        );

        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
            error: "Post content image is missing a source",
        });
        expect(mockUploadCloudinary).toHaveBeenCalledTimes(1);
        expect(mockPostUpdate).not.toHaveBeenCalled();
    });

    it("persists a valid customization payload on create", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockPostFindUnique.mockResolvedValue(null);

        const res = await callPost(
            validFields({
                customization: JSON.stringify({
                    backgroundColor: "moss",
                    backgroundPattern: "dots",
                    backgroundImage: "/covers/cover-1.svg",
                    backgroundFit: "tile",
                }),
            }),
        );

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toBe("backgrounds-for-posts-ab12");

        expect(mockPostCreate).toHaveBeenCalledTimes(1);
        const args = mockPostCreate.mock.calls[0][0];
        const expected = {
            backgroundColor: "moss",
            backgroundPattern: "dots",
            backgroundImage: "/covers/cover-1.svg",
            backgroundFit: "tile",
        };
        // The four columns are scalars, so they sit directly on the payload —
        // no nested create/connect.
        expect(args.data).toMatchObject(expected);
        // The row still belongs to the session user, never to a request field.
        expect(args.data.user.connect).toEqual({ id: "alice" });
        expect(mockPostUpdate).not.toHaveBeenCalled();
    });

    it("persists only the supplied keys of a partial payload", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockPostFindUnique.mockResolvedValue(null);

        const res = await callPost(
            validFields({
                customization: JSON.stringify({ backgroundColor: "fog" }),
            }),
        );

        expect(res.status).toBe(200);
        const args = mockPostCreate.mock.calls[0][0];
        expect(args.data).toMatchObject({
            backgroundColor: "fog",
        });
        expect(args.data).not.toHaveProperty("backgroundPattern");
        expect(args.data).not.toHaveProperty("backgroundImage");
        expect(args.data).not.toHaveProperty("backgroundFit");
    });

    it("rejects an unsupported palette slug with 400 and writes nothing", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });

        const res = await callPost(
            validFields({
                // A CSS colour is exactly what a post must never store: the
                // column holds a palette slug so the stylesheet can supply a
                // light/dark pair.
                customization: JSON.stringify({ backgroundColor: "#ff0000" }),
            }),
        );

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error).toContain("backgroundColor");
        expectNoWrites();
    });

    it("rejects an unsupported pattern slug with 400", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });

        const res = await callPost(
            validFields({
                customization: JSON.stringify({
                    backgroundPattern: "stripes",
                }),
            }),
        );

        expect(res.status).toBe(400);
        expectNoWrites();
    });

    it("rejects a hostile backgroundImage URL with 400 and writes nothing", async () => {
        // The stored URL is interpolated into a CSS `url("…")` token, so a
        // breakout attempt, a foreign origin and a data: payload all have to
        // die at the route rather than at render time.
        const hostile = [
            'javascript:alert("xss")',
            "https://evil.example.com/tracker.png",
            "//evil.example.com/tracker.png",
            "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
            '/covers/a.svg");background:url("https://evil.example.com/x.png',
        ];

        for (const backgroundImage of hostile) {
            mockAuth.mockResolvedValue({ user: { id: "alice" } });

            const res = await callPost(
                validFields({
                    customization: JSON.stringify({ backgroundImage }),
                }),
            );

            expect(res.status, `expected 400 for ${backgroundImage}`).toBe(400);
            const body = await res.json();
            expect(body.error).toContain("backgroundImage");
            expectNoWrites();
        }
    });

    it("rejects a customization field that is not valid JSON with 400", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });

        const res = await callPost(
            validFields({ customization: "{ not json" }),
        );

        expect(res.status).toBe(400);
        expectNoWrites();
    });

    it("still succeeds with no customization field and leaves the columns to their defaults", async () => {
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockPostFindUnique.mockResolvedValue(null);

        const fields = validFields();
        expect(fields.customization).toBeUndefined();
        const res = await callPost(fields);

        expect(res.status).toBe(200);
        expect(mockPostCreate).toHaveBeenCalledTimes(1);
        const args = mockPostCreate.mock.calls[0][0];
        // A client that predates this feature sends no field, so the route
        // contributes no keys and the schema `@default`s write the default
        // customization on create — while an existing row keeps the background
        // it already has. Either way the post renders exactly as it did before.
        for (const column of Object.keys(DEFAULT_POST_CUSTOMIZATION)) {
            expect(args.data).not.toHaveProperty(column);
        }
        expect(mockPostUpdate).not.toHaveBeenCalled();
    });

    it('treats the literal string "undefined" as no customization', async () => {
        // The composer stringifies optional fields, so an unpicked background
        // arrives as "undefined" rather than as an absent field.
        mockAuth.mockResolvedValue({ user: { id: "alice" } });
        mockPostFindUnique.mockResolvedValue(null);

        const res = await callPost(validFields({ customization: "undefined" }));

        expect(res.status).toBe(200);
        const args = mockPostCreate.mock.calls[0][0];
        for (const column of Object.keys(DEFAULT_POST_CUSTOMIZATION)) {
            expect(args.data).not.toHaveProperty(column);
        }
        expect(mockPostUpdate).not.toHaveBeenCalled();
    });
});
