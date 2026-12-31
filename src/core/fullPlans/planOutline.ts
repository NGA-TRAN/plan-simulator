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
  type Entry = {
    node: T;
    depth: number;
    consumer: T | null;
    // Only the immediate edge has a role. Its unary descendants still
    // belong to that branch when positioning a two-input diagram.
    role?: "build" | "probe";
    branch?: "build" | "probe";
  };
  const entries: Entry[] = [];
  function visit(
    id: string,
    depth: number,
    consumer: T | null,
    role?: Entry["role"],
    branch = role,
  ) {
    const node = byId.get(id);
    if (!node) throw new Error(`Missing plan node ${id}`);
    if (entries.some((entry) => entry.node === node))
      throw new Error(`Repeated input ${id}: expected a physical tree`);
    entries.push({ node, depth, consumer, role, branch });
    const { input } = node;
    if (input === null) return;
    if (typeof input === "string")
      visit(input, depth + 1, node, undefined, branch);
    else {
      visit(input.build, depth + 1, node, "build");
      visit(input.probe, depth + 1, node, "probe");
    }
  }
  visit(root, 0, null);
  if (entries.length !== nodes.length)
    throw new Error("Disconnected plan node");
  return entries;
}
