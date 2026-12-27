import { cardActions, learnedFor } from "../agent.ts";
import { cardFiles, resolveTask, sbSelect, linkDirection, type Task, type TaskLabel, type TaskLink, type LinkType } from "../supabase.ts";
import { sketchInfo } from "../sketch.ts";
import { formatTaskDetail, shortId } from "../format.ts";

interface LinkedTask {
  id: string;
  title: string;
  linkType: LinkType;
  direction: string;
}

async function getLinkedTasks(taskId: string): Promise<LinkedTask[]> {
  try {
    const links = await sbSelect<TaskLink>(
      "task_links",
      `or=(source_id.eq.${taskId},target_id.eq.${taskId})`,
    );
    if (links.length === 0) return [];

    const otherIds = links.map((l) => l.source_id === taskId ? l.target_id : l.source_id);
    const tasks = await sbSelect<Task>("tasks", `id=in.(${otherIds.join(",")})`);
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    return links.map((l) => {
      const otherId = l.source_id === taskId ? l.target_id : l.source_id;
      const other = taskMap.get(otherId);
      return {
        id: otherId,
        title: other?.title ?? "(unknown)",
        linkType: l.link_type,
        direction: linkDirection(l, taskId),
      };
    });
  } catch {
    return [];
  }
}

export async function cmdShow(args: string[]): Promise<void> {
  const jsonMode = args.includes("--json");
  const id = args.find((a) => !a.startsWith("-"));

  if (!id) {
    console.error("Usage: td show <id>");
    process.exit(1);
  }

  const task = await resolveTask(id);

  const [labelNames, linkedTasks, files, agentActions, learned, sketch] = await Promise.all([
    sbSelect<TaskLabel>(
      "task_labels",
      `task_id=eq.${task.id}&select=label_id,labels(name,label_type)`,
    )
      .then((tls) =>
        tls.map((tl) => tl.labels ? `${tl.labels.name} (${tl.labels.label_type})` : "").filter(Boolean),
      )
      .catch(() => [] as string[]),
    getLinkedTasks(task.id),
    cardFiles(task.id),
    cardActions(task.id),
    jsonMode ? learnedFor(task.id, null) : null, // agents read the JSON
    sketchInfo(task.id),
  ]);

  if (jsonMode) {
    console.log(JSON.stringify({ sketch, ...task, labels: labelNames, links: linkedTasks, files, agent_actions: agentActions, learned }, null, 2));
  } else {
    let output = formatTaskDetail(task, labelNames);
    if (linkedTasks.length > 0) {
      output += "\n\n  Links:";
      for (const lt of linkedTasks) {
        output += `\n    ${shortId(lt.id)}  ${lt.direction}  ${lt.title}`;
      }
    }
    if (files.length > 0) {
      output += "\n\n  Files:";
      for (const f of files) output += `\n    ${f.filename}${f.url ? `\n      ${f.url}` : ""}`;
    }
    if (sketch) output += `\n\n  Sketch:\n    ${"warning" in sketch ? sketch.warning : `${sketch.items} item(s)${sketch.tabs.length > 1 ? ` on ${sketch.tabs.length} tabs` : ""}, last changed by ${sketch.updated_by}. Look: td sketch ${task.id}${sketch.proposal ? `\n    Suggestion from ${sketch.proposal.by}: ${sketch.proposal.state}` : ""}`}`;
    console.log(output);
  }
}
