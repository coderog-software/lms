import type { CourseModule } from '@coderog/contracts';

function swap<T>(list: T[], index: number, by: -1 | 1): T[] {
  const [item, other] = [list[index], list[index + by]];
  if (item === undefined || other === undefined) return list;
  return list.with(index, other).with(index + by, item);
}

export const moveModule = (modules: CourseModule[], id: string, by: -1 | 1): CourseModule[] =>
  swap(
    modules,
    modules.findIndex((module) => module.id === id),
    by,
  );

/** Moves a lesson one line. At the edge of its section it goes into the next one. */
export function moveLesson(modules: CourseModule[], id: string, by: -1 | 1): CourseModule[] {
  const from = modules.findIndex(({ lessons }) => lessons.some((lesson) => lesson.id === id));
  const section = modules[from];
  if (!section) return modules;
  const index = section.lessons.findIndex((lesson) => lesson.id === id);
  if (section.lessons[index + by]) {
    return modules.with(from, { ...section, lessons: swap(section.lessons, index, by) });
  }
  const target = modules[from + by];
  if (!target) return modules;
  const lesson = section.lessons[index]!;
  return modules
    .with(from, { ...section, lessons: section.lessons.toSpliced(index, 1) })
    .with(from + by, {
      ...target,
      lessons: by === 1 ? [lesson, ...target.lessons] : [...target.lessons, lesson],
    });
}
