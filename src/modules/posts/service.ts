import prisma from "@/db";
import { Prisma } from "@/generated/prisma/client";
import { slugifyWithSuffix } from "@/utils/slug";
import {
    validatePostCustomizationInput,
} from "@/modules/post-customization/validation";

export type PostActor = { userId: string };

export type PostSummary = {
    id: string;
    title: string;
    titleId: string;
    published: boolean;
    createdAt: Date;
    authorUsername: string | null;
    organizationId: string | null;
    userId: string;
};

export type CreatePostInput = {
    title: string;
    description: string;
    content: unknown;
    tags: string[];
    readPerMinute: number;
    published: boolean;
    organizationId?: string | null;
    /**
     * The four design fields, unvalidated. They are validated here because a
     * value that arrives from a request or a model is never typed.
     */
    customization?: unknown;
    /** An allowlisted cover image URL. */
    coverImage?: string | null;
};

export type UpdatePostInput = CreatePostInput & { postId: string };

export type PostSort =
    | "recent"
    | "unpublished"
    | "most-views"
    | "most-reactions"
    | "most-comments";

export type ListPostsFilters = {
    published?: boolean;
    organizationId?: string;
    q?: string;
    cursor?: string;
    sort?: PostSort;
};

/**
 * A row that does not exist is how Prisma reports "the predicate you gave me
 * matched nothing" — which for these writes means "not yours".
 */
function isNotFound(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "P2025"
    );
}

export class PostWriteForbiddenError extends Error {
    constructor() {
        super("Not authorized");
    }
}

function organizationMembership(userId: string) {
    return {
        OR: [
            { ownerId: userId },
            { admins: { some: { id: userId } } },
            { members: { some: { id: userId } } },
        ],
    };
}

function publishablePost(userId: string) {
    return {
        OR: [
            { organizationId: null },
            { organization: organizationMembership(userId) },
        ],
    };
}

