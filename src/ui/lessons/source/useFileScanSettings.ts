import { useState } from "react";

/** Keep editable number strings separate from the last valid simulation. */
export function useFileScanSettings<
  Config extends { keepPercent: number },
  Draft extends { filterEnabled: boolean; keepPercent: string },
  Run,
>(
  defaults: Config,
  toDraft: (config: Config) => Draft,
  parse: (draft: Draft) => Config,
  build: (config: Config) => Run,
) {
  const [draft, setDraft] = useState(() => toDraft(defaults));
  const [active, setActive] = useState(() => ({
    config: defaults,
    run: build(defaults),
  }));
  const [error, setError] = useState("");

  const onChange = (edit: Draft) => {
    // A hidden invalid percentage must not prevent turning the filter off.
    const next = edit.filterEnabled
      ? edit
      : { ...edit, keepPercent: String(active.config.keepPercent) };
    setDraft(next);
    const config = parse(next);
    try {
      // Reverting an incomplete edit to the active value should not rewind.
      if (
        (Object.keys(config) as (keyof Config)[]).some(
          (key) => config[key] !== active.config[key],
        )
      ) {
        setActive({ config, run: build(config) });
      }
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invalid settings");
    }
  };
  const onDefault = () => {
    setDraft(toDraft(defaults));
    setActive({ config: defaults, run: build(defaults) });
    setError("");
  };
  return { run: active.run, onDefault, settings: { draft, onChange, error } };
}
