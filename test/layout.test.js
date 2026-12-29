import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchSegments, descendantsOf, familyLayout, familyOf, focusIds, foldedIds, overviewFolds, parentBranches, shownIds, sidewaysSegments, startingFamilies } from '../public/layout.js';

const parentOf = (parent, child, adopted = 0) => ({ type: 'parent', person1_id: parent, person2_id: child, adopted });
const married = (first, second, date = null) => ({ type: 'marriage', person1_id: first, person2_id: second, marriage_date: date });
// 1+2 have children 4 (born second) and 3; 3+5 have an adopted child 6. 7 is the parent of 5.
const household = [
  { id: 1, gender: 'male' }, { id: 2, gender: 'female' }, { id: 3, gender: 'male', birth_order: 1 },
  { id: 4, gender: 'female', birth_order: 2 }, { id: 5, gender: 'female' }, { id: 6 }, { id: 7, gender: 'male' }
];
const householdLinks = [
  married(2, 1, '1970-01-01'), parentOf(2, 4), parentOf(1, 4), parentOf(2, 3), parentOf(1, 3),
  married(3, 5), parentOf(3, 6, 1), parentOf(5, 6, 1), parentOf(7, 5)
];
const ids = people => people.map(person => person.member?.id ?? person.id);

test('gathers one person\'s parents, spouses, siblings, children and family line', () => {
  const family = familyOf(household, householdLinks, 3);
  assert.deepEqual(ids(family.lineage), [1, 3]);
  assert.deepEqual(ids(family.parents), [1, 2]);
  assert.deepEqual(ids(family.spouses), [5]);
  assert.deepEqual(ids(family.siblings), [3, 4]);
  assert.deepEqual(ids(family.children), [6]);
  assert.equal(family.children[0].adopted, true);
  assert.deepEqual(ids(family.children[0].otherParents), [5]);
  assert.equal(familyOf(household, householdLinks, 1).spouses[0].marriageDate, '1970-01-01');
  assert.deepEqual(ids(familyOf(household, householdLinks, 6).lineage), [1, 3, 6]);
});

test('starts from the oldest couples without listing partners who married in', () => {
  const families = startingFamilies(household, householdLinks);
  assert.deepEqual(families.map(({ couple, descendants }) => [ids(couple), descendants]), [[[1, 2], 3], [[7], 2]]);
});

test('places married parents together above their children and grandchildren deterministically', () => {
  const members = Array.from({ length: 7 }, (_, index) => ({ id: index + 1 }));
  const relationships = [
    { type: 'marriage', person1_id: 1, person2_id: 2 },
    { type: 'parent', person1_id: 1, person2_id: 3 },
    { type: 'parent', person1_id: 2, person2_id: 3 },
    { type: 'parent', person1_id: 1, person2_id: 4 },
    { type: 'parent', person1_id: 2, person2_id: 4 },
    { type: 'marriage', person1_id: 3, person2_id: 5 },
    { type: 'parent', person1_id: 3, person2_id: 6 },
    { type: 'parent', person1_id: 5, person2_id: 6 },
    { type: 'parent', person1_id: 4, person2_id: 7 }
  ];
  const { positions, marriageConflict } = familyLayout(members, relationships);
  assert.equal(marriageConflict, false);
  assert.equal(positions.get(1).y, positions.get(2).y);
  assert.equal(Math.abs(positions.get(1).x - positions.get(2).x), 240);
  assert.equal(positions.get(3).y, positions.get(5).y);
  for (const relation of relationships.filter(relation => relation.type === 'parent')) {
    assert.ok(positions.get(relation.person1_id).y < positions.get(relation.person2_id).y);
  }
  assert.deepEqual(familyLayout([...members].reverse(), relationships).positions, positions);
});

test('places in-law parents one generation above their child, on the matching side', () => {
  // 1+2 -> 3+4 -> 8; 5+6 -> 7, who marries 8
  const members = Array.from({ length: 8 }, (_, index) => ({ id: index + 1 }));
  const couple = (a, b) => ({ type: 'marriage', person1_id: a, person2_id: b });
  const childOf = (child, ...parents) => parents.map(id => ({ type: 'parent', person1_id: id, person2_id: child }));
  const relationships = [
    couple(1, 2), couple(3, 4), couple(5, 6), couple(7, 8),
    ...childOf(3, 1, 2), ...childOf(8, 3, 4), ...childOf(7, 5, 6)
  ];
  const { positions } = familyLayout(members, relationships);
  assert.equal(positions.get(5).y, positions.get(3).y);
  assert.equal(positions.get(7).y - positions.get(5).y, 155);
  assert.ok(positions.get(5).x < positions.get(3).x);
});

