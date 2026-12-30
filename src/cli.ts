#!/usr/bin/env tsx
/**
 * td — headless brain task CLI
 *
 * Commands:
 *   td add "title" [-p priority] [--due date]
 *   td list [--today] [--json]
 *   td done <id> [--note "what happened"]
 *   td show <id>
 */

import { parseArgs } from "node:util";
import { cmdAdd } from "./commands/add.ts";
import { cmdList } from "./commands/list.ts";
import { cmdDone } from "./commands/done.ts";
import { cmdEdit } from "./commands/edit.ts";
import { cmdShow } from "./commands/show.ts";
import { cmdTriage } from "./commands/triage.ts";
import { cmdGroom } from "./commands/groom.ts";
import { cmdLink } from "./commands/link.ts";
import { cmdUnlink } from "./commands/unlink.ts";
import { BREW_USAGE, cmdBrew } from "./commands/brew.ts";
import { SKETCH_USAGE, cmdSketch } from "./commands/sketch.ts";
import { IDEAS_USAGE, cmdIdeas } from "./commands/ideas.ts";
import { AGENT_USAGE, cmdAgent } from "./commands/agent.ts";

const USAGE = `td — headless brain task CLI

Commands:
  td add "title" [-p 0-4] [--due YYYY-MM-DD]   Create a task
  td list [--today] [--due DATE] [--status ...] [--since DATE]   List tasks (--since: changed or done since)
  td done <id> [-n "what happened"]              Mark task complete, optionally say how it went
  td edit <id> [--title ...] [-d ...] [-p 0-4] [--due DATE] [--notes ...] [--topic "Area / Topic"] [--who me|prep|ai [--tried]]   Update a task (alias: update)
  td show <id>                                   Show task details
  td triage                                      Surface tasks to triage
  td triage exec "drop 1, defer 2"               Execute a triage reply
  td groom [N]                                   Surface N oldest undated tasks with proposals
  td groom exec "1 drop, 2 soon:tue"             Execute a groom reply
  td link <a> <b> [--type=related|parent]         Link two tasks
  td unlink <a> <b>                               Remove a link
${IDEAS_USAGE}

For agents:
${AGENT_USAGE}
${SKETCH_USAGE}
${BREW_USAGE}

Flags:
  --json    Machine-readable JSON output
  --help    Show this help message
`;

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    console.log(USAGE);
    process.exit(0);
  }

  const command = args[0];
  const rest = args.slice(1);

  switch (command) {
    case "add":
      await cmdAdd(rest);
      break;
    case "list":
    case "ls":
      await cmdList(rest);
      break;
    case "done":
      await cmdDone(rest);
      break;
    case "edit":
    case "update":
      await cmdEdit(rest);
      break;
    case "show":
      await cmdShow(rest);
      break;
    case "triage":
      await cmdTriage(rest);
      break;
    case "groom":
      await cmdGroom(rest);
      break;
    case "link":
      await cmdLink(rest);
      break;
    case "unlink":
      await cmdUnlink(rest);
      break;
    case "act":
    case "suggest":
    case "work":
    case "takeback":
    case "lesson":
    case "offer":
    case "inbox":
      await cmdAgent(command, rest);
      break;
    case "ideas":
      await cmdIdeas(rest);
      break;
    case "sketch":
      await cmdSketch(rest);
      break;
    case "brew":
      await cmdBrew(rest);
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.log(USAGE);
      process.exit(1);
  }
}

main().catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
