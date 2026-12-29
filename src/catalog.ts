/** Stable local lesson metadata; production navigation belongs to the host. */
export const LESSONS = [
  {
    id: "datasource-exec",
    category: "basic-operators",
    label: "Scan (DataSourceExec)",
  },
  {
    id: "filter-exec",
    category: "basic-operators",
    label: "Filter (FilterExec)",
  },
  {
    id: "repartition-exec",
    category: "basic-operators",
    label: "Repartition (RepartitionExec)",
  },
  {
    id: "aggregate-exec",
    category: "basic-operators",
    label: "Aggregate (AggregateExec)",
  },
  {
    id: "projection-exec",
    category: "basic-operators",
    label: "Projection (ProjectionExec)",
  },
  {
    id: "buffer-exec",
    category: "basic-operators",
    label: "Buffer (BufferExec)",
  },
  {
    id: "hash-join-exec",
    category: "basic-operators",
    label: "Hash join (HashJoinExec)",
  },
  {
    id: "sort-merge-join-exec",
    category: "basic-operators",
    label: "Sort merge join (SortMergeJoinExec)",
  },
  {
    id: "sort-exec",
    category: "basic-operators",
    label: "Sort (SortExec)",
  },
  {
    id: "sort-preserving-merge-exec",
    category: "basic-operators",
    label: "SortPreservingMergeExec",
  },
  {
    id: "coalesce-partitions-exec",
    category: "basic-operators",
    label: "CoalescePartitionsExec",
  },
  {
    id: "local-limit-exec",
    category: "basic-operators",
    label: "LocalLimitExec",
  },
  {
    id: "global-limit-exec",
    category: "basic-operators",
    label: "GlobalLimitExec",
  },
] as const;
export type LessonId = (typeof LESSONS)[number]["id"];
