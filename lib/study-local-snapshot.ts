import {migrateStudyData, uniqueById, type StudyData} from './study-model';
import {readStableStudyJournal, readStudyCheckpoints, replayStudyOperations, type StudyOperation} from './study-journal';

export type StudyStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export function readLocalStudyOperations(storage: StudyStorage, key: string): StudyOperation[] {
  const operations: StudyOperation[] = [];
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (!name?.startsWith(key + ':op:')) continue;
    try { operations.push(JSON.parse(storage.getItem(name) || '')); } catch { /* Keep unreadable bytes for recovery. */ }
  }
  return operations;
}

function readPrimarySnapshot(storage: StudyStorage, key: string, primaryBytes?: string | null): StudyData {
  const required = storage.getItem(key + ':required-schema');
  if (required !== null) migrateStudyData(JSON.parse(required));
  const bytes = primaryBytes === undefined ? storage.getItem(key) : primaryBytes;
  if (bytes === null) return migrateStudyData(undefined);
  const snapshot = JSON.parse(bytes);
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
      !snapshot.data || typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)) {
    throw Error('学习记录快照损坏，原始记录已保留');
  }
  return migrateStudyData(snapshot.data);
}

export function readBaseStudySnapshot(storage: StudyStorage, key: string, owner: string | null, primaryBytes?: string | null): StudyData {
  return readStableStudyJournal(storage, key, () => {
    const primary = readPrimarySnapshot(storage, key, primaryBytes);
    const checkpoint = readStudyCheckpoints(storage, key, owner, primary);
    const data = replayStudyOperations(checkpoint, readLocalStudyOperations(storage, key), owner);
    function parse(name: string) {
      try { return JSON.parse(storage.getItem(name) || 'null'); } catch { return null; }
    }
    const profile = parse(key + ':profile');
    if (profile && typeof profile.name === 'string') data.profile = {...data.profile, ...profile};
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (!name?.startsWith(key + ':recording:')) continue;
      const recording = parse(name);
      if (recording && typeof recording.id === 'string') data.recordings = uniqueById([...data.recordings, recording]);
    }
    return data;
  });
}
