/** A named stop on the supplied event clock, not an extra execution event.
 * Distinct milestones can share a timestamp across partitions or stages. */
export type OperatorMilestone = {
  id: string;
  label: string;
  at: number;
};
