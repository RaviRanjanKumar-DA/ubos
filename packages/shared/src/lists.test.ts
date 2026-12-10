import { describe, expect, it } from 'vitest';
import { cleanSegmentQuery, segmentHasFilters } from './lists';

describe('segment filters', () => {
  it('keeps known filters and custom fields, joins arrays, drops blanks', () => {
    expect(cleanSegmentQuery({ stageIds: ['a', ' b ', ''], source: '', followUp: 'overdue', cf_city_zone: 'North', scoreMin: 10 }))
      .toEqual({ stageIds: 'a,b', followUp: 'overdue', cf_city_zone: 'North', scoreMin: '10' });
  });
  it('never keeps sorting, a nested list or unknown keys', () => {
    expect(cleanSegmentQuery({ sort: 'score_desc', listId: 'x', evil: '1', cf_Bad: 'x', 'cf_ok-no': 'y', q: ' ravi ' })).toEqual({ q: 'ravi' });
  });
  it('an empty segment has no filters', () => {
    expect(segmentHasFilters({})).toBe(false);
    expect(segmentHasFilters({ sort: 'created_desc' })).toBe(false);
    expect(segmentHasFilters({ contacted: 'no' })).toBe(true);
  });
});
