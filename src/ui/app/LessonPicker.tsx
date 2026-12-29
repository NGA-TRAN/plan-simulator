import { LESSONS } from "../../catalog.ts";
import type { LessonId } from "../../catalog.ts";

export const LessonPicker = ({
  value,
  onChange,
}: {
  value: LessonId;
  onChange: (id: LessonId) => void;
}) => {
  return (
    <label className="lesson-picker">
      Basic operators
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as LessonId)}
      >
        {LESSONS.map((lesson) => (
          <option key={lesson.id} value={lesson.id}>
            {lesson.label}
          </option>
        ))}
      </select>
    </label>
  );
};
