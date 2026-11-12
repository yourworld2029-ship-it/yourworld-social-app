import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export type MessagePermission = "everyone" | "followers" | "following";
export type DailyLimitMinutes = 30 | 60 | 120 | null;
export type NotificationSettings = {
  likes: boolean;
  comments: boolean;
  followers: boolean;
  messages: boolean;
  calls: boolean;
  monetization: boolean;
  system: boolean;
};

export type UserPreferences = {
  dataSaver: boolean;
  uploadHighestQuality: boolean;
  whoCanMessage: MessagePermission;
  readReceipts: boolean;
  hideOffensiveComments: boolean;
  hiddenWords: string[];
  dailyLimitMinutes: DailyLimitMinutes;
  notificationPreferences: NotificationSettings;
};

export type UserPreferenceKey = keyof UserPreferences;

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  dataSaver: false,
  uploadHighestQuality: false,
  whoCanMessage: "everyone",
  readReceipts: true,
  hideOffensiveComments: false,
  hiddenWords: [],
  dailyLimitMinutes: null,
  notificationPreferences: {
    likes: true,
    comments: true,
    followers: true,
    messages: true,
    calls: true,
    monetization: true,
    system: true,
  },
};

const STORAGE_PREFIX = "yw:user-preferences:v1:";
export const USER_PREFERENCES_CHANGE_EVENT = "yw:user-preferences-changed";
const CHANGE_EVENT = USER_PREFERENCES_CHANGE_EVENT;
let activePreferenceUserId: string | null = null;

type PreferenceChangeEvent = CustomEvent<{
  userId: string;
  preferences: UserPreferences;
}>;

export type NetworkHints = {
  type?: string;
  effectiveType?: string;
  saveData?: boolean;
};

export function getCurrentNetworkHints(): NetworkHints | null {
  if (typeof navigator === "undefined") return null;
  return (
    navigator as Navigator & {
      connection?: NetworkHints;
    }
  ).connection ?? null;
}

function storageKey(userId?: string | null) {
  return `${STORAGE_PREFIX}${userId || "guest"}`;
}

function isDailyLimit(value: unknown): value is DailyLimitMinutes {
  return value === null || value === 30 || value === 60 || value === 120;
}

function normalizeNotificationSettings(value: unknown): NotificationSettings {
  const defaults = DEFAULT_USER_PREFERENCES.notificationPreferences;
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...defaults };
  const raw = value as Partial<Record<keyof NotificationSettings, unknown>>;
  return {
    likes: typeof raw.likes === "boolean" ? raw.likes : defaults.likes,
    comments: typeof raw.comments === "boolean" ? raw.comments : defaults.comments,
    followers: typeof raw.followers === "boolean" ? raw.followers : defaults.followers,
    messages: typeof raw.messages === "boolean" ? raw.messages : defaults.messages,
    calls: typeof raw.calls === "boolean" ? raw.calls : defaults.calls,
    monetization: typeof raw.monetization === "boolean" ? raw.monetization : defaults.monetization,
    system: typeof raw.system === "boolean" ? raw.system : defaults.system,
  };
}

export function normalizeUserPreferences(value: unknown): UserPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_USER_PREFERENCES };
  }
  const raw = value as Partial<Record<UserPreferenceKey, unknown>>;
  return {
    dataSaver: typeof raw.dataSaver === "boolean"
      ? raw.dataSaver
      : DEFAULT_USER_PREFERENCES.dataSaver,
    uploadHighestQuality: typeof raw.uploadHighestQuality === "boolean"
      ? raw.uploadHighestQuality
      : DEFAULT_USER_PREFERENCES.uploadHighestQuality,
    whoCanMessage:
      raw.whoCanMessage === "followers" || raw.whoCanMessage === "following"
        ? raw.whoCanMessage
        : "everyone",
    readReceipts: typeof raw.readReceipts === "boolean"
      ? raw.readReceipts
      : DEFAULT_USER_PREFERENCES.readReceipts,
    hideOffensiveComments: typeof raw.hideOffensiveComments === "boolean"
      ? raw.hideOffensiveComments
      : DEFAULT_USER_PREFERENCES.hideOffensiveComments,
    hiddenWords: Array.isArray(raw.hiddenWords)
      ? [...new Set(
          raw.hiddenWords
            .filter((word): word is string => typeof word === "string")
            .map((word) => word.trim().slice(0, 60))
            .filter(Boolean),
        )].slice(0, 50)
      : [],
    dailyLimitMinutes: isDailyLimit(raw.dailyLimitMinutes)
      ? raw.dailyLimitMinutes
      : DEFAULT_USER_PREFERENCES.dailyLimitMinutes,
    notificationPreferences: normalizeNotificationSettings(raw.notificationPreferences),
  };
}

type UserSettingsRow = {
  user_id: string;
  who_can_message: MessagePermission;
  read_receipts_enabled: boolean;
  daily_limit_minutes: DailyLimitMinutes;
  notification_preferences: NotificationSettings;
};

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function callSettingsRpc<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<RpcResult<T>> {
  return await supabase.rpc(name as never, args as never) as unknown as RpcResult<T>;
}

