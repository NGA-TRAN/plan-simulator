export const ProjectionGuide = ({ isDateBin }: { isDateBin: boolean }) => (
  <>
    <h2>A projection changes columns</h2>
    {isDateBin ? (
      <>
        <p>
          The input columns are key, timestamp and value. Output retains key and
          value and replaces timestamp with date_bin(timestamp), the start of
          the bin containing that timestamp. DATE_BIN is an expression inside
          ProjectionExec.
        </p>
        <h3>Time bins and NULL</h3>
        <p>
          Timestamps and bin starts are seconds relative to 2024-01-01 00:00:00
          UTC. With width 60 and origin 0, −1 becomes −60, 59 becomes 0, and 60
          becomes 60. Width changes the bin duration; origin shifts its
          boundaries. A NULL timestamp stays NULL. These are fixed-duration
          bins.
        </p>
      </>
    ) : (
      <p>
        The input has two example columns, a and b. Real projection inputs can
        have many more columns. Each output row contains a, a + b and a × b. For
        example, (a = 2, b = 4) becomes (2, 6, 8). The original b column is
        omitted.
      </p>
    )}
    <h3>Follow the values</h3>
    <p>
      Batches travel upward. Read each table from top to bottom. Click a batch,
      or focus it and press Enter or Space, to inspect its values and row
      identities. The diagram keeps the two latest output batches per partition
      and shows the next two upstream input batches with a count of additional
      batches.
    </p>
    <p>
      Click Projected rows to see all rows returned at the current point in the
      simulation. Inspect data includes the full input fixture and the returned
      outputs. Changing a setting immediately pauses playback at the start.
      Switching tabs keeps your settings. Default example resets the selected
      tab.
    </p>
    <h3>Inspect inside</h3>
    <p>
      Inspect inside opens a batch explanation. Step through the expressions in
      output-column order: retained columns reuse their input Arrow arrays,
      computed expressions produce result arrays, then all arrays form one
      output batch. Each expression reads the original input batch. These are
      explanation steps within one poll; they do not add queues, parallel
      workers or processing delays. Before the first output, the panel labels
      its sample as a first-batch preview.
    </p>
    <h3>One batch in, one batch out</h3>
    <p>
      DataFusion ProjectionExec polls its input only when downstream requests a
      batch. It evaluates the expressions on that batch and returns the result
      in the same poll. It has no internal batch queue or read-ahead buffer.
      Computed columns can still allocate memory. Tables below the operator are
      upstream input; tables above it are display history. Batches move
      continuously and clip at the available space. Inside the box, input column
      values follow dependency paths into each expression and its output array.
      This stretches one poll into an illustration; it adds no semantic
      processing delay.
    </p>
    <p>
      Input batches per partition defaults to four and can be set from 1 to 12.
      Each partition gets that many full batches. With two rows per batch, the
      default is eight rows per partition.
    </p>
    <h3>Sorted and unsorted inputs</h3>
    <p>
      Projection accepts both and evaluates each row independently. It preserves
      row sequence and batch boundaries; it does not sort, filter or move rows
      between partitions.{" "}
      {isDateBin
        ? "This fixture includes boundary and NULL timestamps and repeats for larger inputs. Binning changes timestamp values without reordering rows."
        : "The arithmetic example arrives sorted by a within each partition and retains a. Sorting by b would not imply sorted a + b or a × b results."}{" "}
      Ordering metadata for computed expressions needs separate proof.
    </p>
    <p>
      These are fixed small-integer arithmetic and fixed-second DATE_BIN
      examples. Arbitrary expressions, arithmetic NULLs/overflow, calendar
      intervals and timezone conversion need their own contracts. Row IDs are
      inspection labels, not extra data columns. Batch travel time is
      illustrative.
    </p>
  </>
);
