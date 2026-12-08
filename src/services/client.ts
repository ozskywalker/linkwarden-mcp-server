import axios, { AxiosError, AxiosInstance } from "axios";
import type {
  CreateCollectionPayload,
  CreateLinkPayload,
  LinkwardenCollection,
  LinkwardenLink,
  LinkwardenTag,
  LinkwardenUser,
  LinksQueryParams,
  PaginatedLinks,
  UpdateCollectionPayload,
  UpdateLinkPayload,
  UpdateTagPayload,
} from "../types.js";

let client: AxiosInstance | null = null;

export function getClient(): AxiosInstance {
  if (client) return client;

  const baseURL = process.env.LINKWARDEN_BASE_URL;
  const token = process.env.LINKWARDEN_API_TOKEN;

  if (!baseURL) {
    throw new Error(
      "LINKWARDEN_BASE_URL environment variable is required (e.g. https://your-linkwarden.example.com)"
    );
  }
  if (!token) {
    throw new Error(
      "LINKWARDEN_API_TOKEN environment variable is required. Generate one at Settings > Access Tokens."
    );
  }

  client = axios.create({
    baseURL: `${baseURL.replace(/\/$/, "")}/api/v1`,
    timeout: 30000,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
  });

  return client;
}

export function handleApiError(error: unknown): string {
  if (error instanceof AxiosError) {
    if (error.response) {
      const status = error.response.status;
      // Linkwarden returns { response: "<message>" } for errors and
      // { error: "<message>" } for some middleware failures — surface both,
      // otherwise every 400 collapses into an unhelpful generic message.
      const body = error.response.data as Record<string, unknown> | null;
      const raw =
        body && typeof body === "object"
          ? body.response ?? body.error ?? body.message
          : undefined;
      const detail = typeof raw === "string" && raw.length > 0 ? ` — ${raw}` : "";
      switch (status) {
        case 400:
          return `Error: Bad request${detail}.`;
        case 401:
          return `Error: Unauthorized${detail}. Check that LINKWARDEN_API_TOKEN is valid and that the target collection belongs to the token's user.`;
        case 403:
          return `Error: Forbidden${detail}.`;
        case 404:
          return `Error: Resource not found${detail}. Check the ID is correct.`;
        case 409:
          return `Error: Conflict${detail}.`;
        case 429:
          return "Error: Rate limit exceeded. Please wait before making more requests.";
        default:
          return `Error: API request failed with status ${status}${detail}.`;
      }
    } else if (error.code === "ECONNABORTED") {
      return "Error: Request timed out. Check that LINKWARDEN_BASE_URL is reachable.";
    } else if (error.code === "ECONNREFUSED") {
      return "Error: Connection refused. Check that LINKWARDEN_BASE_URL is correct and the server is running.";
    }
  }
  return `Error: ${error instanceof Error ? error.message : String(error)}`;
}

// --- Links ---

export async function listLinks(params: LinksQueryParams): Promise<LinkwardenLink[]> {
  const c = getClient();
  const queryParams: Record<string, unknown> = {};
  if (params.cursor !== undefined) queryParams.cursor = params.cursor;
  if (params.sort !== undefined) queryParams.sort = params.sort;
  if (params.collectionId !== undefined) queryParams.collectionId = params.collectionId;
  if (params.tagId !== undefined) queryParams.tagId = params.tagId;
  if (params.pinnedOnly) queryParams.pinnedOnly = true;
  if (params.searchQueryString) queryParams.searchQueryString = params.searchQueryString;
  if (params.searchByName !== undefined) queryParams.searchByName = params.searchByName;
  if (params.searchByUrl !== undefined) queryParams.searchByUrl = params.searchByUrl;
  if (params.searchByDescription !== undefined) queryParams.searchByDescription = params.searchByDescription;
  if (params.searchByTextContent !== undefined) queryParams.searchByTextContent = params.searchByTextContent;
  if (params.searchByTags !== undefined) queryParams.searchByTags = params.searchByTags;

  const res = await c.get<PaginatedLinks>("/links", { params: queryParams });
  return res.data.response;
}

export async function getLink(id: number): Promise<LinkwardenLink> {
  const c = getClient();
  const res = await c.get<{ response: LinkwardenLink }>(`/links/${id}`);
  return res.data.response;
}

export async function createLink(payload: CreateLinkPayload): Promise<LinkwardenLink> {
  const c = getClient();
  const res = await c.post<{ response: LinkwardenLink }>("/links", payload);
  return res.data.response;
}

export async function updateLink(id: number, payload: UpdateLinkPayload): Promise<LinkwardenLink> {
  const c = getClient();
  const res = await c.put<{ response: LinkwardenLink }>(`/links/${id}`, payload);
  return res.data.response;
}

export async function deleteLink(id: number): Promise<void> {
  const c = getClient();
  await c.delete(`/links/${id}`);
}

// --- Current user ---

// GET /api/v1/users/me — needed for pinnedBy semantics (connect/disconnect use
// the acting user's id) and for diagnostics.
export async function getMe(): Promise<LinkwardenUser & { id: number }> {
  const c = getClient();
  const res = await c.get<{ response: LinkwardenUser }>("/users/me");
  return res.data.response;
}

// --- Tag name canonicalisation ---

