import { fitsUnaryBudget } from "../core/unaryPlan.ts";
import {
  Incompatible,
  type BoundPlan,
  type CompletedQuery,
  type Diagnostic,
  type LocatedNode,
  type ParsedNode,
  type ResolvedInputs,
  type StrictParser,
} from "./contract.ts";
import { checkOperators } from "./operators.ts";
import { bindSource } from "./source.ts";
import { bindTree } from "./bindTree.ts";
import type { PhysicalPlan } from "../core/physical/types.ts";

type Failure = {
  status: "unsupported";
  tree: LocatedNode[];
  diagnostics: readonly Diagnostic[];
};
type Inspection = Failure | { status: "needs-input"; tree: LocatedNode[] };
type ImportResult =
  Failure | { status: "ready"; tree: LocatedNode[]; plan: BoundPlan };

function failure(diagnostic: Diagnostic, tree: LocatedNode[] = []): Failure {
  return { status: "unsupported", tree, diagnostics: [diagnostic] };
}

function sizeError(text: string) {
  if (text.length > 1_048_576)
    return failure({
      code: "LIMIT_EXCEEDED",
      message: "Physical plan exceeds the import size limit.",
    });
}

function inspectTree(text: string, parse: StrictParser) {
  const parsed = parse(text);
  if (parsed.originalText !== text)
    return failure({
      code: "TEXT_MISMATCH",
      message: "Parser input differs from the submitted plan.",
    });
  if (!parsed.ok)
    return {
      status: "unsupported" as const,
      tree: [],
      diagnostics: parsed.diagnostics,
    };
  const tree: LocatedNode[] = [];
  function visit(node: ParsedNode, path: number[]) {
    if (path.length > 64 || tree.length >= 512)
      throw new Incompatible(
        "LIMIT_EXCEEDED",
        "Plan exceeds 512 nodes or 64 levels of nesting.",
      );
    tree.push({ ...node, path });
    node.children.forEach((child, i) => visit(child, [...path, i]));
  }
  try {
    visit(parsed.root, []);
    return { status: "checked" as const, tree };
  } catch (error) {
    if (!(error instanceof Incompatible)) throw error;
    return failure(
      error.diagnostic,
      error.diagnostic.code === "LIMIT_EXCEEDED" ? [] : tree,
    );
  }
}

/** A syntactically supported plan alone is never enough to start playback. */
export function inspectPhysicalPlan(
  text: string,
  parse: StrictParser,
): Inspection {
  const report = sizeError(text) ?? inspectTree(text, parse);
  if (report.status === "unsupported") return report;
  try {
    checkOperators(report.tree);
  } catch (error) {
    if (!(error instanceof Incompatible)) throw error;
    return failure(error.diagnostic, report.tree);
  }
  return { status: "needs-input", tree: report.tree };
}

async function fingerprint(text: string) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

// The resolver returns a copy of the submitted manifest. Preserve array
// order (especially batch assignments) but ignore object key order.
function sameMetadata(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const entries = Object.entries(a);
  return (
    entries.length === Object.keys(b).length &&
    entries.every(
      ([key, value]) =>
        Object.hasOwn(b, key) && sameMetadata(value, Reflect.get(b, key)),
    )
  );
}

// The host retains the completed submission independently of the resolver.
// A plan hash alone cannot identify the selected columns of a memory scan.
function sameSubmission(
  run: CompletedQuery,
  input: Extract<ResolvedInputs, { status: "available" }>,
) {
  const expected = run.simulationInputs;
  const { request, dataset, effectiveSettings: settings } = input;
  if (
    run.status !== "ok" ||
    expected?.status !== "available" ||
    expected.version !== input.version ||
    !sameMetadata(expected.nodes, input.nodes) ||
    !expected.bindingId ||
    expected.bindingId !== input.bindingId ||
    expected.planFingerprint !== input.planFingerprint ||
    expected.packageVersion !== input.packageVersion ||
    expected.wasmFingerprint !== input.wasmFingerprint ||
    expected.dataset.fingerprint !== dataset.fingerprint ||
    !sameMetadata(expected.effectiveSettings, settings) ||
    !sameMetadata(expected.scans, input.scans) ||
    expected.dataset.layout !== dataset.layout ||
    run.engineVersion !== input.engineVersion ||
    run.request.id !== request.id ||
    run.request.action !== request.action ||
    (request.action !== "analyze" && run.physicalPlan !== input.physicalPlan) ||
    (request.action === "run"
      ? input.version !== 2 || run.request.sql !== request.sql
      : !["explain", "analyze"].includes(request.action))
  )
    return false;
  if (
    ![expected.dataset, run.request.dataset, request.dataset].every(
      (d) => d.id === dataset.id && d.version === dataset.version,
    )
  )
    return false;
  return [request, run.request].every(
    (r) =>
      r.version === 1 &&
      r.simulationInputs?.version === input.version &&
      r.settings.batchSize === settings.batchSize &&
      r.settings.targetPartitions === settings.targetPartitions &&
      (r.settings.rangeLayout ?? false) === settings.rangeLayout &&
      Object.entries(r.settings.optimizer ?? {}).every(
        ([key, value]) => settings.optimizer?.[key] === value,
      ),
  );
}

