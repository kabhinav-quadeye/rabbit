export const goalWebFetchPath = "/agent/goals";
export const goalSuggestionsPath = "/agent/goal-suggestions";
export type GoalSuggestion = { id: string; description: string };
export type GoalSuggestionInbox = {
  pending: GoalSuggestion[];
  reviewed: { id: string; until: number }[];
};

export type GoalTaskSuggestion = { goalId: string; description: string };

export function validWebFetchGoalId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
}

export function parseGoalTaskSuggestion(
  params: URLSearchParams,
  goalIdKey = "goalId",
  descriptionKey = "description",
): GoalTaskSuggestion | null {
  const goalId = params.get(goalIdKey);
  const description = params.get(descriptionKey)?.trim();
  if (!validWebFetchGoalId(goalId) || !description || description.length > 500)
    return null;
  return { goalId, description };
}
