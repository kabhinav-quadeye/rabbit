import { AppError } from "./domain.ts";
import type { Goal, GoalTask } from "../src/types.ts";
import type {
  GoalSuggestion,
  GoalSuggestionInbox,
} from "../src/goal-webfetch.ts";

type InboxResult =
  GoalSuggestion[] | { status: "duplicate" | "queued" | "dismissed" };

export type GoalSuggestionCommand =
  | { kind: "list" }
  | { kind: "queue"; suggestion: GoalSuggestion }
  | { kind: "approve" | "dismiss"; id: string };

export function changeGoalSuggestions(
  goal: Goal,
  command: GoalSuggestionCommand,
  inbox: GoalSuggestionInbox = { pending: [], reviewed: [] },
): { result: InboxResult; next?: GoalSuggestionInbox; description?: string } {
  const { pending } = inbox;
  if (command.kind === "list") return { result: pending };
  const now = Date.now();
  const reviewed = inbox.reviewed.filter(({ until }) => until > now);

  if (command.kind === "queue") {
    const { suggestion } = command;
    if (
      pending.some(({ id }) => id === suggestion.id) ||
      reviewed.some(({ id }) => id === suggestion.id)
    )
      return { result: { status: "duplicate" } };
    if (goal.status === "archived")
      throw new AppError("Restore this goal to suggest tasks.", 409);
    if (pending.length >= 30 || pending.length + reviewed.length >= 500)
      throw new AppError(
        "This goal’s suggestion inbox is full. Try again later.",
        409,
      );
    return {
      result: { status: "queued" },
      next: { pending: [...pending, suggestion], reviewed },
    };
  }

  const suggestion = pending.find(({ id }) => id === command.id);
  if (!suggestion) throw new AppError("Suggestion not found.", 404);
  if (command.kind === "approve" && goal.status === "archived")
    throw new AppError("Restore this goal to add tasks.", 409);
  return {
    result: { status: "dismissed" },
    next: {
      pending: pending.filter(({ id }) => id !== command.id),
      reviewed: [...reviewed, { id: command.id, until: now + 86400000 }],
    },
    description:
      command.kind === "approve" ? suggestion.description : undefined,
  };
}

export type GoalSuggestionAction = (
  uid: string,
  goalId: string,
  command: GoalSuggestionCommand,
) => InboxResult | GoalTask | Promise<InboxResult | GoalTask>;
