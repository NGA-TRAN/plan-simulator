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
}: {
  id: string;
  active: boolean;
  theme: "light" | "dark";
}) => {
  const entry = LESSONS.find((lesson) => lesson.id === id);
  if (!entry) return <p role="status">This lesson is not available.</p>;
  const Lesson = lessonViews[entry.id];
  return (
    <ShadowSurface theme={theme} extraStyles={styles}>
      {(root) => (
        <LessonHost.Provider value={{ active, root }}>
          <Lesson picker={null} />
        </LessonHost.Provider>
      )}
    </ShadowSurface>
  );
};
