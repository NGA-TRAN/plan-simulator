import { LESSONS } from "../catalog.ts";
import { lessonViews } from "../ui/lessons/views.ts";
import { LessonHost } from "../ui/common/lessonHost.ts";
import { ShadowSurface } from "./ShadowSurface.tsx";
import styles from "./localLessons.css?inline";

export { LESSONS };

export const OperatorLesson = ({
  id,
  active,
  theme,
  showEventNavigation = true,
}: {
  id: string;
  active: boolean;
  theme: "light" | "dark";
  /** Hide event stepping and milestone jumps without changing playback. */
  showEventNavigation?: boolean;
}) => {
  const entry = LESSONS.find((lesson) => lesson.id === id);
  if (!entry) return <p role="status">This lesson is not available.</p>;
  const Lesson = lessonViews[entry.id];
  return (
    <ShadowSurface theme={theme} extraStyles={styles}>
      {(root) => (
        <LessonHost.Provider value={{ active, root, showEventNavigation }}>
          <Lesson picker={null} />
        </LessonHost.Provider>
      )}
    </ShadowSurface>
  );
};
