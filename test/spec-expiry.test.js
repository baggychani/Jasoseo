'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { schedule, reminders } = require('../public/spec-expiry.js');

const entries = (...dates) => dates.map(expires => ({ expires }));

test('보관함은 오늘부터 내년 같은 날까지 만료되는 항목을 날짜순으로 보여 준다', () => {
  const now = new Date(2023, 2, 1, 23, 59);
  const list = [
    ...entries('2024-03-02', '2024-03-01', '2023-02-28', '2023-07-01', '2023-03-01'),
    ...entries('', '2023-04-31', '잘못된 날짜'),
    { expires: '2023-03-02', noExpiry: true },
  ];
  assert.deepEqual(schedule(list, now).map(({ n }) => n), [0, 122, 366]);
  assert.deepEqual(reminders(list, now).map(({ n }) => n), [-1, 0]);
});

test('윤일에 시작한 1년은 다음 해 2월 말에 끝난다', () => {
  const list = entries('2025-02-28', '2025-03-01');
  assert.deepEqual(schedule(list, new Date(2024, 1, 29)), [{ x: list[0], n: 365 }]);
});
