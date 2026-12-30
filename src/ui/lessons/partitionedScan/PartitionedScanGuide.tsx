export const PartitionedScanGuide = () => (
  <>
    <h2>Color tells you where. Shade tells you order.</h2>
    <p>
      Read upward from input files to output batches. Sorted and Unsorted
      describe key order within each partition, not across partitions. Each
      partition has its own color. Within that color, lighter files have smaller
      keys and darker files have larger keys. Output batches keep their
      file&apos;s shade. The animated queues and the bottom strips show file
      read order. Read each strip from left to right; a light underline marks
      files already read. Select a file for its input and output batches. Long
      strips scroll horizontally. Open Inspect data or select a partition for
      both complete read orders.
    </p>
    <p>
      Inside each operator, follow the last consumed read upward to its
      RecordBatch. With filtering enabled, Keep / pack shows kept and removed
      rows plus the retained rows waiting for a batch. This lesson packs within
      a file and flushes its tail when the file ends. The highlights add no
      processing time; native reader packing can differ.
    </p>
    <h3>Partitioning and sorting are separate</h3>
    <p>
      Each key belongs to exactly one partition in both examples. Range uses
      contiguous key intervals. Hash groups by a bucket rule, so different
      partitions can have interleaving numeric ranges while their key sets
      remain disjoint. Our small hash example uses key modulo the partition
      count, not DataFusion&apos;s exact hash algorithm.
    </p>
    <p>
      Choose 1–100 files per partition and 1–8 input batches per file. Valid
      changes reset both scans immediately. Default example restores six files
      and two batches. With one file per partition, both file orders are
      identical. Otherwise, Unsorted reads the same files in a fixed mixed
      order. Sorted reads them from low to high, with rows already sorted inside
      each file and nonoverlapping key ranges between consecutive files. The
      entire partition stream is therefore sorted, across file and batch
      boundaries.
    </p>
    <h3>The scan does not sort</h3>
    <p>
      This view assumes prepared data and file groups whose assignment and order
      are preserved. Declaring output ordering is not a request for
      DataSourceExec to sort its input. Changing target_partitions alone does
      not create hash/range partitioning. Separate streams also do not imply one
      globally merged sorted output.
    </p>
    <h3>Filtering preserves partitioning and order</h3>
    <p>
      Filter while reading applies the same retained subset to both scans. Rows
      kept defaults to 30%. The amber badge shows the applied filter alongside
      the hash/range badge. All files are still read; this example does not
      assume faster I/O from filtering.
    </p>
    <p>
      Each input batch has 50 rows. The default two-batch file has 100 rows:
      keeping 30% gives one 30-row batch; 75% gives a full 50-row batch and a
      25-row tail. Retained row counts round down per file. A one-batch file has
      50 rows, so 1% rounds down to zero; 20% keeps 10 rows. At 0%, no batches
      leave. Survivors keep their original order, partition and file shade.
      Inspect a file to see its input and retained keys. This is a uniform
      teaching filter, not a specific SQL predicate or native packing rule.
    </p>
    <p>
      Both examples read the same amount of data at the same illustrative speed.
      More files or batches increase read work. Each file contains four distinct
      integer keys, repeated as evenly as possible within its rows. Repeated
      keys stay together inside each file. Fixed file groups are part of this
      teaching profile; native work stealing must not break declared
      partitioning or ordering. The current DataFusion range metadata does not
      establish general range repartition execution support.
    </p>
  </>
);
