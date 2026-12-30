export interface LessonData { id: string; title: string; kind: 'video' | 'text' | 'file'; body: string; openDay: number | null; gap: 'text' | 'file' | 'video' | 'upload' | null; fileName: string | null; fileBytes: number | null; video: { id: string; source: string; durationSec: number | null } | null }
export interface ChapterData { id: string; title: string; lessons: LessonData[] }
export interface CourseData { id: string; packageId: string; name: string; about: string; pace: string; paceCount: number; paceEvery: number; inOrder: boolean; emailNew: boolean; isPublished: boolean; forStaff: boolean; days: number; spareVideos: { id: string; title: string }[]; chapters: ChapterData[] }
export type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