test('orders siblings by birth order, then date of birth, even when married', () => {
  const members = [
    { id: 1 },
    { id: 2, birth_date: '1990-01-01' },
    { id: 3, birth_order: 1 },
    { id: 4, birth_date: '1985-01-01' },
    { id: 5 }
  ];
  const relationships = [
    ...[2, 3, 4].map(child => ({ type: 'parent', person1_id: 1, person2_id: child })),
    { type: 'marriage', person1_id: 3, person2_id: 5 }
  ];
  const { positions } = familyLayout(members, relationships);
  assert.ok(positions.get(3).x < positions.get(4).x);
  assert.ok(positions.get(4).x < positions.get(2).x);
});

test('places each child under its own parents, not under another family', () => {
  // 1+2 have 3 and 4; 3 marries 5 and has 7; 4 marries 6 and has 8
  const members = Array.from({ length: 8 }, (_, index) => ({ id: index + 1 }));
  const couple = (a, b) => ({ type: 'marriage', person1_id: a, person2_id: b });
  const childOf = (child, ...parents) => parents.map(id => ({ type: 'parent', person1_id: id, person2_id: child }));
  const { positions } = familyLayout(members, [
    couple(1, 2), couple(3, 5), couple(4, 6),
    ...childOf(3, 1, 2), ...childOf(4, 1, 2), ...childOf(7, 3, 5), ...childOf(8, 4, 6)
  ]);
  const x = id => positions.get(id).x;
  assert.equal(x(7), (x(3) + x(5)) / 2);
  assert.equal(x(8), (x(4) + x(6)) / 2);
});

test('focus views show a person\'s descendants with spouses, or only their ancestors', () => {
  const parent = (person1_id, person2_id) => ({ type: 'parent', person1_id, person2_id });
  const marriage = (person1_id, person2_id) => ({ type: 'marriage', person1_id, person2_id });
  // 1+2 -> 3 (marries 4, whose parent is 5) and 8; 3+4 -> 6, who marries 7
  const relationships = [marriage(1, 2), parent(1, 3), parent(2, 3), parent(1, 8), marriage(3, 4), parent(5, 4), parent(3, 6), parent(4, 6), marriage(7, 6)];
  const sorted = (id, mode) => [...focusIds(relationships, id, mode)].sort((a, b) => a - b);
  assert.deepEqual(sorted(3, 'descendants'), [3, 4, 6, 7]);
  assert.deepEqual(sorted(6, 'ancestors'), [1, 2, 3, 4, 5, 6]);
});

test('collapsing folds a couple\'s descendants but keeps spouses who have parents in the tree', () => {
  const parent = (person1_id, person2_id) => ({ type: 'parent', person1_id, person2_id });
  const marriage = (person1_id, person2_id) => ({ type: 'marriage', person1_id, person2_id });
  // 1+2 -> 3 (marries 4, who married in) and 6 (marries 7, whose parent is 8); 3+4 -> 5
  const relationships = [marriage(1, 2), parent(1, 3), parent(1, 6), marriage(3, 4), parent(3, 5), marriage(6, 7), parent(8, 7)];
  const folded = id => [...foldedIds(relationships, id)].sort((a, b) => a - b);
  // Either parent folds the same family, even when children are linked to only one of them.
  assert.deepEqual(folded(1), [3, 4, 5, 6]);
  assert.deepEqual(folded(2), [3, 4, 5, 6]);
  assert.deepEqual(folded(5), []);
});

test('collapsing a second spouse leaves the other marriage\'s children visible', () => {
  const relationships = [
    { type: 'marriage', person1_id: 1, person2_id: 2 },
    { type: 'marriage', person1_id: 1, person2_id: 3 },
    { type: 'parent', person1_id: 1, person2_id: 4 },
    { type: 'parent', person1_id: 2, person2_id: 4 },
    { type: 'parent', person1_id: 1, person2_id: 5 },
    { type: 'parent', person1_id: 3, person2_id: 5 }
  ];
  assert.deepEqual([...foldedIds(relationships, 3)], [5]);
});