/** Consume only a trusted host's resolved snapshot. Never execute or retain
 * SQL, call the engine or infer execution events from Analyze metrics. */
async function validateSubmission(
  run: CompletedQuery,
  input: ResolvedInputs,
  parse: StrictParser,
  version: 1 | 2,
) {
  if (input.status === "unavailable")
    return failure({
      code: input.reason,
      message: input.message,
      path: input.path,
    });
  const { physicalPlan } = input;
  const limit = sizeError(physicalPlan);
  if (limit) return limit;
  const digest = await fingerprint(physicalPlan);
  if (
    input.version !== version ||
    digest !== input.planFingerprint ||
    !sameSubmission(run, input)
  )
    return mismatch();
  const { dataset, effectiveSettings } = input;
  const { batchSize, targetPartitions } = effectiveSettings;
  if (
    input.engineVersion !== "56.0.0" ||
    !dataset.id.trim() ||
    !dataset.version.trim() ||
    !dataset.fingerprint ||
    !(
      version === 1 ? ["default"] : ["default", "mixed", "sorted-ranges"]
    ).includes(dataset.layout) ||
    effectiveSettings.rangeLayout !== (dataset.layout === "sorted-ranges") ||
    ![batchSize, targetPartitions].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    )
  )
    return failure({
      code: "UNSUPPORTED_PROFILE",
      message:
        "Expected DataFusion 56.0.0, a supported versioned dataset layout and positive session settings.",
    });
  const report = inspectTree(physicalPlan, parse);
  if (report.status === "unsupported") return report;
  const { tree } = report;
  if (tree.some((n) => n.metrics !== null))
    return failure(
      {
        code: "ANNOTATED_PLAN",
        message: "Resolve the unannotated physical plan from this submission.",
      },
      tree,
    );
  return { status: "checked" as const, tree, input };
}

export async function importPhysicalPlan(
  run: CompletedQuery,
  input: ResolvedInputs,
  parse: StrictParser,
): Promise<
  Failure | { status: "ready"; tree: LocatedNode[]; plan: PhysicalPlan }
> {
  const report = await validateSubmission(run, input, parse, 2);
  if (report.status === "unsupported") return report;
  // DF56 can print COUNT(TRY_CAST(x AS INT)) as COUNT(x), with identical
  // physical schema and state slots. Legacy V2 manifests lack bindings;
  // only there, veto explicit casts without deriving execution from SQL.
  const aggregate = report.tree.find((n) => n.operator === "AggregateExec");
  if (aggregate) {
    const sql = report.input.request.sql;
    if (run.request.sql !== sql) return mismatch();
    const aggregates =
      report.input.nodes?.filter((n) => n.operator === "AggregateExec") ?? [];
    const bound = aggregates.filter((n) => n.aggregateArguments !== undefined);
    if (bound.length && bound.length !== aggregates.length)
      return failure(
        {
          code: "INVALID_AGGREGATE_ARGUMENT",
          message: "Expected physical arguments on every aggregate.",
          path: aggregate.path,
          span: aggregate.span,
        },
        report.tree,
      );
    if (
      !bound.length &&
      (!sql?.trim() || /\b(?:try_cast|cast|safe_cast|convert)\b|::/i.test(sql))
    )
      return failure(
        {
          code: "UNVERIFIED_AGGREGATE_ARGUMENT",
          message:
            "The physical plan can hide casts inside aggregates. Use a Query Engine build that supplies physical argument expressions.",
          path: aggregate.path,
          span: aggregate.span,
        },
        report.tree,
      );
  }
  try {
    const plan = bindTree(report.tree, report.input, sameMetadata);
    return { status: "ready", tree: report.tree, plan };
  } catch (error) {
    if (!(error instanceof Incompatible)) throw error;
    return failure(error.diagnostic, report.tree);
  }
}

export async function importQueryPlan(
  run: CompletedQuery,
  input: ResolvedInputs,
  parse: StrictParser,
): Promise<ImportResult> {
  const report = await validateSubmission(run, input, parse, 1);
  if (report.status === "unsupported") return report;
  const {
    tree,
    input: {
      scans,
      tables,
      effectiveSettings: { batchSize },
    },
  } = report;
  try {
    const { scan, sizes, binders } = checkOperators(tree);
    const source = bindSource(scan, sizes, scans, tables);
    let schema = source.schema;
    const steps = binders.map((bind) => {
      const step = bind(schema, sizes.length);
      schema = step.schema;
      return step;
    });
    const plan = { source, steps, batchSize };
    if (!fitsUnaryBudget(plan))
      return failure(
        {
          code: "LIMIT_EXCEEDED",
          message:
            "Playback would exceed the batch or cell budget. Try fewer rows or a shorter plan.",
        },
        tree,
      );
    return { status: "ready", tree, plan };
  } catch (error) {
    if (!(error instanceof Incompatible)) throw error;
    return failure(error.diagnostic, tree);
  }
}

function mismatch() {
  return failure({
    code: "BINDING_MISMATCH",
    message:
      "Resolved inputs do not match this completed query. Resolve its original result again.",
  });
}
