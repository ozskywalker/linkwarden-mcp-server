#!/usr/bin/env node
/**
 * Smoke test for linkwarden-mcp-server.
 *
 * Spawns the built server over stdio, runs the MCP handshake, asserts the tool
 * surface, and exercises read-only tools against a live Linkwarden instance.
 *
 * Required env:
 *   LINKWARDEN_API_TOKEN  Linkwarden API token
 *   LINKWARDEN_BASE_URL   e.g. https://linkwarden.longbranch.lwalker.me
 *
 * Exit codes: 0 pass, 1 assertion failure, 2 missing env / spawn failure.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const EXPECTED_TOOLS = [
  "linkwarden_create_collection",
  "linkwarden_create_link",
  "linkwarden_delete_collection",
  "linkwarden_delete_link",
  "linkwarden_delete_tag",
  "linkwarden_get_link",
  "linkwarden_list_collections",
  "linkwarden_list_links",
  "linkwarden_list_tags",
  "linkwarden_rename_tag",
  "linkwarden_update_collection",
  "linkwarden_update_link",
];

const fails = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) fails.push(name);
}

const token = process.env.LINKWARDEN_API_TOKEN;
const baseUrl = process.env.LINKWARDEN_BASE_URL;
if (!token || !baseUrl) {
  console.error("missing LINKWARDEN_API_TOKEN and/or LINKWARDEN_BASE_URL");
  process.exit(2);
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [new URL("../dist/index.js", import.meta.url).pathname],
  env: { ...process.env },
  stderr: "pipe",
});

let client;
try {
  client = new Client({ name: "linkwarden-smoke", version: "1.0.1" }, { capabilities: {} });
  await client.connect(transport);
  check("stdio handshake (initialize)", true, `server=${client.getServerVersion()?.name}@${client.getServerVersion()?.version}`);
} catch (err) {
  console.error("spawn/initialize failed:", err?.message ?? err);
  process.exit(2);
}

try {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  check("tools/list count == 12", names.length === 12, `got ${names.length}`);
  const missing = EXPECTED_TOOLS.filter((n) => !names.includes(n));
  check("tool surface matches", missing.length === 0, missing.length ? `missing ${missing.join(",")}` : "all present");
  const noSchema = tools.filter((t) => !t.inputSchema || t.inputSchema.type !== "object").map((t) => t.name);
  check("every tool has an object inputSchema", noSchema.length === 0, noSchema.join(",") || "ok");

  // Read-only live calls
  const collections = await client.callTool({ name: "linkwarden_list_collections", arguments: { response_format: "json" } });
  const cText = collections.content?.map((c) => c.text ?? "").join("\n") ?? "";
  let cJson;
  try {
    cJson = JSON.parse(cText);
  } catch {
    cJson = null;
  }
  check("list_collections returns JSON", !!cJson, cText.slice(0, 120).replace(/\n/g, " "));
  const cArr = Array.isArray(cJson) ? cJson : cJson?.data;
  check("list_collections returned >=1 collection", Array.isArray(cArr) && cArr.length > 0, `${Array.isArray(cArr) ? cArr.length : "?"} collections`);
  check("collection shape (id+name)", Array.isArray(cArr) && cArr.every((c) => typeof c?.id === "number" && typeof c?.name === "string"), "");

  const tags = await client.callTool({ name: "linkwarden_list_tags", arguments: { response_format: "json" } });
  const tText = tags.content?.map((c) => c.text ?? "").join("\n") ?? "";
  let tJson;
  try {
    tJson = JSON.parse(tText);
  } catch {
    tJson = null;
  }
  check("list_tags returns JSON", !!tJson, tText.slice(0, 120).replace(/\n/g, " "));
  const tagsEnv = Array.isArray(tJson)
    ? { count: tJson.length, returned: tJson.length, truncated: false, tags: tJson }
    : tJson;
  check("list_tags envelope shape", !!tagsEnv && Array.isArray(tagsEnv.tags) && typeof tagsEnv.count === "number",
    tagsEnv ? `count=${tagsEnv.count} returned=${tagsEnv.returned} truncated=${tagsEnv.truncated}` : "");
  check("tag shape (id+name)", Array.isArray(tagsEnv?.tags) && tagsEnv.tags.every((t) => typeof t?.id === "number" && typeof t?.name === "string"), "");
  // GET /tags is cursor-paginated at 50; the tool must walk every page.
  check("list_tags paginates past the first page", (tagsEnv?.count ?? 0) > 50, `count=${tagsEnv?.count} (page size is 50)`);
  // A mixed-case tag that lives beyond the first page, found through the
  // server-side search filter — proves old tags are reachable and canonicalised
  const oldTagsRes = await client.callTool({
    name: "linkwarden_list_tags",
    arguments: { search: "incident", response_format: "json" },
  });
  let oldTag = null;
  try {
    const raw = oldTagsRes.content?.map((c) => c.text ?? "").join("\n") ?? "";
    const env = JSON.parse(raw);
    oldTag = (env.tags ?? []).find((t) => t.name === "Incident Response") ?? null;
  } catch { /* noop */ }
  check("list_tags search finds an older tag", !!oldTag, oldTag ? `id=${oldTag.id} "${oldTag.name}"` : "not found");

  // list_links returns a paginated envelope: {count, cursor, next_cursor, has_more, links[]}
  const links = await client.callTool({ name: "linkwarden_list_links", arguments: { response_format: "json" } });
  const lText = links.content?.map((c) => c.text ?? "").join("\n") ?? "";
  let lJson;
  try {
    lJson = JSON.parse(lText);
  } catch {
    lJson = null;
  }
  check("list_links returns JSON", !!lJson, lText.slice(0, 120).replace(/\n/g, " "));
  check("list_links envelope shape", !!lJson && Array.isArray(lJson.links) && typeof lJson.count === "number" && typeof lJson.has_more === "boolean", lJson ? `count=${lJson.count} has_more=${lJson.has_more}` : "");
  check("list_links returns the full page (no truncation)", !!lJson && lJson.truncated !== true && lJson.returned >= lJson.links.length, lJson ? `returned=${lJson.returned} count=${lJson.count} truncated=${lJson.truncated}` : "");
  const lArr = lJson?.links ?? [];
  check("links carry numeric id", lArr.length > 0 && lArr.every((l) => typeof l?.id === "number"), `${lArr.length} links`);
  const urlLinks = lArr.filter((l) => l?.type === "url");
  check("url-type links carry a url", urlLinks.length > 0 && urlLinks.every((l) => typeof l?.url === "string" && l.url.length > 0), `${urlLinks.length} url-type`);

  // Enum validation must be enforced by the zod schema (zod v4 behaviour check)
  let rejected = false;
  try {
    const bad = await client.callTool({ name: "linkwarden_list_links", arguments: { sort: 99 } });
    rejected = bad.isError === true;
  } catch {
    rejected = true;
  }
  check("invalid enum rejected by schema validation", rejected, "sort=99");

  // Read a single link if any exist (exercises get_link)
  const firstId = lArr[0]?.id;
  if (typeof firstId === "number") {
    const one = await client.callTool({ name: "linkwarden_get_link", arguments: { id: firstId, response_format: "json" } });
    check("get_link on a real id", !one.isError, `id=${firstId}`);
  } else {
    console.log("SKIP  get_link — no links in account");
  }

  // ---- write path (create/update/delete, isolated fixtures) ----
  const runTag = `smoke-${Date.now().toString(36)}`;
  const txt = (r) => (r.content?.map((c) => c.text ?? "").join("\n") ?? "");
  const parseColId = (r) => {
    const m = txt(r).match(/\(ID: (\d+)\)/);
    return m ? Number(m[1]) : null;
  };
  const getJson = async (id) => {
    const r = await client.callTool({ name: "linkwarden_get_link", arguments: { id, response_format: "json" } });
    try { return JSON.parse(txt(r)); } catch { return null; }
  };

  // create_collection (incl. is_public follow-up)
  const mkCol = await client.callTool({
    name: "linkwarden_create_collection",
    arguments: { name: `smoke-${runTag}`, description: "smoke test collection", is_public: false },
  });
  const colId = mkCol.isError ? null : parseColId(mkCol);
  check("create_collection returns an id", typeof colId === "number", txt(mkCol).slice(0, 120).replace(/\n/g, " "));

  if (colId) {
    // create_link into that collection, with a lower-cased tag that already
    // exists in a different case (canonicalisation check)
    const mkLink = await client.callTool({
      name: "linkwarden_create_link",
      arguments: {
        url: `https://example.com/${runTag}`,
        name: `smoke link ${runTag}`,
        description: "created by smoke test",
        collection_id: colId,
        tags: [runTag, "agentic", ...(oldTag ? [oldTag.name.toLowerCase()] : [])],
      },
    });
    const linkId = mkLink.isError ? null : Number(txt(mkLink).match(/ID: (\d+)/)?.[1]);
    // Canonical names after resolution: Agentic + oldTag's exact spelling + runTag
    const expectedTags = [...new Set([runTag, "Agentic", ...(oldTag ? [oldTag.name] : [])])];
    check("create_link honours collection_id", typeof linkId === "number", txt(mkLink).slice(0, 140).replace(/\n/g, " "));

    if (typeof linkId === "number") {
      const created = await getJson(linkId);
      check("created link lands in the requested collection", created?.collectionId === colId, `collectionId=${created?.collectionId} expected=${colId}`);
      const tagNames = (created?.tags ?? []).map((t) => t.name);
      check("create_link applied tags", tagNames.includes(runTag), tagNames.join(",") || "none");
      check("tag casing canonicalised to existing tag", tagNames.includes("Agentic") && !tagNames.includes("agentic"), tagNames.join(","));
      if (oldTag) {
        check("older mixed-case tag canonicalised, no duplicate created",
          tagNames.includes(oldTag.name) && !tagNames.includes(oldTag.name.toLowerCase()),
          `tag="${oldTag.name}" (id ${oldTag.id}) -> ${tagNames.join(",")}`);
      }

      // update_link: name only — everything else must be preserved
      const upd = await client.callTool({
        name: "linkwarden_update_link",
        arguments: { id: linkId, name: `renamed ${runTag}` },
      });
      check("update_link name-only succeeds", !upd.isError, txt(upd).slice(0, 140).replace(/\n/g, " "));
      const afterRename = await getJson(linkId);
      check("update_link preserved url/description/tags/collection",
        afterRename?.name === `renamed ${runTag}` &&
        afterRename?.url === `https://example.com/${runTag}` &&
        afterRename?.description === "created by smoke test" &&
        afterRename?.collectionId === colId &&
        (afterRename?.tags ?? []).length === expectedTags.length,
        JSON.stringify({ name: afterRename?.name, url: afterRename?.url, description: afterRename?.description, collectionId: afterRename?.collectionId, tags: (afterRename?.tags ?? []).map((t) => t.name) }));

      // update_link: move to another collection + replace tags wholesale
      const otherCol = cArr.find((c) => c.id !== colId);
      if (otherCol) {
        const mv = await client.callTool({
          name: "linkwarden_update_link",
          arguments: { id: linkId, collection_id: otherCol.id, tags: [{ name: runTag }] },
        });
        const moved = await getJson(linkId);
        check("update_link moves collection", !mv.isError && moved?.collectionId === otherCol.id, `collectionId=${moved?.collectionId} expected=${otherCol.id}`);
        check("update_link replaces tags wholesale", (moved?.tags ?? []).length === 1 && moved?.tags?.[0]?.name === runTag, (moved?.tags ?? []).map((t) => t.name).join(",") || "none");
        check("update_link move preserved name/description", moved?.name === `renamed ${runTag}` && moved?.description === "created by smoke test", "");
      }

      // pinned round-trip
      const pin = await client.callTool({ name: "linkwarden_update_link", arguments: { id: linkId, pinned: true } });
      const pinned = await getJson(linkId);
      check("update_link pins", !pin.isError && (pinned?.pinnedBy ?? []).length > 0, `pinnedBy=${JSON.stringify(pinned?.pinnedBy)}`);
      const unpin = await client.callTool({ name: "linkwarden_update_link", arguments: { id: linkId, pinned: false } });
      const unpinned = await getJson(linkId);
      check("update_link unpins", !unpin.isError && (unpinned?.pinnedBy ?? []).length === 0, `pinnedBy=${JSON.stringify(unpinned?.pinnedBy)}`);

      // rename an existing collection without losing anything
      const colUpd = await client.callTool({
        name: "linkwarden_update_collection",
        arguments: { id: colId, name: `smoke-${runTag}-renamed`, is_public: true },
      });
      check("update_collection succeeds", !colUpd.isError, txt(colUpd).slice(0, 140).replace(/\n/g, " "));
      const colsAfter = await client.callTool({ name: "linkwarden_list_collections", arguments: { response_format: "json" } });
      let colsJson = null;
      try { colsJson = JSON.parse(txt(colsAfter)); } catch { /* noop */ }
      const renamed = (colsJson ?? []).find((c) => c.id === colId);
      check("update_collection applied name+visibility", renamed?.name === `smoke-${runTag}-renamed` && renamed?.isPublic === true, JSON.stringify({ name: renamed?.name, isPublic: renamed?.isPublic }));

      // cleanup
      const delLink = await client.callTool({ name: "linkwarden_delete_link", arguments: { id: linkId } });
      check("delete_link succeeds", !delLink.isError, txt(delLink).slice(0, 80));
    }
  }

  if (colId) {
    const delCol = await client.callTool({ name: "linkwarden_delete_collection", arguments: { id: colId } });
    check("delete_collection succeeds", !delCol.isError, txt(delCol).slice(0, 80));
  }
} catch (err) {
  check("live tool calls", false, err?.message ?? String(err));
} finally {
  await client.close().catch(() => {});
}

console.log(fails.length ? `\n${fails.length} check(s) FAILED` : "\nall checks passed");
process.exit(fails.length ? 1 : 0);
