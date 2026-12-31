import type { Comparison } from "../../../core/source.ts";
import { COLORS } from "../../../presentation/colors.ts";
import { fileDataColor } from "../../../presentation/dataGlyphs.ts";
import { FileGlyph, RecordBatchFrame } from "../../common/DataGlyphs.tsx";

const format = (value: number) => value.toLocaleString("en-US");

export const ParallelScanGuide = ({
  comparison,
}: {
  comparison: Comparison;
}) => {
  const outputBatchesPerFile =
    comparison.totals.outputBatches / comparison.input.fileCount;
  const outputRowsPerFile =
    comparison.totals.outputRows / comparison.input.fileCount;
  return (
    <div className="guide-content">
      <h2 id="panel-title">Reading files into RecordBatches</h2>
      <p>
        Read each plan from bottom to top. Files queue below{" "}
        <code>DataSourceExec</code>; Arrow RecordBatches leave above it.
      </p>
      <p>
        These examples scan files. In DataFusion, a TableProvider plans a scan;
        its execution plan produces a stream of Arrow RecordBatches. Memory
        sources can already hold batches, and custom providers can read external
        data. A provider is not a file or a batch flowing through the diagram.
      </p>
      <div
        className="lineage-example"
        aria-label="A file becomes batches with matching color bands"
      >
        <svg width="41" height="35" viewBox="0 0 41 35">
          <FileGlyph
            width={41}
            height={35}
            color={fileDataColor(1)}
            label="F1"
          />
        </svg>
        <span aria-hidden="true">→</span>
        {Array.from({ length: outputBatchesPerFile }, (_, index) => (
          <svg
            key={index}
            width="118"
            height={comparison.input.filterEnabled ? 34 : 26}
            viewBox={`0 0 118 ${comparison.input.filterEnabled ? 34 : 26}`}
          >
            <RecordBatchFrame
              width={117}
              height={comparison.input.filterEnabled ? 33 : 25}
              color={fileDataColor(1)}
            />
            <text
              x="57"
              y="15"
              textAnchor="middle"
              fill={COLORS.ink}
              fontSize="10"
            >
              F1·B{index + 1}
            </text>
            {comparison.input.filterEnabled && (
              <text
                x="57"
                y="28"
                textAnchor="middle"
                fill={COLORS.muted}
                fontSize="9"
              >
                {format(
                  Math.min(
                    comparison.input.rowsPerBatch,
                    outputRowsPerFile - index * comparison.input.rowsPerBatch,
                  ),
                )}{" "}
                rows
              </text>
            )}
          </svg>
        ))}
        {outputBatchesPerFile === 0 && <span>No output rows</span>}
      </div>
      <p>
        Folded documents are files. Each flat outlined piece is one RecordBatch,
        emitted separately as it becomes ready. The matching color bands show
        where the data came from; IDs distinguish files when colors repeat.
        Native sources may combine or split batches across file boundaries; this
        lesson uses per-file packing.
      </p>
      <p>
        More batches per file makes each piece thinner. When filtering, a
        partial batch is thinner than a full batch; tiny batches have a minimum
        height to stay visible. Row labels give exact counts; thickness does not
        measure memory usage.
      </p>
      <h3>One queue per partition</h3>
      <p>
        A partition reads one file after another. Different partitions run at
        the same time. With more than four streams, the middle ones are
        represented by dots. Their work still counts.
      </p>
      <p>
        Inside DataSourceExec, follow the last consumed read upward to its
        RecordBatch. Filtering adds Keep / pack: kept and removed rows, plus
        retained rows held toward the next batch. No output means the read
        returned no batch yet; it does not mean the stream ended. Highlights
        explain existing events and add no processing time. Packing within a
        file and flushing its tail are teaching policies; native readers can
        pack differently. Await data represents waiting on upstream input rather
        than a CPU busy loop or a 1:1 I/O request per batch.
      </p>
      <h3>Why the speedup is ideal</h3>
      <p>
        Files take equal work, stay in their assigned groups, and have enough
        CPU and I/O capacity. The runs start together and do not compete for
        resources. This illustrates parallelism; it does not predict query
        speed.
      </p>
      {comparison.input.filterEnabled ? (
        <>
          <h3>Filtering while reading</h3>
          <p>
            Each file starts with {comparison.input.batchesPerFile} chunks of{" "}
            {format(comparison.input.rowsPerBatch)} rows. Keeping{" "}
            {comparison.input.keepPercent}% leaves {format(outputRowsPerFile)}{" "}
            rows per file, packed into {outputBatchesPerFile} output{" "}
            {outputBatchesPerFile === 1 ? "batch" : "batches"}. “Rows per batch”
            is the capacity: survivors fill each batch, with a smaller final
            batch when needed. Empty batches are skipped.
          </p>
          <p>
            This lesson applies the same percentage to each file, rounds
            retained rows down per file, and never mixes files in a batch. All
            input chunks still take one unit to read. Filtering changes output
            counts while leaving scan speed unchanged, so progress follows reads
            even at 0%. The polling inspector shows rows read, kept, removed and
            buffered.
          </p>
          <p>
            Packing and flushing at each file boundary are teaching assumptions.
            Native batch boundaries depend on the reader. Real filter pushdown
            can save I/O or decoding work; those savings are not modeled here.
          </p>
        </>
      ) : (
        <p>
          Each file produces {comparison.input.batchesPerFile}{" "}
          {comparison.input.batchesPerFile === 1 ? "batch" : "batches"}, with{" "}
          {format(comparison.input.rowsPerBatch)} rows per batch. Row count does
          not change the timing in this lesson.
        </p>
      )}
      <details>
        <summary>DataFusion settings and model assumptions</summary>
        <p>
          <code>target_partitions</code> is a planning target. Actual scan
          partitions depend on file groups, splitting, source capabilities and
          ordering. This lesson balances whole files and models work stealing as
          disabled.
        </p>
        <p>
          The audited DataFusion version defaults to available execution
          parallelism, which is not necessarily the number of physical cores.
          These examples use explicit values to stay comparable across devices.
        </p>
        <p>
          With two batches per file, 40 files across 6 partitions takes 14
          simulated units, giving about 5.71× speedup. Each input chunk costs
          one unit. Startup and polling overhead are excluded.
        </p>
        <a
          href="https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/source.rs"
          target="_blank"
          rel="noreferrer"
        >
          DataFusion 55.2.0 source ↗
        </a>
      </details>
    </div>
  );
};
