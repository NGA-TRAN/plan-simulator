export const SortGuide = ({ fetch }: { fetch: number | null }) => (
  <>
    <h2>Each partition waits for its own last batch</h2>
    {fetch === null ? (
      <p>
        The smallest key could be in the last batch. With the defaults, P0 reads
        B1 and B3 while P1 reads only B2. Watch P1 return its first batch while
        P0 is still buffering. Set Fetch to First 3 to compare with TopK.
      </p>
    ) : (
      <>
        <p>
          LIMIT {fetch} makes SortExec use TopK. It still has to read the last
          batch: a better key might be there. When the set is full its worst key
          is the cutoff. Better rows evict a candidate; ties at the cutoff and
          worse rows are rejected. NULL counts as a key value rather than an
          unset cutoff.
        </p>
        <h3>Why a partition can return fewer than K</h3>
        <p>
          At batch boundaries a full set can tighten a filter shared by all
          partitions. Each row in a new batch must beat that threshold to enter
          the local set. Even a partition with room can reject every row. This
          filter does not remove candidates already held elsewhere.
        </p>
        <p>
          Decisions and cutoffs are inferred rather than measured, and
          candidates appear best-first rather than in heap layout. The recorded
          output identifies which tied rows survived and their final order. K
          bounds candidate count rather than memory in bytes.
        </p>
      </>
    )}
    <h3>Reading the diagram</h3>
    <p>
      Input batches are assigned in turn to P0, P1 and so on. They enter from
      below. Each row keeps its key k, value v and original batch label as it
      moves into sorted order. Read the buffer from top to bottom, left column
      first. Sorted batches leave at the top, in the same partition. Click a
      batch, or focus it and press Enter or Space, to see its rows.
    </p>
    <h3>Local order vs. global order</h3>
    <p>
      Compare the first keys returned by each partition. For a global ORDER BY,
      DataFusion adds a separate SortPreservingMergeExec above these streams.
      This lesson stops before that merge. Try one partition to sort all rows
      together.
    </p>
    {fetch === null ? (
      <>
        <h3>In-memory sort steps</h3>
        <p>
          For these small inputs, DataFusion sorts each partition as one batch,
          combining batches if needed, and splits the result into batch_size
          rows. Here batch_size equals the input&apos;s rows per batch. Above 1
          MiB of buffered data it sorts each batch and merges them instead, and
          with a memory limit it can spill sorted runs to disk. Those paths are
          not shown in this lesson.
        </p>
      </>
    ) : (
      <p>
        A limited merge can stop reading early. Here DataFusion drains every
        local sort directly, so the total returned can exceed the SQL LIMIT.
        Recorded batch order matters for the shared filter and is preserved.
      </p>
    )}
    <h3>NULLs and ties</h3>
    <p>
      DataFusion&apos;s default puts NULL last for ascending sorts and first for
      descending ones. Rows with equal keys have no guaranteed relative order.
    </p>
    <h3>Scope</h3>
    <p>
      One to four partitions with no declared input ordering. Every batch you
      see, its rows and their order come from DataFusion runs of this
      lesson&apos;s input. The rows held inside the operator are deduced from
      the batches it has read. The event times and the sorting animation are
      illustrative; they do not measure native compute time.
    </p>
  </>
);