test('generations open one at a time, with spouses and in-laws in step', () => {
  const parent = (person1_id, person2_id) => ({ type: 'parent', person1_id, person2_id });
  const marriage = (person1_id, person2_id) => ({ type: 'marriage', person1_id, person2_id });
  // 1+2 -> 3 -> 5 (marries 4, daughter of 8+9) -> 6
  const relationships = [marriage(1, 2), parent(1, 3), parent(3, 5), marriage(5, 4), marriage(8, 9), parent(8, 4), parent(5, 6)];
  const members = [1, 2, 3, 4, 5, 6, 8, 9].map(id => ({ id }));
  const { positions } = familyLayout(members, relationships);
  const folds = overviewFolds(relationships, members.map(member => member.id));
  const shown = target => [...shownIds(relationships, positions, folds, target)].sort((a, b) => a - b);
  const openVisible = () => shown().forEach(id => folds.delete(id));
  assert.deepEqual(shown(), [1, 2]);
  assert.deepEqual(shown(8), [1, 2, 8, 9]);
  openVisible();
  assert.deepEqual(shown(), [1, 2, 3]);
  openVisible();
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 8, 9]);
  openVisible();
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6, 8, 9]);
});

test('a left-to-right tree turns the branch lines on their side', () => {
  const positions = new Map([[1, { x: 0, y: 0 }], [2, { x: 0, y: 280 }]]);
  const boxes = new Map([[1, { left: -40, right: 40, top: -20, bottom: 20 }], [2, { left: 240, right: 320, top: -20, bottom: 20 }]]);
  const branch = { parents: [1], children: [2], laneFraction: 0.5 };
  assert.deepEqual(sidewaysSegments(branch, boxes, positions), [
    { x1: 40, y1: 0, x2: 140, y2: 0 },
    { x1: 140, y1: 0, x2: 140, y2: 0 },
    { x1: 140, y1: 0, x2: 240, y2: 0 }
  ]);
});

test('the overview collapses every family once', () => {
  const parent = (person1_id, person2_id) => ({ type: 'parent', person1_id, person2_id });
  const marriage = (person1_id, person2_id) => ({ type: 'marriage', person1_id, person2_id });
  // 1 -> 2 (marries 3) -> 4 (marries 5) -> 6, and 1 -> 7, who has no children
  const relationships = [parent(1, 2), parent(1, 7), marriage(3, 2), parent(2, 4), marriage(4, 5), parent(4, 6)];
  assert.deepEqual([...overviewFolds(relationships, [1, 2, 3, 4, 5, 6, 7])].sort((a, b) => a - b), [1, 2, 4]);
});

test('draws birth and adoptive parents of a child as separate branches', () => {
  const positions = new Map([[1, { x: 0, y: 0 }], [2, { x: 240, y: 0 }], [3, { x: 0, y: 155 }]]);
  const branches = parentBranches([
    { type: 'parent', person1_id: 1, person2_id: 3 },
    { type: 'parent', person1_id: 2, person2_id: 3, adopted: 1 }
  ], positions);
  assert.deepEqual(branches.map(branch => [branch.parents, Boolean(branch.adopted)]), [[[1], false], [[2], true]]);
});

test('prioritizes parent generations when marriage groups conflict', () => {
  const members = [1, 2, 3].map(id => ({ id }));
  const relationships = [
    { type: 'parent', person1_id: 1, person2_id: 2 },
    { type: 'marriage', person1_id: 1, person2_id: 3 },
    { type: 'marriage', person1_id: 3, person2_id: 2 }
  ];
  const { positions, marriageConflict } = familyLayout(members, relationships);
  assert.equal(marriageConflict, true);
  assert.ok(positions.get(1).y < positions.get(2).y);
});

