import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { request } from "./api";
import { goalSuggestionsPath, type GoalSuggestion } from "./goal-webfetch";
import { colors as c, s } from "./theme";
import type { Goal } from "./types";
import { Action } from "./ui";

export function GoalSuggestions({
  goal,
  onApprove,
}: {
  goal: Goal;
  onApprove: (goalId: string, suggestionId: string) => Promise<void>;
}) {
  const [suggestions, setSuggestions] = useState<GoalSuggestion[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [reviewError, setReviewError] = useState("");

  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next = await request<GoalSuggestion[]>(
          `${goalSuggestionsPath}?goalId=${encodeURIComponent(goal.id)}`,
        );
        if (active) {
          setSuggestions(next);
          setLoadError("");
        }
      } catch (error) {
        if (active) setLoadError((error as Error).message);
      } finally {
        if (active) timer = setTimeout(load, 15000);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [goal.id, busy]);

  async function review(id: string, approve: boolean) {
    setBusy(id);
    setReviewError("");
    try {
      if (approve) await onApprove(goal.id, id);
      else
        await request(goalSuggestionsPath, "DELETE", {
          goalId: goal.id,
          suggestionId: id,
        });
      setSuggestions((current) => current.filter((item) => item.id !== id));
    } catch (error) {
      setReviewError((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!suggestions.length && !loadError && !reviewError) return null;
  return (
    <View
      role="region"
      aria-label="Suggested tasks"
      style={[s.card, { padding: 16, gap: 10 }]}
    >
      <Text accessibilityRole="header" style={s.h2}>
        Suggested tasks
      </Text>
      {goal.status === "archived" && suggestions.length > 0 && (
        <Text style={s.small}>Restore this goal to add suggested tasks.</Text>
      )}
      {suggestions.map(({ id, description }) => (
        <View
          key={id}
          style={{
            borderTopWidth: 1,
            borderColor: c.border,
            paddingTop: 10,
            gap: 10,
          }}
        >
          <Text style={s.text}>{description}</Text>
          <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
            {goal.status !== "archived" && (
              <Action disabled={!!busy} onPress={() => void review(id, true)}>
                Add task
              </Action>
            )}
            <Action
              secondary
              disabled={!!busy}
              onPress={() => void review(id, false)}
            >
              Dismiss
            </Action>
          </View>
        </View>
      ))}
      {!!reviewError && (
        <Text accessibilityRole="alert" style={s.error}>
          {reviewError}
        </Text>
      )}
      {!!loadError && (
        <Text accessibilityLiveRegion="polite" style={s.small}>
          Couldn’t load suggestions. Rabbit will retry shortly.
        </Text>
      )}
    </View>
  );
}
