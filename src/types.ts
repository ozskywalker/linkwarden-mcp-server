// Linkwarden API data models

export interface LinkwardenLink {
  id: number;
  name: string;
  type: string;
  description: string;
  url: string;
  preview?: string;
  image?: string;
  pdf?: string;
  readable?: string;
  monolith?: string;
  collectionId: number;
  collection?: LinkwardenCollection;
  tags?: LinkwardenTag[];
  createdById: number;
  pinnedBy?: { id: number }[];
  createdAt: string;
  updatedAt: string;
}

export interface LinkwardenCollection {
  id: number;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  iconWeight?: string;
  parentId?: number;
  parent?: LinkwardenCollection;
  isPublic: boolean;
  ownerId: number;
  members?: LinkwardenCollectionMember[];
  createdAt: string;
  updatedAt: string;
}

export interface LinkwardenTag {
  id: number;
  name: string;
  ownerId: number;
  createdAt: string;
  updatedAt: string;
}

export interface LinkwardenUser {
  id: number;
  name: string;
  email: string;
  username: string;
  createdAt: string;
  updatedAt: string;
}

export enum SortOrder {
  DateNewestFirst = 0,
  DateOldestFirst = 1,
  NameAZ = 2,
  NameZA = 3,
}

export interface LinksQueryParams {
  cursor?: number;
  sort?: SortOrder;
  collectionId?: number;
  tagId?: number;
  pinnedOnly?: boolean;
  searchQueryString?: string;
  searchByName?: boolean;
  searchByUrl?: boolean;
  searchByDescription?: boolean;
  searchByTextContent?: boolean;
  searchByTags?: boolean;
}

export interface PaginatedLinks {
  response: LinkwardenLink[];
}

// Shape accepted by POST /api/v1/links (PostLinkSchema in Linkwarden).
// NOTE: the collection must be an OBJECT — a top-level `collectionId` is not in
// the schema and is silently stripped by zod, which is why links used to land
// in the default collection no matter what was requested.
export interface CreateLinkPayload {
  type?: "url" | "pdf" | "image";
  url?: string;
  name?: string;
  description?: string;
  collection?: { id?: number; name?: string };
  tags?: { id?: number; name: string }[];
}

// Shape required by PUT /api/v1/links/:id (UpdateLinkSchema in Linkwarden).
// `id`, `collection` and `tags` are REQUIRED (not partial): the controller
// rewrites name/description from the payload, so omitted fields are blanked
// and an omitted url fails the "Invalid URL" check. Always send a full object.
export interface UpdateLinkPayload {
  id: number;
  name?: string | null;
  url?: string | null;
  description?: string | null;
  icon?: string | null;
  iconWeight?: string | null;
  color?: string | null;
  collection: { id: number; ownerId: number };
  tags: { id?: number; name: string }[];
  pinnedBy?: { id?: number }[];
}

export interface LinkwardenCollectionMember {
  id?: number;
  userId: number;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

// Shape accepted by POST /api/v1/collections (PostCollectionSchema).
// isPublic is NOT accepted here — set it with a follow-up update.
export interface CreateCollectionPayload {
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  iconWeight?: string;
  parentId?: number;
}

// Shape required by PUT /api/v1/collections/:id (UpdateCollectionSchema).
// `id`, `name` and `members` are required; members are replaced wholesale, so
// always pass the collection's existing members back.
export interface UpdateCollectionPayload {
  id: number;
  name: string;
  description?: string;
  color?: string;
  isPublic?: boolean;
  icon?: string | null;
  iconWeight?: string | null;
  parentId?: number | "root" | null;
  members: { userId: number; canCreate: boolean; canUpdate: boolean; canDelete: boolean }[];
  propagateToSubcollections?: boolean;
}

export interface UpdateTagPayload {
  name: string;
}

export enum ResponseFormat {
  MARKDOWN = "markdown",
  JSON = "json",
}
