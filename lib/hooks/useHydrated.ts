"use client";
// True once the component is running in the browser after hydration; false during SSR and
// the hydration render. Lets server-rendered components derive values from browser-only
// sources (localStorage, location.search) during render without a hydration mismatch —
// replaces the "setState inside a mount effect" pattern (react-hooks/set-state-in-effect).

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
