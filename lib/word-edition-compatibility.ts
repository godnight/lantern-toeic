import type {Word} from './vocabulary-model';

// A reviewed translation correction must not invalidate an otherwise exact
// saved word or change its English audio context. It does not rewrite records.
export function matchesWordEdition(source: Word, snapshot: Word): boolean {
  if (source.id !== snapshot.id ||
      !(['word', 'pos', 'meaning', 'example'] as const).every(key => source[key] === snapshot[key])) return false;
  if (source.translation === snapshot.translation) return true;
  return source.id === 'v-document' &&
    source.translation === '请保留这份文件的一份副本，以备查阅。' &&
    snapshot.translation === '请留存一份这份文件的副本，以备查阅。';
}