function firstSettingsRow(value: unknown): UserSettingsRow | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object") return null;
  return row as UserSettingsRow;
}

function fromSettingsRow(row: UserSettingsRow, base: UserPreferences): UserPreferences {
  return normalizeUserPreferences({
    ...base,
    whoCanMessage: row.who_can_message,
    readReceipts: row.read_receipts_enabled,
    dailyLimitMinutes: row.daily_limit_minutes,
    notificationPreferences: row.notification_preferences,
  });
}

function toSettingsPatch(preferences: UserPreferences) {
  return {
    who_can_message: preferences.whoCanMessage,
    read_receipts_enabled: preferences.readReceipts,
    daily_limit_minutes: preferences.dailyLimitMinutes,
    notification_preferences: preferences.notificationPreferences,
  };
}

async function saveSettingsPatch(patch: Record<string, unknown>) {
  return callSettingsRpc<UserSettingsRow>("save_my_user_settings", { p_patch: patch });
}

export function getUserPreferences(userId?: string | null): UserPreferences {
  if (typeof window === "undefined") return { ...DEFAULT_USER_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    return raw ? normalizeUserPreferences(JSON.parse(raw)) : { ...DEFAULT_USER_PREFERENCES };
  } catch (error) {
    console.warn("[settings] Could not read saved preferences", error);
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function setActivePreferenceUserId(userId?: string | null) {
  const nextUserId = userId || null;
  if (activePreferenceUserId === nextUserId) return;
  activePreferenceUserId = nextUserId;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(USER_PREFERENCES_CHANGE_EVENT));
  }
}

export function getActiveDataSaverPreference() {
  return getUserPreferences(activePreferenceUserId).dataSaver;
}

export function setUserPreference<K extends UserPreferenceKey>(
  userId: string | null | undefined,
  key: K,
  value: UserPreferences[K],
) {
  const next = normalizeUserPreferences({
    ...getUserPreferences(userId),
    [key]: value,
  });
  if (typeof window === "undefined") return next;

  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent<PreferenceChangeEvent["detail"]>(CHANGE_EVENT, {
        detail: { userId: userId || "guest", preferences: next },
      }),
    );
  } catch (error) {
    console.error("[settings] Could not save preferences", error);
  }
  return next;
}

function saveUserPreferences(userId: string | null | undefined, value: UserPreferences) {
  const next = normalizeUserPreferences(value);
  if (typeof window === "undefined") return next;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent<PreferenceChangeEvent["detail"]>(CHANGE_EVENT, {
        detail: { userId: userId || "guest", preferences: next },
      }),
    );
  } catch (error) {
    console.error("[settings] Could not save preferences", error);
  }
  return next;
}

