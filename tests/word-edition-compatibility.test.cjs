const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');
const {matchesWordEdition} = createSourceLoader({root: path.resolve(__dirname, '..')}).load('lib/word-edition-compatibility.ts');
const source = require('../content/vocabulary.json').find(word => word.id === 'v-document');
const old = {...source, translation: '请留存一份这份文件的副本，以备查阅。'};

test('the exact former translation retains the same word/audio identity without rewriting its snapshot', () => {
  const before = JSON.stringify(old);
  assert.equal(matchesWordEdition(source, source), true);
  assert.equal(matchesWordEdition(source, old), true);
  assert.equal(JSON.stringify(old), before);
  assert.equal(matchesWordEdition(old, source), false);
});

test('changed English context, sense, ID and any other translation are still rejected', () => {
  for (const field of ['id', 'word', 'pos', 'meaning', 'example', 'translation']) {
    assert.equal(matchesWordEdition(source, {...old, [field]: old[field] + 'changed'}), false, field);
  }
  assert.equal(matchesWordEdition({...source, id: 'v-file'}, {...old, id: 'v-file'}), false);
});
