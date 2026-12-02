"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  DEFAULT_TABS,
  type PreparationCheckpoint,
  type PreparationStack,
  type PreparationTab,
  type PreparationTopic,
  type PriorityLevel,
} from "@/app/lib/preparation-data";
import { getOverallStats } from "@/app/lib/preparation-utils";

const PREPARATION_API = "/api/preparation";
const SAVE_DELAY_MS = 400;

export type PreparationHistoryPoint = {
  at: string;
  done: number;
  total: number;
  percent: number;
};

type PreparationState = {
  hydrated: boolean;
  tabs: PreparationTab[];
  checked: Record<string, boolean>;
  history: PreparationHistoryPoint[];
  saving: boolean;
  error: string;
};

const serverSnapshot: PreparationState = {
  hydrated: false,
  tabs: DEFAULT_TABS,
  checked: {},
  history: [],
  saving: false,
  error: "",
};

let snapshot: PreparationState = serverSnapshot;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function getSnapshot(): PreparationState {
  return snapshot;
}

function getServerSnapshot(): PreparationState {
  return serverSnapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function currentStats(tabs: PreparationTab[], checked: Record<string, boolean>) {
  return getOverallStats(tabs, checked);
}

function makeHistoryPoint(
  tabs: PreparationTab[],
  checked: Record<string, boolean>,
): PreparationHistoryPoint {
  const stats = currentStats(tabs, checked);
  return {
    at: new Date().toISOString(),
    done: stats.done,
    total: stats.total,
    percent: stats.percent,
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave: PreparationState | null = null;
let saveInFlight = false;

function setSyncState(
  patch: Partial<Pick<PreparationState, "saving" | "error">>,
): void {
  snapshot = { ...snapshot, ...patch };
  emit();
}

function scheduleSave(next: PreparationState): void {
  pendingSave = next;
  setSyncState({ saving: true, error: "" });

  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushSave();
  }, SAVE_DELAY_MS);
}

async function flushSave(): Promise<void> {
  if (saveInFlight || !pendingSave) return;

  saveInFlight = true;

  try {
    while (pendingSave) {
      const current = pendingSave;
      pendingSave = null;

      const response = await fetch(PREPARATION_API, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tabs: current.tabs,
          checked: current.checked,
          history: current.history,
        }),
      });

      if (!response.ok) {
        let message = "Could not save preparation progress.";

        try {
          const data = (await response.json()) as { error?: string };
          if (data.error) message = data.error;
        } catch {
          message = "Could not save preparation progress.";
        }

        throw new Error(message);
      }
    }

    setSyncState({ saving: false, error: "" });
  } catch (error) {
    setSyncState({
      saving: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not save preparation progress.",
    });
  } finally {
    saveInFlight = false;

    if (pendingSave && saveTimer === null) {
      saveTimer = setTimeout(() => {
        saveTimer = null;
        void flushSave();
      }, SAVE_DELAY_MS);
    }
  }
}

const DEFAULT_STACK_PRIORITIES = new Map<string, PriorityLevel>();
const DEFAULT_TOPIC_PRIORITIES = new Map<string, PriorityLevel>();

for (const tab of DEFAULT_TABS) {
  for (const stack of tab.stacks) {
    DEFAULT_STACK_PRIORITIES.set(stack.id, stack.priority);
    for (const topic of stack.topics) {
      DEFAULT_TOPIC_PRIORITIES.set(topic.id, topic.priority);
    }
  }
}

function normalizeTabs(tabs: PreparationTab[]): PreparationTab[] {
  return tabs.map((tab) => ({
    ...tab,
    priorities: tab.priorities ?? [],
    stacks: tab.stacks.map((stack) => {
      const priority =
        stack.priority ?? DEFAULT_STACK_PRIORITIES.get(stack.id) ?? "important";

      return {
        ...stack,
        priority,
        topics: stack.topics.map((topic) => ({
          ...topic,
          priority:
            topic.priority ?? DEFAULT_TOPIC_PRIORITIES.get(topic.id) ?? priority,
        })),
      };
    }),
  }));
}

let loadPromise: Promise<void> | null = null;