// Linkwarden matches tags by exact (name, ownerId). Users and models tend to
// re-case names ("AI Research" vs "Ai Research"), which silently creates
// duplicate tags. Look each requested name up with the server-side `search`
// filter (cheap — one page per name instead of walking 1300+ tags) and return
// the canonical spelling + id when an exact case-insensitive match exists.
// Unknown names pass through unchanged: POST /links and PUT /links/:id both
// use connectOrCreate, so a name-only tag is created on the fly.
export async function resolveTagNames(
  names: string[]
): Promise<{ id?: number; name: string }[]> {
  const trimmed: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (name.length === 0 || seen.has(key)) continue;
    seen.add(key);
    trimmed.push(name);
  }
  if (trimmed.length === 0) return [];

  const out: { id?: number; name: string }[] = [];
  for (const name of trimmed) {
    try {
      const candidates = await listTags({ search: name });
      const exact =
        candidates.find((t) => t.name.toLowerCase() === name.toLowerCase()) ??
        candidates.find((t) => t.name.toLowerCase().trim() === name.toLowerCase());
      out.push(exact ? { id: exact.id, name: exact.name } : { name });
    } catch {
      // Tag lookup is best-effort: fall back to the raw name; connectOrCreate
      // still creates or links it correctly.
      out.push({ name });
    }
  }

  return out;
}

// --- Collections ---

export async function listCollections(): Promise<LinkwardenCollection[]> {
  const c = getClient();
  const res = await c.get<{ response: LinkwardenCollection[] }>("/collections");
  return res.data.response;
}

export async function getCollection(id: number): Promise<LinkwardenCollection> {
  const c = getClient();
  const res = await c.get<{ response: LinkwardenCollection }>(`/collections/${id}`);
  return res.data.response;
}

export async function createCollection(payload: CreateCollectionPayload): Promise<LinkwardenCollection> {
  const c = getClient();
  const res = await c.post<{ response: LinkwardenCollection }>("/collections", payload);
  return res.data.response;
}

export async function updateCollection(id: number, payload: UpdateCollectionPayload): Promise<LinkwardenCollection> {
  const c = getClient();
  const res = await c.put<{ response: LinkwardenCollection }>(`/collections/${id}`, payload);
  return res.data.response;
}

export async function deleteCollection(id: number): Promise<void> {
  const c = getClient();
  await c.delete(`/collections/${id}`);
}

// --- Tags ---

// Linkwarden is inconsistent here: /collections and /links return
// { response: [...] } while /tags returns { data: { tags: [...], nextCursor } }.
// Normalise every shape so a backend change can never produce an empty or
// undefined tool result (which the MCP client rejects as invalid).
interface TagPage {
  tags: LinkwardenTag[];
  nextCursor: number | null;
}

function unwrapTagPage(body: unknown): TagPage {
  const b = body as Record<string, any> | null | undefined;
  const raw =
    b?.data?.tags ?? b?.response ?? b?.tags ?? b?.data;
  const tags = Array.isArray(raw) ? (raw as LinkwardenTag[]) : null;
  if (!tags) {
    throw new Error(
      `Unexpected /tags response shape (keys: ${b && typeof b === "object" ? Object.keys(b).join(",") : typeof b})`
    );
  }
  const nextCursorRaw = b?.data?.nextCursor ?? b?.nextCursor ?? null;
  const nextCursor =
    typeof nextCursorRaw === "number" ? nextCursorRaw : null;
  return { tags, nextCursor };
}

function unwrapTag(body: unknown): LinkwardenTag {
  const b = body as Record<string, any> | null | undefined;
  const candidates = [b?.response, b?.data?.tag, b?.tag, b?.data];
  for (const c of candidates) {
    if (c && typeof c === "object" && !Array.isArray(c)) return c as LinkwardenTag;
  }
  throw new Error(
    `Unexpected /tags/{id} response shape (keys: ${b && typeof b === "object" ? Object.keys(b).join(",") : typeof b})`
  );
}

// GET /tags is cursor-paginated at PAGINATION_TAKE_COUNT (50 by default) and
// returns { data: { tags, nextCursor } }. Reading only the first page silently
// hides every older tag — which made tag lookups miss existing tags and
// re-create them as case-variant duplicates. Walk every page.
export async function listTags(
  opts: { search?: string; cursor?: number } = {}
): Promise<LinkwardenTag[]> {
  const c = getClient();
  const all: LinkwardenTag[] = [];
  let cursor = opts.cursor;
  const seen = new Set<number>();

  for (let page = 0; page < 500; page++) {
    const params: Record<string, unknown> = {};
    if (cursor !== undefined) params.cursor = cursor;
    if (opts.search) params.search = opts.search;

    const res = await c.get("/tags", { params });
    const { tags, nextCursor } = unwrapTagPage(res.data);
    for (const t of tags) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        all.push(t);
      }
    }
    if (!nextCursor || tags.length === 0 || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  return all;
}

// Single page, for callers that want the server's own page boundaries.
export async function listTagsPage(
  opts: { search?: string; cursor?: number } = {}
): Promise<{ tags: LinkwardenTag[]; nextCursor: number | null }> {
  const c = getClient();
  const params: Record<string, unknown> = {};
  if (opts.cursor !== undefined) params.cursor = opts.cursor;
  if (opts.search) params.search = opts.search;
  const res = await c.get("/tags", { params });
  return unwrapTagPage(res.data);
}

export async function updateTag(id: number, payload: UpdateTagPayload): Promise<LinkwardenTag> {
  const c = getClient();
  const res = await c.put(`/tags/${id}`, payload);
  return unwrapTag(res.data);
}

export async function deleteTag(id: number): Promise<void> {
  const c = getClient();
  await c.delete(`/tags/${id}`);
}
