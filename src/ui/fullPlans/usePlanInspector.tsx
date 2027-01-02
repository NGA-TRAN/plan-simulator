import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type OpenInspector = (title: string, content: ReactNode) => void;

/** One dialog per layout, shared by the overview and its live operator views. */
export function usePlanInspector(pause: () => void, active = true) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!active) ref.current?.close();
  }, [active]);
  const titleId = useId();
  const [panel, setPanel] = useState<{ title: string; content: ReactNode }>();
  const open: OpenInspector = (title, content) => {
    pause();
    setPanel({ title, content });
    ref.current?.showModal();
  };
  const dialog = (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onKeyDown={(e) => e.stopPropagation()}
      onClose={(event) => {
        // Switching from a probe to its build can reopen the dialog before
        // the browser delivers the previous panel's queued close event.
        if (!event.currentTarget.open) setPanel(undefined);
      }}
    >
      <div className="fp-heading">
        <h2 id={titleId}>{panel?.title}</h2>
        <button
          className="button secondary"
          onClick={() => ref.current?.close()}
        >
          Close
        </button>
      </div>
      <div className="fp-dialog-body">{panel?.content}</div>
    </dialog>
  );
  return { open, dialog };
}
