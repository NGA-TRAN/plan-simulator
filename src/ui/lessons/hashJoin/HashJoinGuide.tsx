export const HashJoinGuide = () => (
  <>
    <h2>Left builds; right probes</h2>
    <p>
      DataFusion runs SQL in your browser and returns the joined rows. Both
      views use one query with the requested partition target. Teaching steps
      use the selected layout and intervals. DataFusion replay shows the actual
      physical mode, input sides and batch order. DataFusion may swap sides,
      choose another mode or assign keys to different partitions. Switching
      timelines restarts playback.
    </p>
    <p>
      Replay explains equality candidates from recorded keys, not measured hash
      lookups. Only the join’s own batches increment its output counters. The
      dynamic filter controls describe the teaching example; a replay’s what-if
      filter never changes the recorded batches.
    </p>
    <p>
      When downstream asks for a result, the join pulls batches from the left
      until that build input ends. It then uses the index to probe right-side
      batches as needed. The queues show upcoming input, not measured buffers.
      This example assumes no probe prefetch.
    </p>
    <p>
      Read from the bottom up. Blue input batches feed build tables on the left;
      amber batches feed probe partitions on the right. Each probe partition has
      its own output arrow, even when it returns no rows. Arrows represent
      streams, not workers. Dashed links above the tables show which index each
      probe uses. Select an output heading to inspect all rows returned by that
      partition, or a moving batch to inspect just that batch.
    </p>
    <p>
      First collect the left rows, then build an index after the end of input.
      The index groups keys by matching row IDs, not physical hash buckets. Read
      each partition from bottom to top: probe row, lookup, output buffer.
      Select a partition to inspect its most recent lookup or switch to Compact
      view to see the same step in the plan diagram’s build/probe layout.
    </p>
    <h3>When do matches leave the join?</h3>
    <p>
      Each output partition has its own buffer, even with a shared build. With a
      target of 4, the first two matches wait inside the join. Two more in the
      same partition can fill the batch. Only rows that leave the buffer count
      as output. Select a probe to compare buffered and returned rows.
    </p>
    <p>
      DataFusion 56 always uses this coalescer. A result larger than half the
      target can pass straight through an empty buffer. Try a target of 2: the
      first two matches leave together without waiting. Each stream flushes any
      remaining rows when it finishes. These small targets make the behavior
      visible; DataFusion’s default batch size is 8,192.
    </p>
    <h3>Partitioned or CollectLeft</h3>
    <p>
      Partitioned uses one table per corresponding input partition. Keys must be
      colocated compatibly on both sides; equal partition counts are
      insufficient. The fixture supplies a declared key assignment. Compatible
      range placement can work too. CollectLeft requires one collected build
      input and shares its table across probe partitions. It does not build one
      copy per stream.
    </p>
    <h3>Rows returned by each join type</h3>
    <p>
      In the default inner join, follow R1: A matches both L1 and L2, so two
      pairs enter P0’s buffer. The three A probes produce six pairs, and B adds
      one. R5 reaches the index but D has no match. The total stays at seven.
      With filtering, D disappears before the lookup.
    </p>
    <p>
      Each input has a nullable text key and an integer value. A pair retains
      both keys and both values. L/R IDs identify rows for inspection only.
    </p>
    <p>
      Inner returns matching pairs. Left/right/full also keep the chosen
      unmatched side with NULL padding. Semi returns each qualifying row once;
      anti returns rows with no match. Build-side remainder rows wait until
      probing finishes. With CollectLeft, they wait for every probe partition
      and are emitted once by the last finisher.
    </p>
    <p>
      NULL keys normally do not match; the explicit null-equality option changes
      that. This is not SQL NOT IN’s null-aware anti-join behavior. Auto is a
      planning choice resolved before execution, not a runnable mode here.
    </p>
    <h3>Dynamic filtering</h3>
    <p>
      Follow the dashed links down from the build indexes. They carry keys, not
      rows. With two partitioned inputs, P0 holds A and C; P1 holds B. Once both
      builds finish, the published set is A, C and B. Each probe input shows the
      keys relevant to its partition. P1 keeps B but drops D before it can reach
      the join. CollectLeft sends the same keys to every probe input.
    </p>
    <p>
      This tab starts with eight probe rows. The blue outline marks the next key
      to check. Crossed-out rows stay at the source: P0 drops E and P1 drops D,
      F and H. Only four rows travel up to the join. Each A still finds two
      matches. Set Dynamic filter to Disabled to see all eight rows reach the
      join and produce the same seven inner-join pairs.
    </p>
    <p>
      This tab models a probe source that accepts a predicate. The placeholder
      starts as TRUE. Without a consumer, a ready partition can probe while
      another builds. With an active filter, all builds report before the
      predicate is published. The source drops impossible matches before they
      enter the join. The SQL runs on the original inputs so the lesson can
      check that pruning leaves the result unchanged.
    </p>
    <p>
      Compare a small IN list with a lookup into the build index (modeled
      threshold zero). This example assumes no hash collisions and no probe
      prefetch. Native hash membership can admit false positives; the join still
      checks equality. No storage pruning or saved I/O is measured.
    </p>
    <p>
      Inner, left, either semi and ordinary left anti can discard unmatched
      probe rows. Right, full and right anti need those rows, so filtering is
      inactive. NULL equality retains probe NULLs if the build has a NULL.
    </p>
    <p>
      Under Partitioned, choose Stations and rides to explore Int32 keys and
      output projection with modeled multi-row batches. DataFusion also supports
      residual join filters, fetch, null-aware anti joins and other join
      algorithms. Those paths, exact hashing, range-bound coordination, native
      memory pressure and runtime optimizations are not simulated in this finite
      ample-memory lesson.
    </p>
  </>
);
