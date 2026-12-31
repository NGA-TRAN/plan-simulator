type PlanNode = {
  id: string;
  input: null | string | { build: string; probe: string };
};

/** Root first, in physical input order. A tree, not an execution schedule. */
export function planOutline<T extends PlanNode>(
  nodes: readonly T[],
  root: string,
) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.size !== nodes.length) throw new Error("Duplicate plan node ID");
  type Entry = { node: T; depth: number; role?: "build" | "probe" };
  const entries: Entry[] = [];
  function visit(id: string, depth: number, role?: Entry["role"]) {
    const node = byId.get(id);
    if (!node) throw new Error(`Missing plan node ${id}`);
    if (entries.some((entry) => entry.node === node))
      throw new Error(`Repeated input ${id}: expected a physical tree`);
    entries.push({ node, depth, role });
    const { input } = node;
    if (input === null) return;
    if (typeof input === "string") visit(input, depth + 1);
    else {
      visit(input.build, depth + 1, "build");
      visit(input.probe, depth + 1, "probe");
    }
  }
  visit(root, 0);
  if (entries.length !== nodes.length)
    throw new Error("Disconnected plan node");
  return entries;
}
