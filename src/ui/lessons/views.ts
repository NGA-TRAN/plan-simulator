import type { LessonId } from "../../catalog.ts";
import { SourceLesson } from "./source/SourceLesson.tsx";
import { FilterLesson } from "./filter/FilterLesson.tsx";
import { RepartitionLesson } from "./repartition/RepartitionLesson.tsx";
import { AggregateLesson } from "./aggregate/AggregateLesson.tsx";
import { ProjectionLesson } from "./projection/ProjectionLesson.tsx";
import { BufferLesson } from "./buffer/BufferLesson.tsx";
import { HashJoinLesson } from "./hashJoin/HashJoinLesson.tsx";
import { SortLesson } from "./sort/SortLesson.tsx";
import { MergeLesson } from "./merge/MergeLesson.tsx";
import { CoalesceLesson } from "./coalescePartitions/CoalesceLesson.tsx";
import { GlobalLimitLesson, LocalLimitLesson } from "./limit/LimitLesson.tsx";
import { BoundedWindowLesson } from "./boundedWindowAgg/BoundedWindowLesson.tsx";

export const lessonViews = {
  "datasource-exec": SourceLesson,
  "filter-exec": FilterLesson,
  "repartition-exec": RepartitionLesson,
  "aggregate-exec": AggregateLesson,
  "projection-exec": ProjectionLesson,
  "buffer-exec": BufferLesson,
  "hash-join-exec": HashJoinLesson,
  "sort-exec": SortLesson,
  "sort-preserving-merge-exec": MergeLesson,
  "coalesce-partitions-exec": CoalesceLesson,
  "local-limit-exec": LocalLimitLesson,
  "global-limit-exec": GlobalLimitLesson,
  "bounded-window-agg-exec": BoundedWindowLesson,
} satisfies Record<LessonId, unknown>;
