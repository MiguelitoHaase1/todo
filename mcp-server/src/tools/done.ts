/**
 * td_done — mark a task as done by id (UUID or short prefix), optionally with
 * a note on what happened. The note lands in tasks.notes, the same field the
 * board's "What happened?" box and `td done --note` write.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { resolveTaskOrThrow, sbUpdate, emitTaskEvent, type Task } from "../_shared/supabase.js";
import { mergeNote } from "../_shared/format.js";
import { TaskIdSchema } from "../schemas.js";
import { toolResult } from "../util/result.js";

const InputSchema = {
  id: TaskIdSchema,
  note: z
    .string()
    .max(4000)
    .optional()
    .describe("Optional: what happened, in Michael's words or a short factual summary. Appended to the task's notes."),
};

export function registerDoneTool(server: McpServer): void {
  server.registerTool(
    "td_done",
    {
      title: "Mark a task done",
      description:
        `Mark a todolist task as done. Accepts a full UUID or short prefix.\n\n` +
        `Args:\n` +
        `  - id (required): task UUID or unique short prefix\n` +
        `  - note (optional): how it went — who, what came out of it. Saved to the task's notes.\n` +
        `    Also accepted on an already-done task, to add the note afterwards.\n\n` +
        `Returns: the updated Task. If the task was already done and no note was given, returns it unchanged with a note.`,
      inputSchema: InputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const task = await resolveTaskOrThrow(args.id);
      const notes = mergeNote(task.notes, args.note);
      const noteChanged = notes !== (task.notes ?? null);

      if (task.status === "done" && !noteChanged) {
        return toolResult({ ...task, note: "already done — no change" });
      }

      const patch: Record<string, unknown> = {};
      if (task.status !== "done") patch.status = "done";
      if (noteChanged) patch.notes = notes;

      const updated = await sbUpdate<Task>("tasks", `id=eq.${task.id}`, patch);

      if (patch.status) {
        await emitTaskEvent({
          task_id: task.id,
          event_type: "status_changed",
          previous_value: task.status,
          new_value: "done",
          source: "mcp",
        });
      }
      if (noteChanged) {
        await emitTaskEvent({
          task_id: task.id,
          event_type: "note_added",
          previous_value: null,
          new_value: (args.note ?? "").trim().slice(0, 500),
          source: "mcp",
        });
      }

      return toolResult(updated);
    },
  );
}
