import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CHARACTER_LIMIT } from "../constants.js";
import {
  deleteTag,
  handleApiError,
  listTags,
  updateTag,
} from "../services/client.js";
import type { LinkwardenTag } from "../types.js";
import { ResponseFormat } from "../types.js";

function formatTagMarkdown(tag: LinkwardenTag): string {
  return `- **${tag.name}** (ID: ${tag.id}) — created ${new Date(tag.createdAt).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}`;
}

export function registerTagTools(server: McpServer): void {
  // list_tags
  server.registerTool(
    "linkwarden_list_tags",
    {
      title: "List Linkwarden Tags",
      description: `Retrieve all tags in the user's Linkwarden account (paginated internally — every page is fetched, so no tag is hidden).

Use this tool to discover available tags and their numeric IDs before filtering links with linkwarden_list_links (which requires tag_id, not tag name).

Args:
  - search (string, optional): Filter tags whose name contains this string (case-insensitive)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns (JSON format):
  [{
    "id": number,
    "name": string,
    "ownerId": number,
    "createdAt": string,
    "updatedAt": string
  }]`,
      inputSchema: z.object({
        search: z.string().optional().describe("Filter tags whose name contains this string"),
        response_format: z.enum(ResponseFormat).default(ResponseFormat.MARKDOWN),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (params) => {
      try {
        const tags = await listTags({ search: params.search });
        const isJson = params.response_format === ResponseFormat.JSON;

        const build = (subset: LinkwardenTag[], truncated: boolean): string => {
          if (isJson) {
            return JSON.stringify(
              {
                count: tags.length,
                returned: subset.length,
                truncated,
                ...(truncated
                  ? { hint: 'Response exceeded the size limit. Pass the "search" arg to narrow the list.' }
                  : {}),
                tags: subset,
              },
              null,
              2
            );
          }
          if (subset.length === 0) {
            return truncated
              ? `# Tags (0 of ${tags.length} shown)\n\n> Response too large for this output. Pass the "search" arg to narrow the list.`
              : "No tags found.";
          }
          const sorted = [...subset].sort((a, b) => a.name.localeCompare(b.name));
          const lines = [
            `# Tags (${truncated ? `${subset.length} of ${tags.length}` : tags.length})`,
            "",
            ...sorted.map(formatTagMarkdown),
          ];
          if (truncated) {
            lines.push("", `> Showing the first ${subset.length} of ${tags.length} tags. Pass the "search" arg to narrow the list.`);
          }
          return lines.join("\n");
        };

        let result = build(tags, false);

        // Large accounts can hold thousands of tags — keep the payload bounded
        // without emitting malformed JSON.
        if (result.length > CHARACTER_LIMIT) {
          let n = tags.length;
          while (n > 1) {
            n = Math.max(1, Math.floor(n / 2));
            result = build(tags.slice(0, n), true);
            if (result.length <= CHARACTER_LIMIT) break;
          }
          if (result.length > CHARACTER_LIMIT) result = build([], true);
        }

        return { content: [{ type: "text", text: result }] };
      } catch (error) {
        return { content: [{ type: "text", text: handleApiError(error) }] };
      }
    }
  );

  // update_tag (rename)
  server.registerTool(
    "linkwarden_rename_tag",
    {
      title: "Rename Linkwarden Tag",
      description: `Rename an existing tag in Linkwarden. All links using this tag will reflect the new name.

Use linkwarden_list_tags first to find the tag's numeric ID.

Args:
  - id (number, required): Tag ID to rename
  - name (string, required): New tag name

Returns the updated tag.`,
      inputSchema: z.object({
        id: z.number().int().describe("Tag ID to rename"),
        name: z.string().min(1).describe("New tag name"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (params) => {
      try {
        const tag = await updateTag(params.id, { name: params.name });
        return {
          content: [{
            type: "text",
            text: `Tag renamed successfully.\n${formatTagMarkdown(tag)}`,
          }],
        };
      } catch (error) {
        return { content: [{ type: "text", text: handleApiError(error) }] };
      }
    }
  );

  // delete_tag
  server.registerTool(
    "linkwarden_delete_tag",
    {
      title: "Delete Linkwarden Tag",
      description: `Permanently delete a tag from Linkwarden. The tag will be removed from all links that use it, but the links themselves will not be deleted.

Use linkwarden_list_tags first to find the tag's numeric ID.

Args:
  - id (number, required): Tag ID to delete

Returns a confirmation message on success.`,
      inputSchema: z.object({
        id: z.number().int().describe("Tag ID to delete"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (params) => {
      try {
        await deleteTag(params.id);
        return { content: [{ type: "text", text: `Tag ${params.id} deleted successfully.` }] };
      } catch (error) {
        return { content: [{ type: "text", text: handleApiError(error) }] };
      }
    }
  );
}
