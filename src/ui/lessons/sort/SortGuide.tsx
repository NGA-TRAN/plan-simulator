export const SortGuide = () => (
  <>
    <h2>Same rows, different work</h2>
    <p>
      Try one partition. Step to the first input batch, then compare the
      following settings. B1, B2, … label batches in the current input.
    </p>
    <ul>
      <li>
        <strong>Unordered · All rows:</strong> keep every row. The smallest key
        could be in the last batch.
      </li>
      <li>
        <strong>Unordered · First 3:</strong> keep up to three candidates. A
        better row replaces the worst. TopK still reads to the end.
      </li>
      <li>
        <strong>Already sorted · All rows:</strong> forward each batch
        unchanged.
      </li>
      <li>
        <strong>Already sorted · First 3:</strong> return the first three rows
        and stop asking for batches.
      </li>
    </ul>
    <p>
      Already sorted arranges the same rows within each partition and declares
      that order on the scan. The lesson keeps SortExec in the plan to show how
      it uses this guarantee. Sorted-looking values alone are not enough.
    </p>
    <h3>Why can TopK return fewer than K?</h3>
    <p>
      Once a partition has K candidates, it can share its worst key as a cutoff.
      New rows in any partition must beat it, even where there is room. The
      cutoff alone never evicts a candidate. Peak counts retained rows, not
      memory in bytes.
    </p>
    <h3>Read from bottom to top</h3>
    <p>
      Click a batch or press Enter to inspect it. DataFusion returns each
      partition separately here. Multiple sorted partitions need a merge for
      global order. Only k determines order; v identifies rows and does not
      break ties.
    </p>
  </>
);
