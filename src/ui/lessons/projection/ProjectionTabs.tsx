import type { KeyboardEvent } from "react";
import type { ProjectionConfig } from "../../../core/projection.ts";

export const EXAMPLES = [
  {
    preset: "arithmetic",
    label: "Arithmetic",
    input: ["a", "b"],
  },
  {
    preset: "date-bin",
    label: "Date bin",
    input: ["key", "timestamp", "value"],
  },
] as const;

export type ProjectionExample = (typeof EXAMPLES)[number];

export const projectionExample = (preset: ProjectionConfig["preset"]) =>
  preset === "date-bin" ? EXAMPLES[1] : EXAMPLES[0];

/** Element ids that tie the tabs to the panel they control. */
export const projectionTabId = (id: string, preset: string) =>
  `${id}-${preset}-tab`;
export const projectionPanelId = (id: string) => `${id}-panel`;

const nextTabIndex = (key: string, index: number) =>
  key === "Home"
    ? 0
    : key === "End"
      ? EXAMPLES.length - 1
      : key === "ArrowRight"
        ? (index + 1) % EXAMPLES.length
        : key === "ArrowLeft"
          ? (index + EXAMPLES.length - 1) % EXAMPLES.length
          : null;

/** Example tabs with arrow-key, Home and End navigation. `onSelect` is called
 * only for a different tab. The lesson restarts and restores focus to it.
 */
export const ProjectionTabs = ({
  id,
  selected,
  onSelect,
}: {
  id: string;
  selected: ProjectionExample["preset"];
  onSelect: (preset: ProjectionExample["preset"]) => void;
}) => {
  const select = (preset: ProjectionExample["preset"]) => {
    if (preset !== selected) onSelect(preset);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = nextTabIndex(e.key, index);
    if (next === null) return;
    e.preventDefault();
    const tabs =
      e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]',
      );
    tabs?.[next].focus();
    select(EXAMPLES[next].preset);
  };
  return (
    <div
      className="projection-tabs"
      role="tablist"
      aria-label="Projection examples"
    >
      {EXAMPLES.map((tab, index) => (
        <button
          key={tab.preset}
          type="button"
          role="tab"
          id={projectionTabId(id, tab.preset)}
          aria-controls={projectionPanelId(id)}
          aria-selected={selected === tab.preset}
          tabIndex={selected === tab.preset ? 0 : -1}
          onClick={() => select(tab.preset)}
          onKeyDown={(e) => onKeyDown(e, index)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
};
