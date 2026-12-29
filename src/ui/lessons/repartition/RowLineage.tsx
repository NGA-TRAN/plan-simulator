import type { Row } from "../../../core/repartition.ts";
import { KEY_COLORS } from "./repartitionPresentation.ts";

export const RowLineage = ({ rows }: { rows: Row[] }) => (
  <div>
    <h2>Batch lineage · {rows.length} rows</h2>
    <p className="inspector-explanation">
      Row IDs retain their original input and batch, including after assembly
      combines pieces.
    </p>
    <ul className="lineage-list">
      {rows.map((row) => (
        <li key={row.id}>
          <span style={{ color: KEY_COLORS[row.key] }}>● {row.key}</span>
          <code>{row.id}</code>
        </li>
      ))}
    </ul>
  </div>
);
