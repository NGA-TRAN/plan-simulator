# Comparing plans with different batch sizes

In **Compare plans by layout**, choose **Input rows read** to pause both plans at
25%, 50%, 75% or 100% of each scan’s rows. [Input progress](../src/core/fullPlans/inputProgress.ts)
sums actual scan returns, including short batches. It seeks the first playback
step at or above the target, keeping all partitions that return together.
Each plan can then advance independently.

In the [local Peak hour lesson](FULL_PLANS.md#compare-plans-by-layout), both layouts
reach 75% at exactly 61,440 of 81,920 rides. In the older alpha.3 example
the mixed scan reached 12,288 rides while the sorted scan passed the target
at 12,324. Never display the target as if it were the actual count.
At 100% the last scan batch has returned, but downstream work can remain.
Use **Jump to milestone → All results** to finish both pipelines.
Neither jump compares elapsed time.

## Recommendation for future workload-aware playback

Keep the current pace by default. Offer a versioned, opt-in teaching profile
that maps committed event intervals to display units. Separate per-batch
overhead from row work: four 256-row batches and one 1,024-row batch carry
the same rows but have different batch counts. Charge a short tail only for
its actual rows. Use operator-specific work where known (e.g. aggregate
input rows or states merged), never a global multiplier based on batch size.

Apply one monotone time mapping per plan, preserving ties, overlap, transfer
boundaries and final drain. Keep event identities and jump targets independent
of speed. Test identical snapshots and results under both profiles, including
uneven tails, pressure, rewind and reduced motion. Label weights as illustrative;
native cost or speed comparisons would require separate matched measurements.