async function withOrganizationPostWrite<T>(
    actor: PostActor,
    input: { postId?: string; organizationId?: string | null; published: boolean },
    write: (_db: Prisma.TransactionClient, _storedOrganizationId?: string | null) => Promise<T>,
): Promise<T> {
    if (!input.organizationId && !(input.postId && input.published)) {
        return write(prisma);
    }
    return prisma.$transaction(async (tx) => {
        let storedOrganizationId: string | null | undefined;
        if (!input.organizationId && input.postId) {
            const stored = await tx.post.findUnique({
                where: { id: input.postId, userId: actor.userId },
                select: { organizationId: true },
            });
            if (!stored) throw new PostWriteForbiddenError();
            storedOrganizationId = stored.organizationId;
        }
        const organizationId = input.organizationId || storedOrganizationId;
        if (organizationId) {
            // Revocations explicitly update this row in their membership write.
            // Hold it until the post write commits so revocation cannot overtake it.
            await tx.$queryRaw`
                SELECT id FROM organizations."Organization"
                WHERE id = ${organizationId} FOR SHARE
            `;
        }
        return write(tx, storedOrganizationId);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

/**
 * The four customization columns are scalars, so a partial payload contributes
 * only the keys it names. An absent payload contributes none, which leaves an
 * existing row's background alone.
 */
function postData(input: CreatePostInput) {
    const customization = input.customization
        ? validatePostCustomizationInput(input.customization)
        : {};
    return {
        title: input.title,
        description: input.description,
        content: input.content as Prisma.InputJsonValue,
        tags: input.tags,
        readPerMinute: input.readPerMinute,
        published: input.published,
        ...(input.coverImage && { coverImage: input.coverImage }),
        ...customization,
    };
}

export async function createPost(
    actor: PostActor,
    input: CreatePostInput,
): Promise<{ id: string; titleId: string; content: unknown }> {
    const author = await prisma.user.findUnique({
        where: { id: actor.userId },
        select: { name: true, image: true, username: true },
    });
    try {
        const post = await withOrganizationPostWrite(actor, input, (db) =>
            db.post.create({
                data: {
                    ...postData(input),
                    author: author?.name ?? "",
                    authorImage: author?.image ?? "",
                    authorUsername: author?.username ?? null,
                    titleId: slugifyWithSuffix(input.title),
                    user: { connect: { id: actor.userId } },
                    ...(input.organizationId && {
                        organization: {
                            connect: {
                                id: input.organizationId,
                                ...organizationMembership(actor.userId),
                            },
                        },
                    }),
                },
                select: { id: true, content: true, titleId: true },
            }),
        );
        return { id: post.id, titleId: post.titleId, content: post.content };
    } catch (error) {
        if (isNotFound(error)) throw new PostWriteForbiddenError();
        throw error;
    }
}

export async function updatePost(
    actor: PostActor,
    input: UpdatePostInput,
): Promise<{ id: string; titleId: string; content: unknown }> {
    try {
        const post = await withOrganizationPostWrite(
            actor,
            input,
            (db, storedOrganizationId) => db.post.update({
                where: {
                    id: input.postId,
                    userId: actor.userId,
                    ...(storedOrganizationId !== undefined && {
                        organizationId: storedOrganizationId,
                        ...publishablePost(actor.userId),
                    }),
                },
                data: {
                    ...postData(input),
                    ...(input.organizationId && {
                        organization: {
                            connect: {
                                id: input.organizationId,
                                ...organizationMembership(actor.userId),
                            },
                        },
                    }),
                },
                select: { id: true, content: true, titleId: true },
            }),
        );
        return { id: post.id, titleId: post.titleId, content: post.content };
    } catch (error) {
        if (isNotFound(error)) throw new PostWriteForbiddenError();
        throw error;
    }
}

export async function listPosts(
    actor: PostActor,
    filters: ListPostsFilters,
): Promise<PostSummary[]> {
    const where: Prisma.PostWhereInput = {};

    if (filters.organizationId) {
        // An organization's posts are readable by the people in it. The
        // membership check lives here, not in the caller, so every path to
        // this function is covered by it.
        const organization = await prisma.organization.findUnique({
            where: { id: filters.organizationId },
            select: {
                ownerId: true,
                admins: { select: { id: true } },
                members: { select: { id: true } },
            },
        });
        const belongs = organization
            ? organization.ownerId === actor.userId ||
              organization.admins.some((admin) => admin.id === actor.userId) ||
              organization.members.some(
                  (member) => member.id === actor.userId,
              )
            : false;
        if (!belongs) return [];
        where.organizationId = filters.organizationId;
    } else {
        where.userId = actor.userId;
    }

    if (filters.published !== undefined) where.published = filters.published;
    if (filters.q) {
        where.OR = [
            { title: { contains: filters.q, mode: "insensitive" } },
            {
                description: {
                    contains: filters.q,
                    mode: "insensitive",
                },
            },
        ];
    }

    let orderBy: Prisma.PostOrderByWithRelationInput = { createdAt: "desc" };
    if (filters.sort === "unpublished") {
        where.published = false;
    } else if (filters.sort === "most-views") {
        orderBy = { views: { _count: "desc" } };
    } else if (filters.sort === "most-reactions") {
        orderBy = { reactions: { _count: "desc" } };
    } else if (filters.sort === "most-comments") {
        orderBy = { comments: { _count: "desc" } };
    }

    return prisma.post.findMany({
        where,
        orderBy,
        take: 50,
        ...(filters.cursor && { cursor: { id: filters.cursor }, skip: 1 }),
        select: {
            id: true,
            title: true,
            titleId: true,
            published: true,
            createdAt: true,
            authorUsername: true,
            organizationId: true,
            // The manage table links to the post by author, and falls back to
            // this id when the author has no username.
            userId: true,
        },
    });
}

export async function setPostPublished(
    actor: PostActor,
    input: { postId: string; published: boolean },
): Promise<void> {
    try {
        await withOrganizationPostWrite(
            actor,
            input,
            (db, storedOrganizationId) => db.post.update({
                where: {
                    id: input.postId,
                    userId: actor.userId,
                    ...(storedOrganizationId !== undefined && {
                        organizationId: storedOrganizationId,
                        ...publishablePost(actor.userId),
                    }),
                },
                data: { published: input.published },
            }),
        );
    } catch (error) {
        if (isNotFound(error)) throw new PostWriteForbiddenError();
        throw error;
    }
}

export async function deletePost(
    actor: PostActor,
    input: { postId: string },
): Promise<void> {
    try {
        await prisma.post.delete({
            where: { id: input.postId, userId: actor.userId },
        });
    } catch (error) {
        if (isNotFound(error)) throw new Error("Not authorized");
        throw error;
    }
}

/**
 * The four design columns on their own, so a design change does not have to
 * carry the whole post.
 */
export async function setPostCustomization(
    actor: PostActor,
    input: { postId: string; customization: unknown },
): Promise<void> {
    const customization = validatePostCustomizationInput(input.customization);
    try {
        await prisma.post.update({
            where: { id: input.postId, userId: actor.userId },
            data: { ...customization },
        });
    } catch (error) {
        if (isNotFound(error)) throw new Error("Not authorized");
        throw error;
    }
}

/**
 * A post is readable when the caller wrote it, when it belongs to an
 * organization the caller belongs to, or when it is published, which the
 * public site already serves to anyone.
 */
export async function getPost(
    actor: PostActor,
    input: { postId: string },
): Promise<{
    id: string;
    title: string;
    description: string;
    tags: string[];
    content: unknown;
    published: boolean;
    readPerMinute: number;
    organizationId: string | null;
    authorUsername: string | null;
    createdAt: Date;
}> {
    const post = await prisma.post.findUnique({
        where: { id: input.postId },
        select: {
            id: true,
            title: true,
            description: true,
            tags: true,
            content: true,
            published: true,
            readPerMinute: true,
            organizationId: true,
            authorUsername: true,
            createdAt: true,
            userId: true,
            organization: {
                select: {
                    ownerId: true,
                    admins: { select: { id: true } },
                    members: { select: { id: true } },
                },
            },
        },
    });
    if (!post) throw new Error("Post not found");

    const authored = post.userId === actor.userId;
    const inOrganization = post.organization
        ? post.organization.ownerId === actor.userId ||
          post.organization.admins.some(
              (admin) => admin.id === actor.userId,
          ) ||
          post.organization.members.some(
              (member) => member.id === actor.userId,
          )
        : false;
    if (!authored && !inOrganization && !post.published) {
        throw new Error("Post not found");
    }

    return {
        id: post.id,
        title: post.title,
        description: post.description,
        tags: post.tags,
        content: post.content,
        published: post.published,
        readPerMinute: post.readPerMinute,
        organizationId: post.organizationId,
        authorUsername: post.authorUsername,
        createdAt: post.createdAt,
    };
}
