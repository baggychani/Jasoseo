'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('자격·스펙 분류 아이콘은 모든 크기와 화면 배율에 맞는 그림을 제공한다', () => {
  const src = fs.readFileSync(require.resolve('../public/specs.js'), 'utf8');
  const { kindIcon, SPEC_KINDS, KIND_PX } = vm.runInNewContext(src + '\n({ kindIcon, SPEC_KINDS, KIND_PX })', {
    S: {}, ACTIONS: {}, document: { addEventListener() {} },
  });
  for (const kind of Object.keys(SPEC_KINDS)) {
    for (const [size, px] of Object.entries(KIND_PX)) {
      const html = kindIcon(kind, size);
      const urls = [...html.matchAll(/\/([^"\s,]+\.png)(?: ([\d.]+)x)?/g)];
      assert.deepEqual(urls.map(m => Number(m[2] || 1)), [1, 1.5, 2, 3]);
      for (const [, file, scale = '1'] of urls) {
        const png = fs.readFileSync(path.join(__dirname, '../public', file));
        assert.equal(png.readUInt32BE(16), px * Number(scale), file);
        assert.equal(png.readUInt32BE(20), px * Number(scale), file);
      }
    }
  }
});
