import { useCallback, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import appStyles from "../ui/common/lesson.css?inline";

const styles = appStyles.replaceAll(":root", "[data-theme]");

export const ShadowSurface = ({
  theme,
  extraStyles,
  children,
}: {
  theme: "light" | "dark";
  extraStyles: string;
  children: (root: ShadowRoot) => ReactNode;
}) => {
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  const attach = useCallback((host: HTMLDivElement | null) => {
    if (host) setRoot(host.shadowRoot ?? host.attachShadow({ mode: "open" }));
  }, []);
  return (
    <div ref={attach}>
      {root &&
        createPortal(
          <>
            <style>{styles + extraStyles}</style>
            <div data-theme={theme}>{children(root)}</div>
          </>,
          root,
        )}
    </div>
  );
};
