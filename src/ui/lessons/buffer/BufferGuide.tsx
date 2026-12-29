export const BufferGuide = () => (
  <>
    <h2>Work can start before downstream polls</h2>
    <p>
      BufferExec eagerly consumes upstream when its stream is created. Each
      partition has its own queue. It returns the original batches in order,
      releasing queue permits as downstream takes them.
    </p>
    <h3>Capacity is bytes per partition</h3>
    <p>
      Native accounting uses Arrow array memory size. Our declared
      64/128/256-byte batches are estimates for teaching. A producer can hold
      one fetched batch while waiting for room, so queue capacity is not a
      total-memory bound.
    </p>
    <h3>Oversized and zero-capacity cases</h3>
    <p>
      A batch larger than capacity acquires all the queue permits and can pass
      alone. At capacity 0, each batch takes zero permits: the native buffer has
      no queue throttling, subject to its memory pool. This differs from an
      optimizer configuration of 0 that prevents buffer insertion.
    </p>
    <h3>Read the loop inside the box</h3>
    <p>
      Follow the producer upward through permit acquisition into the FIFO queue.
      Its front is at the top. Taking that batch releases its permits; the green
      return path shows how a held batch can then enter. The queue can
      immediately use those permits again. Upstream ended means fetching is
      finished; the consumer must still drain the queue.
    </p>
    <p>
      The batch IDs and counters are the actual teaching trace state. Moving
      dots and brief Queued/returned labels explain events that already
      happened; they add no processing time or extra batches. Bytes here are
      declared queue plus held bytes, excluding downstream ownership, upstream
      allocations and overhead. Batch widths do not measure bytes. Click or
      press Enter on a batch to inspect it.
    </p>
    <p>
      DataFusion can insert Buffer on the probe side of a hash join so reading
      overlaps build work. The lesson uses independent producer/consumer
      readiness, preserves batches and drains before EOF. Global memory-pool
      failure, panic and cancellation are separate from ordinary queue
      backpressure; spilling is not modeled.
    </p>
  </>
);
