import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphNode } from '../public/graph-node.js';

test('graph cards show gender and preserve their color when selected', () => {
  const member = { id: 1, name: 'Alex', vital_status: 'alive' };
  const male = graphNode({ ...member, gender: 'male' }, {}, null);
  const female = graphNode({ ...member, gender: 'female' }, {}, 1);
  const other = graphNode({ ...member, gender: 'other' }, {}, null);
  const unknown = graphNode({ ...member, gender: '' }, {}, null);
  assert.notEqual(male.color.background, female.color.background);
  assert.notEqual(male.color.background, other.color.background);
  assert.notEqual(female.color.background, other.color.background);
  assert.equal(unknown.color.background, other.color.background);
  assert.equal(male.label, 'Alex');
  assert.equal(female.label, 'Alex');
  assert.equal(female.color.background, graphNode({ ...member, gender: 'female' }, {}, null).color.background);
  assert.notEqual(female.color.border, graphNode({ ...member, gender: 'female' }, {}, null).color.border);
});

test('deceased cards use the same color regardless of gender or selection', () => {
  const member = { id: 1, name: 'Alex', vital_status: 'deceased' };
  const male = graphNode({ ...member, gender: 'male' }, {}, null);
  const female = graphNode({ ...member, gender: 'female' }, {}, 1);
  assert.equal(male.color.background, female.color.background);
  assert.notEqual(male.color.background, graphNode({ ...member, gender: 'male', vital_status: 'alive' }, {}, null).color.background);
  assert.equal(male.label, 'Alex');
  assert.equal(female.label, 'Alex');
  assert.notEqual(male.color.border, female.color.border);
  assert.equal(female.borderWidth, 3.5);
});

test('only cards with photos reserve space for them', () => {
  const member = { id: 1, name: 'Alex' };
  assert.equal(graphNode(member, {}, null).margin, undefined);
  const withPhoto = graphNode({ ...member, has_photo: 1 }, {}, null);
  assert.ok(withPhoto.margin.left > 20);
  assert.equal(withPhoto.widthConstraint.maximum + withPhoto.margin.left + withPhoto.margin.right, 200);
});
