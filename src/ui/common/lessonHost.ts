import { createContext } from "react";

// Standalone lessons have no host. Embedded lessons keep their own settings
// and controls, but the outer page owns navigation and the active tab.
export const LessonHost = createContext<{
  active: boolean;
  root: ShadowRoot;
  showEventNavigation: boolean;
} | null>(null);