async function loadPreparation(): Promise<void> {
  if (snapshot.hydrated || typeof window === "undefined") return;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const response = await fetch(PREPARATION_API, { cache: "no-store" });
      const data = (await response.json()) as {
        tabs?: PreparationTab[] | null;
        checked?: Record<string, boolean>;
        history?: PreparationHistoryPoint[];
        error?: string;
      };

      if (!response.ok) {
        throw new Error(data.error || "Could not load preparation progress.");
      }

      const hasSavedTabs = Array.isArray(data.tabs) && data.tabs.length > 0;
      const tabs = hasSavedTabs
        ? normalizeTabs(data.tabs as PreparationTab[])
        : DEFAULT_TABS;
      const checked =
        data.checked && typeof data.checked === "object" ? data.checked : {};
      const history = Array.isArray(data.history) ? [...data.history] : [];

      if (history.length === 0) {
        history.push(makeHistoryPoint(tabs, checked));
      }

      snapshot = {
        hydrated: true,
        tabs,
        checked,
        history,
        saving: false,
        error: "",
      };
      emit();

      if (!hasSavedTabs) {
        scheduleSave(snapshot);
      }
    } catch (error) {
      const tabs = DEFAULT_TABS;
      const checked = {};

      snapshot = {
        hydrated: true,
        tabs,
        checked,
        history: [makeHistoryPoint(tabs, checked)],
        saving: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not load preparation progress.",
      };
      emit();
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

function update(updater: (current: PreparationState) => PreparationState): void {
  if (!snapshot.hydrated) return;

  const next = updater(snapshot);
  if (next === snapshot) return;

  snapshot = next;
  emit();
  scheduleSave(next);
}

function withHistory(next: PreparationState): PreparationState {
  return {
    ...next,
    history: [...next.history, makeHistoryPoint(next.tabs, next.checked)].slice(-160),
  };
}

function createId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

function cleanChecked(
  checked: Record<string, boolean>,
  removedIds: string[],
): Record<string, boolean> {
  if (removedIds.length === 0) return checked;

  const next = { ...checked };
  for (const id of removedIds) delete next[id];
  return next;
}

function allCheckpointIds(tab: PreparationTab): string[] {
  return tab.stacks.flatMap((stack) =>
    stack.topics.flatMap((topic) => topic.checkpoints.map((item) => item.id)),
  );
}

function mapTab(
  tabs: PreparationTab[],
  tabId: string,
  updateTab: (tab: PreparationTab) => PreparationTab,
): PreparationTab[] {
  return tabs.map((tab) => (tab.id === tabId ? updateTab(tab) : tab));
}

function mapStack(
  tab: PreparationTab,
  stackId: string,
  updateStack: (stack: PreparationStack) => PreparationStack,
): PreparationTab {
  return {
    ...tab,
    stacks: tab.stacks.map((stack) =>
      stack.id === stackId ? updateStack(stack) : stack,
    ),
  };
}

function mapTopic(
  stack: PreparationStack,
  topicId: string,
  updateTopic: (topic: PreparationTopic) => PreparationTopic,
): PreparationStack {
  return {
    ...stack,
    topics: stack.topics.map((topic) =>
      topic.id === topicId ? updateTopic(topic) : topic,
    ),
  };
}

export function usePreparation() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    void loadPreparation();
  }, []);

  const stats = useMemo(
    () => getOverallStats(state.tabs, state.checked),
    [state.tabs, state.checked],
  );

  const actions = useMemo(
    () => ({
      toggleCheckpoint(id: string) {
        update((current) => {
          const checked = { ...current.checked };
          if (checked[id]) delete checked[id];
          else checked[id] = true;
          return withHistory({ ...current, checked });
        });
      },

      setTabComplete(tabId: string, done: boolean) {
        update((current) => {
          const tab = current.tabs.find((item) => item.id === tabId);
          if (!tab) return current;

          const checked = { ...current.checked };
          for (const id of allCheckpointIds(tab)) {
            if (done) checked[id] = true;
            else delete checked[id];
          }
          return withHistory({ ...current, checked });
        });
      },

      resetProgress() {
        update((current) => ({
          ...current,
          checked: {},
          history: [makeHistoryPoint(current.tabs, {})],
        }));
      },

      restoreDefaults() {
        update((current) => ({
          ...current,
          tabs: DEFAULT_TABS,
          checked: {},
          history: [makeHistoryPoint(DEFAULT_TABS, {})],
        }));
      },

      addTab(name: string): string | null {
        const trimmed = name.trim();
        if (!trimmed) return null;

        const id = createId("tab");
        update((current) => ({
          ...current,
          tabs: [
            ...current.tabs,
            {
              id,
              name: trimmed,
              tagline: "Custom preparation track",
              note: "",
              priorities: [],
              stacks: [],
            },
          ],
        }));
        return id;
      },

      renameTab(tabId: string, name: string) {
        const trimmed = name.trim();
        if (!trimmed) return;
        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) => ({
            ...tab,
            name: trimmed,
          })),
        }));
      },

      removeTab(tabId: string) {
        update((current) => {
          const tab = current.tabs.find((item) => item.id === tabId);
          if (!tab || current.tabs.length <= 1) return current;

          return {
            ...current,
            tabs: current.tabs.filter((item) => item.id !== tabId),
            checked: cleanChecked(current.checked, allCheckpointIds(tab)),
            history: [...current.history, makeHistoryPoint(current.tabs.filter((item) => item.id !== tabId), cleanChecked(current.checked, allCheckpointIds(tab)))].slice(-160),
          };
        });
      },

      addStack(
        tabId: string,
        name: string,
        priority: PriorityLevel = "important",
      ): string | null {
        const trimmed = name.trim();
        if (!trimmed) return null;

        const id = createId("stack");
        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) => ({
            ...tab,
            stacks: [
              ...tab.stacks,
              { id, name: trimmed, priority, topics: [] },
            ],
          })),
        }));
        return id;
      },

      renameStack(tabId: string, stackId: string, name: string) {
        const trimmed = name.trim();
        if (!trimmed) return;
        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) =>
            mapStack(tab, stackId, (stack) => ({
              ...stack,
              name: trimmed,
            })),
          ),
        }));
      },

      removeStack(tabId: string, stackId: string) {
        update((current) => {
          const tab = current.tabs.find((item) => item.id === tabId);
          const stack = tab?.stacks.find((item) => item.id === stackId);
          if (!stack) return current;

          const removedIds = stack.topics.flatMap((topic) =>
            topic.checkpoints.map((item) => item.id),
          );
          return {
            ...current,
            tabs: mapTab(current.tabs, tabId, (item) => ({
              ...item,
              stacks: item.stacks.filter((candidate) => candidate.id !== stackId),
            })),
            checked: cleanChecked(current.checked, removedIds),
          };
        });
      },

      addTopic(
        tabId: string,
        stackId: string,
        title: string,
        priority?: PriorityLevel,
      ): string | null {
        const trimmed = title.trim();
        if (!trimmed) return null;

        const id = createId("topic");
        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) =>
            mapStack(tab, stackId, (stack) => ({
              ...stack,
              topics: [
                ...stack.topics,
                {
                  id,
                  title: trimmed,
                  priority: priority ?? stack.priority ?? "important",
                  checkpoints: [],
                },
              ],
            })),
          ),
        }));
        return id;
      },

      renameTopic(
        tabId: string,
        stackId: string,
        topicId: string,
        title: string,
      ) {
        const trimmed = title.trim();
        if (!trimmed) return;
        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) =>
            mapStack(tab, stackId, (stack) =>
              mapTopic(stack, topicId, (topic) => ({
                ...topic,
                title: trimmed,
              })),
            ),
          ),
        }));
      },

      removeTopic(tabId: string, stackId: string, topicId: string) {
        update((current) => {
          const tab = current.tabs.find((item) => item.id === tabId);
          const stack = tab?.stacks.find((item) => item.id === stackId);
          const topic = stack?.topics.find((item) => item.id === topicId);
          if (!topic) return current;

          const removedIds = topic.checkpoints.map((item) => item.id);
          return {
            ...current,
            tabs: mapTab(current.tabs, tabId, (item) =>
              mapStack(item, stackId, (candidate) => ({
                ...candidate,
                topics: candidate.topics.filter((entry) => entry.id !== topicId),
              })),
            ),
            checked: cleanChecked(current.checked, removedIds),
          };
        });
      },

      addCheckpoint(
        tabId: string,
        stackId: string,
        topicId: string,
        label: string,
      ) {
        const trimmed = label.trim();
        if (!trimmed) return;

        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) =>
            mapStack(tab, stackId, (stack) =>
              mapTopic(stack, topicId, (topic) => ({
                ...topic,
                checkpoints: [
                  ...topic.checkpoints,
                  { id: createId("checkpoint"), label: trimmed },
                ] satisfies PreparationCheckpoint[],
              })),
            ),
          ),
        }));
      },

      renameCheckpoint(
        tabId: string,
        stackId: string,
        topicId: string,
        checkpointId: string,
        label: string,
      ) {
        const trimmed = label.trim();
        if (!trimmed) return;
        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) =>
            mapStack(tab, stackId, (stack) =>
              mapTopic(stack, topicId, (topic) => ({
                ...topic,
                checkpoints: topic.checkpoints.map((item) =>
                  item.id === checkpointId ? { ...item, label: trimmed } : item,
                ),
              })),
            ),
          ),
        }));
      },

      removeCheckpoint(
        tabId: string,
        stackId: string,
        topicId: string,
        checkpointId: string,
      ) {
        update((current) => ({
          ...current,
          tabs: mapTab(current.tabs, tabId, (tab) =>
            mapStack(tab, stackId, (stack) =>
              mapTopic(stack, topicId, (topic) => ({
                ...topic,
                checkpoints: topic.checkpoints.filter(
                  (item) => item.id !== checkpointId,
                ),
              })),
            ),
          ),
          checked: cleanChecked(current.checked, [checkpointId]),
        }));
      },
    }),
    [],
  );

  return {
    hydrated: state.hydrated,
    tabs: state.tabs,
    checked: state.checked,
    history: state.history,
    saving: state.saving,
    error: state.error,
    stats,
    actions,
  };
}

export type PreparationActions = ReturnType<typeof usePreparation>["actions"];
