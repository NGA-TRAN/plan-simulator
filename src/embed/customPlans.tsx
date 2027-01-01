import { useEffect, useState } from "react";
import { prepareUnaryPlan } from "../core/unaryPlan.ts";
import { preparePhysicalPlan } from "../core/physical/playback.ts";
import type {
  CompletedQuery,
  DatasetLearning,
  ResolvedInputs,
  StrictParser,
} from "../planImport/contract.ts";
import {
  importPhysicalPlan,
  importQueryPlan,
  inspectPhysicalPlan,
} from "../planImport/importPlan.ts";
import { PlanShell } from "../ui/fullPlans/PlanViewport.tsx";
import { CustomPlayback } from "../ui/customPlans/CustomPlayback.tsx";
import { Submission } from "../ui/customPlans/PlanContext.tsx";
import planStyles from "../ui/fullPlans/peakHour.css?inline";
import joinStyles from "../ui/fullPlans/joinPreview.css?inline";
import styles from "../ui/customPlans/custom.css?inline";
import { ShadowSurface } from "./ShadowSurface.tsx";

export type CustomPlanRequestV1 = Readonly<{
  version: 1;
  origin: "query-engine";
  completed: CompletedQuery;
  resolved: ResolvedInputs;
  /** From the catalog entry matching the completed dataset ID and version. */
  learning?: DatasetLearning;
}>;

export interface CustomPlanSimulationProps {
  readonly request: CustomPlanRequestV1;
  readonly parsePhysicalPlanStrict: StrictParser;
  /** One per explicit Simulate action, not a session or a React key. */
  readonly navigationRequestId: string;
  readonly theme: "light" | "dark";
  /** Keep mounted while inactive. Returning never restarts playback. */
  readonly active: boolean;
  /** Open the host's editor without submitting SQL or clearing this session. */
  readonly onNewPlan?: () => void;
}

async function prepare(
  { completed, resolved }: CustomPlanRequestV1,
  parse: StrictParser,
) {
  if (resolved.status === "available" && resolved.version === 2) {
    const result = await importPhysicalPlan(completed, resolved, parse);
    if (result.status === "unsupported") return result;
    try {
      return {
        status: "ready" as const,
        playback: { run: preparePhysicalPlan(result.plan) },
      };
    } catch (error) {
      return {
        status: "unsupported" as const,
        tree: result.tree,
        diagnostics: [
          {
            code: "UNSUPPORTED_EXECUTION",
            message:
              error instanceof Error
                ? error.message
                : "This plan exceeds the supported playback profile.",
            span: undefined,
          },
        ],
      };
    }
  }
  const result = await importQueryPlan(completed, resolved, parse);
  if (result.status === "unsupported") {
    // A resolver failure may still leave a displayable Explain. Do not
    // substitute a different submission or turn measured text into input.
    const display =
      resolved.status === "unavailable"
        ? completed.physicalPlan
        : result.diagnostics[0]?.code === "UNSUPPORTED_PROFILE"
          ? resolved.physicalPlan
          : undefined;
    return {
      ...result,
      tree: display ? inspectPhysicalPlan(display, parse).tree : result.tree,
    };
  }
  return {
    status: "ready" as const,
    playback: {
      run: prepareUnaryPlan(result.plan),
      source: result.plan.source,
    },
  };
}

const Session = ({
  request,
  parsePhysicalPlanStrict,
  active,
  navigationRequestId,
  onNewPlan,
}: CustomPlanSimulationProps) => {
  // The host may reconstruct props while navigating. Validate once per
  // immutable submission and ignore late completions from a replaced session.
  const [initial] = useState(() => ({ request, parsePhysicalPlanStrict }));
  const [report, setReport] = useState<Awaited<ReturnType<typeof prepare>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    prepare(initial.request, initial.parsePhysicalPlanStrict).then(
      (result) => {
        if (live) setReport(result);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [initial]);
  const { completed, resolved, learning } = initial.request;
  return (
    <>
      <Submission
        completed={completed}
        input={
          report?.status === "ready" && resolved.status === "available"
            ? resolved
            : undefined
        }
        onNewPlan={onNewPlan}
      />
      <PlanReport
        {...{ failed, report, learning, active, navigationRequestId }}
      />
    </>
  );
};

const PlanReport = ({
  failed,
  report,
  learning,
  active,
  navigationRequestId,
}: {
  failed: boolean;
  report?: Awaited<ReturnType<typeof prepare>>;
  learning?: DatasetLearning;
  active: boolean;
  navigationRequestId: string;
}) => {
  if (failed)
    return (
      <p role="alert">
        Could not validate this physical plan. Resolve the original submission
        again.
      </p>
    );
  if (!report) return <p role="status">Checking the physical plan…</p>;
  if (report.status === "unsupported")
    return (
      <section className="fp-panel cp-report">
        <h2>Simulation unavailable</h2>
        <div role="alert">
          {report.diagnostics.map((d, i) => (
            <p key={i}>
              <strong>{d.code}</strong>
              {d.span ? ` · Line ${d.span.line}` : ""} · {d.message}
            </p>
          ))}
        </div>
        {report.tree.length > 0 && (
          <>
            <h3>Physical plan</h3>
            <ol>
              {report.tree.map((n) => (
                <li
                  key={n.path.join(".")}
                  style={{ marginLeft: Math.min(n.path.length, 12) * 10 }}
                >
                  <strong>{n.operator}</strong>{" "}
                  {n.properties
                    .map((p) =>
                      p.name ? `${p.name}=${p.rawValue}` : p.rawValue,
                    )
                    .join(", ")}
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
    );
  return (
    <CustomPlayback
      {...report.playback}
      learning={learning}
      active={active}
      navigationRequestId={navigationRequestId}
    />
  );
};

export const CustomPlanSimulation = (props: CustomPlanSimulationProps) => {
  const { version, origin, completed, resolved } = props.request;
  const supported = version === 1 && origin === "query-engine";
  const key = supported
    ? JSON.stringify([
        completed.request.id,
        completed.simulationInputs?.status === "available"
          ? completed.simulationInputs.bindingId
          : null,
        resolved.status === "available"
          ? [resolved.bindingId, resolved.planFingerprint]
          : resolved.reason,
      ])
    : "";
  return (
    <ShadowSurface
      theme={props.theme}
      extraStyles={planStyles + joinStyles + styles}
    >
      {() => (
        <PlanShell className="cp-shell">
          <div className="fp-page">
            {supported ? (
              <Session key={key} {...props} />
            ) : (
              <p role="alert">Unsupported Custom Plans request.</p>
            )}
          </div>
        </PlanShell>
      )}
    </ShadowSurface>
  );
};
