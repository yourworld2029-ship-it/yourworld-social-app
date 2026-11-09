---
name: Profile theme policy
description: YourWorld profile screens keep the midnight theme regardless of the selected app appearance.
---

The user-facing profile screen must remain dark whether the user selects Light Mode, Dark Mode, or System Default. Other screens continue to follow the selected app theme.

**Why:** the user explicitly requested this behavior for profile pages.

**How to apply:** Scope the midnight palette to both own and public profile surfaces, including the profile bottom navigation, without changing the global theme preference or unrelated screens.
