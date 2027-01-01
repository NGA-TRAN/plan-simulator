export const MergeGuide = () => (
  <>
    <h2>Local order becomes global order</h2>
    <p>
      Read from bottom to top. With Skip 0, start where SortExec ends. The
      batches below the merge preview sorted returns, not rows already read. The
      input batch setting counts the original source batches before Sort. From
      shows the input partition and original batch, not extra SQL columns.
    </p>
    <h3>Why look at just the heads?</h3>
    <p>
      Each partition is sorted across batch boundaries. No later row can come
      before its first unread row (the head). Once every partition has a head or
      has ended, the best head is safe to take. DataFusion remembers comparisons
      in a tournament called a loser tree. Only the winner’s path needs
      updating.
    </p>
    <h3>Try Next event</h3>
    <p>
      With the defaults, P1 supplies 1 and 2, then P0 supplies both 3s. The
      dashed batch becomes solid at Ready. Step once more: only now does the
      merge return the batch and count its four rows.
    </p>
    <p>
      Both heads reach 5. In this run P0 wins the tie and runs out of rows in
      its batch. P1’s 5 must wait: P0 could have another 5. Only a new head or
      the end of P0 lets the merge continue.
    </p>
    <h3>Ties, NULLs and fetch</h3>
    <p>
      ASC puts NULL last and DESC puts it first here. DataFusion uses
      round-robin tie handling by default, not a fixed cycle through all inputs.
      The displayed tie order is from this run. ORDER BY k does not guarantee an
      order among equal keys.
    </p>
    <p>
      A finite Fetch runs the query with LIMIT. The sort changes to TopK, so the
      merge can receive different batches. Try First 5: the second batch is
      ready with just one row. Rows left in the cursors are not returned.
      Stopping does not prove that every input ended.
    </p>
    <h3>Try Skip 2 and First 3</h3>
    <p>
      Skip adds SQL OFFSET. Now the bottom previews are source batches. Each
      sort reads its partition before returning rows. TopK can return fewer than
      five per partition. The merge needs up to five rows in total: two to skip
      and three to keep.
    </p>
    <p>
      With the other defaults, the merge returns [1, 2, 3, 3] and [4].
      GlobalLimitExec skips the crossed-out keys 1 and 2, returning [3, 3] and
      [4] in separate batches. Skipping a whole batch produces no result batch.
      With All rows there is no TopK or merge cap, just the offset.
    </p>
    <h3>What was recorded?</h3>
    <p>
      Batch rows, return order and stream ends come from DataFusion. The heads
      and picks explain those results using unique v values. They are not
      recorded comparisons or memory measurements. The animation does not
      measure wait time or assign workers. One input is omitted because this
      query needs no merge then.
    </p>
  </>
);