test('shares a branch only for siblings with the same visible parents', () => {
  const positions = new Map([
    [1, { x: -120, y: 0 }], [2, { x: 120, y: 0 }],
    [3, { x: -240, y: 155 }], [4, { x: 0, y: 155 }], [5, { x: 240, y: 155 }]
  ]);
  const relationships = [
    { type: 'marriage', person1_id: 1, person2_id: 2 },
    ...[3, 4].flatMap(child => [1, 2].map(parent => ({ type: 'parent', person1_id: parent, person2_id: child }))),
    { type: 'parent', person1_id: 1, person2_id: 5 }
  ];
  const branches = parentBranches(relationships, positions);
  const shared = branches.find(branch => branch.parents.length === 2);
  const single = branches.find(branch => branch.parents.length === 1);
  assert.deepEqual(shared.parents, [1, 2]);
  assert.deepEqual(shared.children, [3, 4]);
  assert.equal(shared.marriageJunction, true);
  assert.deepEqual(single.parents, [1]);
  assert.deepEqual(single.children, [5]);
  assert.equal(single.marriageJunction, false);
  assert.notEqual(shared.laneFraction, single.laneFraction);
  const boxes = new Map([...positions].map(([id, pos]) => [id, { top: pos.y - 25, bottom: pos.y + 25 }]));
  const segments = branchSegments({ ...shared, laneFraction: 0.5 }, boxes, positions);
  assert.deepEqual(segments[0], { x1: 0, y1: 0, x2: 0, y2: 77.5 });
  assert.ok(segments.some(segment => segment.x1 === -240 && segment.y2 === 130));
  assert.ok(segments.some(segment => segment.x1 === 0 && segment.y2 === 130));
  assert.ok(segments.every(segment => segment.x1 === segment.x2 || segment.y1 === segment.y2));
});

test('does not imply a marriage when only one parent or an unrelated parent is visible', () => {
  const positions = new Map([[1, { x: 0, y: 0 }], [3, { x: 0, y: 155 }]]);
  const relationships = [
    { type: 'parent', person1_id: 1, person2_id: 3 },
    { type: 'parent', person1_id: 2, person2_id: 3 },
    { type: 'marriage', person1_id: 1, person2_id: 2 }
  ];
  assert.deepEqual(parentBranches(relationships, positions), [{ parents: [1], children: [3], marriageJunction: false, laneFraction: 0.5 }]);
});

test('highlights only visible descendant paths, not spouses or ancestors', () => {
  const positions = new Map(Array.from({ length: 8 }, (_, index) => [index + 1, { x: index * 100, y: Math.floor(index / 2) * 155 }]));
  const relationships = [
    { type: 'parent', person1_id: 1, person2_id: 3 },
    { type: 'parent', person1_id: 2, person2_id: 3 },
    { type: 'parent', person1_id: 1, person2_id: 4 },
    { type: 'marriage', person1_id: 1, person2_id: 2 },
    { type: 'marriage', person1_id: 3, person2_id: 5 },
    { type: 'parent', person1_id: 3, person2_id: 6 },
    { type: 'parent', person1_id: 5, person2_id: 6 },
    { type: 'parent', person1_id: 7, person2_id: 2 },
    { type: 'parent', person1_id: 6, person2_id: 9 }
  ];
  assert.deepEqual([...descendantsOf(1, relationships, positions)].sort((a, b) => a - b), [1, 3, 4, 6]);
  assert.deepEqual([...descendantsOf(3, relationships, positions)].sort((a, b) => a - b), [3, 6]);
  assert.deepEqual([...descendantsOf(null, relationships, positions)], []);
});

test('highlighting a shared non-marriage branch does not highlight the other parent stem', () => {
  const positions = new Map([[1, { x: 0, y: 0 }], [2, { x: 200, y: 0 }], [3, { x: 0, y: 155 }]]);
  const boxes = new Map([...positions].map(([id, pos]) => [id, { top: pos.y - 25, bottom: pos.y + 25 }]));
  const branch = { parents: [1, 2], children: [3], marriageJunction: false, laneFraction: 0.5 };
  const highlighted = branchSegments(branch, boxes, positions, new Set([1, 3]));
  assert.ok(highlighted.some(segment => segment.x1 === 0 && segment.y1 === 25));
  assert.ok(!highlighted.some(segment => segment.x1 === 200 || segment.x2 === 200));
  assert.deepEqual(branchSegments(branch, boxes, positions, new Set([3])), []);
  const married = { ...branch, marriageJunction: true };
  assert.deepEqual(branchSegments(married, boxes, positions, new Set([1]))[0], { x1: 100, y1: 0, x2: 100, y2: 77.5 });
});
