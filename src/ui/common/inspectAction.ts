/** Keyboard and pointer activation for inspectable SVG regions. */
export const inspectAction = (action: () => void) => ({
  role: "button" as const,
  tabIndex: 0,
  className: "flow-token",
  onClick: action,
  onKeyDown: (event: React.KeyboardEvent<SVGGElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  },
});
