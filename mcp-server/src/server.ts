/**
 * Builds an McpServer with all tools registered. One for each request.
 *
 * An McpServer holds one connection at a time. While they all shared one, two
 * requests at the same moment meant a 500 for the second ("Already connected to
 * a transport"), which is what two iPhone widgets loading together do.
 * Read-only tools are registered before mutations so they come first in tools/list.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerListTool } from "./tools/list.js";
import { registerTopTool } from "./tools/top.js";
import { registerDayRecapTool, registerDayTool } from "./tools/day.js";
import { registerSessionsTool } from "./tools/sessions.js";
import { registerAddTool } from "./tools/add.js";
import { registerDoneTool } from "./tools/done.js";
import { registerDropTool } from "./tools/drop.js";
import { registerEditTool } from "./tools/edit.js";
import { registerShowTool } from "./tools/show.js";
import { registerSketchTools } from "./tools/sketch.js";
import { registerLinkTool } from "./tools/link.js";
import { registerUnlinkTool } from "./tools/unlink.js";
import { registerTriageListTool } from "./tools/triage-list.js";
import { registerTriageExecuteTool } from "./tools/triage-execute.js";
import { registerMorningContextTool } from "./tools/morning-context.js";
import { registerPlanTomorrowContextTool } from "./tools/plan-tomorrow-context.js";
import { registerAgentTools } from "./tools/agent.js";
import { registerIdeaAddTool, registerIdeaEditTool, registerIdeaListTool } from "./tools/ideas.js";

export function buildServer(): McpServer {
  const server = new McpServer({
    name: "todolist-mcp-server",
    version: "0.1.0",
  });

  // Read-only tools
  registerListTool(server);
  registerTopTool(server);
  registerDayTool(server);
  registerSessionsTool(server);
  registerShowTool(server);
  registerTriageListTool(server);
  registerMorningContextTool(server);
  registerPlanTomorrowContextTool(server);
  registerIdeaListTool(server);

  // Mutations
  registerAddTool(server);
  registerDoneTool(server);
  registerDropTool(server);
  registerEditTool(server);
  registerLinkTool(server);
  registerUnlinkTool(server);
  registerTriageExecuteTool(server);
  registerDayRecapTool(server);
  registerIdeaAddTool(server);
  registerIdeaEditTool(server);

  // Acting on the board for Michael, with undo
  registerAgentTools(server);
  registerSketchTools(server);

  return server;
}
