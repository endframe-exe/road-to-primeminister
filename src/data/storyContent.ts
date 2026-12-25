import rawStoryData from './storyData.json';

export interface StoryOffice {
  id: string;
  title: string;
  party: string;
  symbol: string;
  unlocksAfterLevelId: string | null;
}

export interface StoryDialogueLine {
  speaker: string;
  role: string;
  line: string;
}

export interface StoryChapterBeat {
  triggerLevelId: string;
  chapterNumber: string;
  chapterTitle: string;
  officeId: string;
  villainId: string;
  villainName: string;
  villainTitle: string;
  villainParty: string;
  villainSymbol: string;
  villainColor: string;
  dialogue: StoryDialogueLine[];
}

export interface StoryCatalog {
  satireNotice: string;
  offices: StoryOffice[];
  chapters: StoryChapterBeat[];
}

const CATALOG: StoryCatalog = rawStoryData as StoryCatalog;

export function getStoryCatalog(): StoryCatalog {
  return CATALOG;
}

export function getChapterBeatForLevel(levelId: string | null): StoryChapterBeat | null {
  if (!levelId) return null;
  return CATALOG.chapters.find((c) => c.triggerLevelId === levelId) ?? null;
}

export function getOfficeById(officeId: string): StoryOffice {
  return CATALOG.offices.find((o) => o.id === officeId) ?? CATALOG.offices[0]!;
}

export function getPromotionForCompletedLevel(
  levelId: string | null,
): { fromOffice: StoryOffice; toOffice: StoryOffice } | null {
  if (!levelId) return null;
  const idx = CATALOG.offices.findIndex((o) => o.unlocksAfterLevelId === levelId);
  if (idx <= 0) return null;
  return {
    fromOffice: CATALOG.offices[idx - 1]!,
    toOffice: CATALOG.offices[idx]!,
  };
}

export function getCurrentOfficeForProgress(completedLevelIds: ReadonlySet<string>): StoryOffice {
  let current = CATALOG.offices[0]!;
  for (const office of CATALOG.offices) {
    if (office.unlocksAfterLevelId && completedLevelIds.has(office.unlocksAfterLevelId)) {
      current = office;
    }
  }
  return current;
}