export function useUserPreferences(userId?: string | null) {
  const [preferences, setPreferences] = useState(() => getUserPreferences(userId));
  const [loading, setLoading] = useState(Boolean(userId));
  const normalizedUserId = userId || "guest";
  const preferenceRevisionRef = useRef(new Map<string, number>());
  const confirmedPreferenceRef = useRef(new Map<string, unknown>());
  const preferenceWriteQueueRef = useRef(new Map<string, Promise<void>>());

  useEffect(() => {
    let active = true;
    const localPreferences = getUserPreferences(userId);
    setPreferences(localPreferences);
    setLoading(Boolean(userId));

    const onPreferenceChange = (event: Event) => {
      const detail = (event as PreferenceChangeEvent).detail;
      if (detail?.userId === normalizedUserId) {
        setPreferences(normalizeUserPreferences(detail.preferences));
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey(userId)) {
        setPreferences(getUserPreferences(userId));
      }
    };
    window.addEventListener(CHANGE_EVENT, onPreferenceChange);
    window.addEventListener("storage", onStorage);

    if (userId) {
      let refreshInFlight: Promise<void> | null = null;
      let lastRefreshAt = 0;
      const refreshRemote = async () => {
        if (refreshInFlight) return refreshInFlight;
        if (Date.now() - lastRefreshAt < 4_000) return;
        lastRefreshAt = Date.now();
        refreshInFlight = (async () => {
        try {
          const result = await callSettingsRpc<UserSettingsRow[]>("get_my_user_settings");
          if (result.error) throw new Error(result.error.message);
          let row = firstSettingsRow(result.data);
          if (!row) {
            const initialized = await saveSettingsPatch(toSettingsPatch(localPreferences));
            if (initialized.error) throw new Error(initialized.error.message);
            row = firstSettingsRow(initialized.data);
          }
          if (active && row) {
            setPreferences(saveUserPreferences(userId, fromSettingsRow(row, localPreferences)));
          }
        } catch (error) {
          console.error("[settings] Could not load account preferences", error);
        } finally {
          if (active) setLoading(false);
        }
        })();
        try {
          await refreshInFlight;
        } finally {
          refreshInFlight = null;
        }
      };
      const refreshWhenVisible = () => {
        if (document.visibilityState === "visible") void refreshRemote();
      };
      void refreshRemote();
      window.addEventListener("focus", refreshRemote);
      window.addEventListener("online", refreshRemote);
      document.addEventListener("visibilitychange", refreshWhenVisible);
      return () => {
        active = false;
        window.removeEventListener(CHANGE_EVENT, onPreferenceChange);
        window.removeEventListener("storage", onStorage);
        window.removeEventListener("focus", refreshRemote);
        window.removeEventListener("online", refreshRemote);
        document.removeEventListener("visibilitychange", refreshWhenVisible);
      };
    } else {
      setLoading(false);
    }

    return () => {
      active = false;
      window.removeEventListener(CHANGE_EVENT, onPreferenceChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [normalizedUserId, userId]);

  const savePreference = useCallback(
    async <K extends UserPreferenceKey>(key: K, value: UserPreferences[K]): Promise<boolean> => {
      const previous = getUserPreferences(userId);
      const next = normalizeUserPreferences({ ...previous, [key]: value });
      const remotePatch: Record<string, unknown> = {};
      if (key === "whoCanMessage") remotePatch.who_can_message = value;
      if (key === "readReceipts") remotePatch.read_receipts_enabled = value;
      if (key === "dailyLimitMinutes") remotePatch.daily_limit_minutes = value;
      if (key === "notificationPreferences") {
        remotePatch.notification_preferences = value;
      }

      setPreferences(saveUserPreferences(userId, next));
      if (userId && Object.keys(remotePatch).length) {
        const mutationKey = `${normalizedUserId}:${key}`;
        const revision = (preferenceRevisionRef.current.get(mutationKey) ?? 0) + 1;
        preferenceRevisionRef.current.set(mutationKey, revision);
        if (!confirmedPreferenceRef.current.has(mutationKey)) {
          confirmedPreferenceRef.current.set(mutationKey, previous[key]);
        }
        const previousWrite =
          preferenceWriteQueueRef.current.get(mutationKey) ?? Promise.resolve();
        const operation = previousWrite.catch(() => undefined).then(async () => {
          const result = await saveSettingsPatch(remotePatch);
          if (result.error) throw new Error(result.error.message);
          const row = firstSettingsRow(result.data);
          const serverPreferences = row ? fromSettingsRow(row, next) : next;
          const confirmedValue = serverPreferences[key];
          confirmedPreferenceRef.current.set(mutationKey, confirmedValue);
          if (preferenceRevisionRef.current.get(mutationKey) === revision) {
            const latest = getUserPreferences(userId);
            setPreferences(saveUserPreferences(userId, {
              ...latest,
              [key]: confirmedValue,
            }));
          }
        });
        const queueTail = operation.then(() => undefined, () => undefined);
        preferenceWriteQueueRef.current.set(mutationKey, queueTail);
        try {
          await operation;
          return true;
        } catch (error) {
          console.error("[settings] Could not save account preference", error);
          if (preferenceRevisionRef.current.get(mutationKey) === revision) {
            const latest = getUserPreferences(userId);
            const confirmedValue = confirmedPreferenceRef.current.has(mutationKey)
              ? confirmedPreferenceRef.current.get(mutationKey)
              : previous[key];
            setPreferences(saveUserPreferences(userId, {
              ...latest,
              [key]: confirmedValue,
            }));
          }
          return false;
        } finally {
          if (preferenceWriteQueueRef.current.get(mutationKey) === queueTail) {
            preferenceWriteQueueRef.current.delete(mutationKey);
          }
        }
      }

      return true;
    },
    [normalizedUserId, userId],
  );

  return { preferences, savePreference, loading };
}

export function shouldUseDataSaverOnNetwork(
  enabled: boolean,
  network: NetworkHints | null | undefined,
) {
  if (enabled || network?.saveData === true) return true;
  if (!network) return false;
  const type = network.type?.toLowerCase();
  const effectiveType = network.effectiveType?.toLowerCase();
  return (
    type === "cellular" ||
    effectiveType === "slow-2g" ||
    effectiveType === "2g" ||
    effectiveType === "3g"
  );
}

const STANDARD_OFFENSIVE_WORDS = [
  "asshole",
  "bastard",
  "bitch",
  "bullshit",
  "cunt",
  "dick",
  "fuck",
  "motherfucker",
  "shit",
];

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWordOrPhrase(text: string, phrase: string) {
  const terms = phrase.trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return false;
  const pattern = terms.map(escapeRegExp).join("\\s+");
  return new RegExp(
    `(^|[^\\p{L}\\p{N}_])${pattern}($|[^\\p{L}\\p{N}_])`,
    "iu",
  ).test(text);
}

export function commentMatchesUserFilters(
  text: string,
  preferences: Pick<UserPreferences, "hideOffensiveComments" | "hiddenWords">,
) {
  if (
    preferences.hideOffensiveComments &&
    STANDARD_OFFENSIVE_WORDS.some((word) => containsWordOrPhrase(text, word))
  ) {
    return true;
  }
  return preferences.hiddenWords.some((word) => containsWordOrPhrase(text, word));
}
