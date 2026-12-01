import assert from 'node:assert/strict';
import NameEngine from '../name-engine.js';

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
}

test('extracts nested name objects from partial streamed JSON', () => {
  const chunk = '{"names":[{"name":"清越","pinyin":"qīng yuè","score":94,"meaning":"清朗高远"},';
  const names = NameEngine.extractCompleteNameObjects(chunk);

  assert.equal(names.length, 1);
  assert.equal(names[0].name, '清越');
  assert.equal(names[0].pinyin, 'qīng yuè');
  assert.equal(names[0].score, 94);
});

test('keeps already emitted names out of progress batches', () => {
  const seen = new Set(['清越']);
  const names = [
    { name: '清越', score: 94 },
    { name: '知微', score: 91 },
  ];

  const fresh = NameEngine.takeFreshNames(names, seen);

  assert.deepEqual(fresh.map((item) => item.name), ['知微']);
  assert.equal(seen.has('知微'), true);
});

test('filters surname characters, discarded names/styles, history, and duplicates', () => {
  const storage = {
    isDiscarded: (fullName) => fullName === '林知微',
    isStyleDiscarded: (style) => style === '豪迈',
    isInHistory: (fullName) => fullName === '林景和',
    isStrongSurname: (char) => char === '张',
    isInGivenNameHistory: (givenName) => givenName === '安澜',
  };
  const names = [
    { name: '知微', style: '文雅', score: 91 },
    { name: '景和', style: '大气', score: 90 },
    { name: '林越', style: '清新', score: 93 },
    { name: '张远', style: '大气', score: 92 },
    { name: '安澜', style: '文雅', score: 89 },
    { name: '沧溟', style: '豪迈', score: 95 },
    { name: '清越', style: '清新', score: 94 },
    { name: '清越', style: '清新', score: 88 },
  ];

  const filtered = NameEngine.filterUniqueNames(names, {
    surname: '林',
    storage,
    limit: 12,
  });

  assert.deepEqual(filtered.map((item) => item.name), ['清越']);
});

test('enforces avoidChars, nameLength, and fixedChar position rules', () => {
  const names = [
    { name: '明轩', score: 92 },
    { name: '子澄', score: 94 },
    { name: '子华', score: 90 },
    { name: '澄', score: 91 },
    { name: '景子', score: 89 },
  ];

  const filteredStart = NameEngine.filterUniqueNames(names, {
    avoidChars: '华明',
    nameLength: 2,
    fixedChar: '子',
    fixedPosition: 'start',
    limit: 12,
  });
  assert.deepEqual(filteredStart.map((item) => item.name), ['子澄']);

  const filteredEnd = NameEngine.filterUniqueNames(names, {
    nameLength: 2,
    fixedChar: '子',
    fixedPosition: 'end',
    limit: 12,
  });
  assert.deepEqual(filteredEnd.map((item) => item.name), ['景子']);

  const filteredSingle = NameEngine.filterUniqueNames(names, {
    nameLength: 1,
    limit: 12,
  });
  assert.deepEqual(filteredSingle.map((item) => item.name), ['澄']);
});

test('aligns pinyin syllables to given-name characters while leaving surname empty', () => {
  assert.deepEqual(NameEngine.alignPinyinToChars('张南乔', 'nán qiáo'), [
    { ch: '张', py: '' },
    { ch: '南', py: 'nán' },
    { ch: '乔', py: 'qiáo' },
  ]);

  assert.deepEqual(NameEngine.alignPinyinToChars('欧阳禾秋', 'hé qiū'), [
    { ch: '欧', py: '' },
    { ch: '阳', py: '' },
    { ch: '禾', py: 'hé' },
    { ch: '秋', py: 'qiū' },
  ]);

  assert.deepEqual(NameEngine.alignPinyinToChars('南乔', 'nán qiáo'), [
    { ch: '南', py: 'nán' },
    { ch: '乔', py: 'qiáo' },
  ]);

  assert.deepEqual(NameEngine.alignPinyinToChars('张澄', 'chéng'), [
    { ch: '张', py: '' },
    { ch: '澄', py: 'chéng' },
  ]);
});
