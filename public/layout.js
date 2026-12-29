// Eldest first: an explicit birth order wins, then date of birth.
export function compareSiblings(first, second) {
  return ((first.birth_order || 99) - (second.birth_order || 99))
    || (first.birth_date || '9999').localeCompare(second.birth_date || '9999');
}

// slot separates neighbours within a generation; rowGap separates generations.
export function familyLayout(members, relationships, slot = 240, rowGap = 155) {
  const ids = members.map(member => member.id).sort((a, b) => a - b);
  const byId = new Map(members.map(member => [member.id, member]));
  const present = new Set(ids);
  const parentOf = new Map(ids.map(id => [id, id]));
  function root(id) {
    let current = id;
    while (parentOf.get(current) !== current) current = parentOf.get(current);
    while (parentOf.get(id) !== id) {
      const next = parentOf.get(id);
      parentOf.set(id, current);
      id = next;
    }
    return current;
  }
  for (const relation of relationships) {
    if (relation.type !== 'marriage' || !present.has(relation.person1_id) || !present.has(relation.person2_id)) continue;
    const first = root(relation.person1_id);
    const second = root(relation.person2_id);
    if (first !== second) parentOf.set(Math.max(first, second), Math.min(first, second));
  }

  function ranks(groupMarriages) {
    const group = id => groupMarriages ? root(id) : id;
    const keys = [...new Set(ids.map(group))].sort((a, b) => a - b);
    const children = new Map(keys.map(id => [id, new Set()]));
    const indegree = new Map(keys.map(id => [id, 0]));
    const levels = new Map(keys.map(id => [id, 0]));
    for (const relation of relationships) {
      if (relation.type !== 'parent' || !present.has(relation.person1_id) || !present.has(relation.person2_id)) continue;
      const first = group(relation.person1_id);
      const second = group(relation.person2_id);
      if (first === second) return null;
      if (!children.get(first).has(second)) {
        children.get(first).add(second);
        indegree.set(second, indegree.get(second) + 1);
      }
    }
    const queue = keys.filter(id => indegree.get(id) === 0);
    let visited = 0;
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      visited++;
      for (const child of children.get(id)) {
        levels.set(child, Math.max(levels.get(child), levels.get(id) + 1));
        indegree.set(child, indegree.get(child) - 1);
        if (indegree.get(child) === 0) queue.push(child);
      }
    }
    if (visited !== keys.length) return null;
    // Pull ancestors down to sit directly above their children, so lines don't cross a generation.
    for (const id of queue.reverse()) {
      if (children.get(id).size) levels.set(id, Math.min(...[...children.get(id)].map(child => levels.get(child))) - 1);
    }
    return { group, levels };
  }

  const groupedRanks = ranks(true);
  const result = groupedRanks || ranks(false);
  if (!result) throw new Error('Cannot lay out cyclic parent relationships.');
  const groups = new Map();
  for (const id of ids) {
    const group = result.group(id);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(id);
  }
  const rows = new Map();
  for (const [group, people] of groups) {
    const level = result.levels.get(group);
    if (!rows.has(level)) rows.set(level, []);
    rows.get(level).push({ group, people });
  }
  const positions = new Map();
  const parents = new Map(ids.map(id => [id, []]));
  const childrenOf = new Map(ids.map(id => [id, []]));
  for (const relation of relationships) {
    if (relation.type === 'parent' && present.has(relation.person1_id) && present.has(relation.person2_id)) {
      parents.get(relation.person2_id).push(relation.person1_id);
      childrenOf.get(relation.person1_id).push(relation.person2_id);
    }
  }
  // Reorders a row so siblings read eldest to youngest, leaving those without age details in place.
  function bySiblingAge(row) {
    const siblings = new Map();
    for (const entry of row) {
      for (const id of entry.people) {
        const member = byId.get(id);
        if (!parents.get(id).length || !(member.birth_order || member.birth_date)) continue;
        const key = [...parents.get(id)].sort((a, b) => a - b).join(',');
        if (!siblings.has(key)) siblings.set(key, []);
        siblings.get(key).push({ entry, member });
      }
    }
    const elders = new Map(row.map(entry => [entry, new Set()]));
    for (const group of siblings.values()) {
      group.sort((a, b) => compareSiblings(a.member, b.member));
      for (let i = 1; i < group.length; i++) {
        if (group[i - 1].entry !== group[i].entry) elders.get(group[i].entry).add(group[i - 1].entry);
      }
    }
    const pending = new Set(row);
    const ordered = [];
    while (pending.size) {
      const waiting = [...pending];
      const next = waiting.find(entry => [...elders.get(entry)].every(elder => !pending.has(elder))) || waiting[0];
      pending.delete(next);
      ordered.push(next);
    }
    return ordered;
  }
  // Places a couple without recorded parents beside their child's in-laws, on their child's side.
  function besideInLaws(row) {
    const ordered = row.filter(entry => entry.parentCenter !== Infinity);
    for (const entry of row.filter(entry => entry.parentCenter === Infinity)) {
      let index = ordered.length;
      search: for (const child of entry.people.flatMap(id => childrenOf.get(id))) {
        const couple = groups.get(result.group(child));
        for (const partner of couple) {
          const anchor = ordered.findIndex(other => other.people.some(id => parents.get(partner).includes(id)));
          if (partner === child || anchor < 0) continue;
          index = couple.indexOf(child) < couple.indexOf(partner) ? anchor : anchor + 1;
          break search;
        }
      }
      ordered.splice(index, 0, entry);
    }
    return ordered;
  }
  const orderedRows = [];
  for (const level of [...rows.keys()].sort((a, b) => a - b)) {
    const row = rows.get(level);
    for (const entry of row) {
      let sum = 0;
      let count = 0;
      for (const id of entry.people) {
        for (const parent of parents.get(id)) {
          if (positions.has(parent)) { sum += positions.get(parent).x; count++; }
        }
      }
      entry.parentCenter = count ? sum / count : Infinity;
    }
    row.sort((a, b) => a.parentCenter - b.parentCenter || a.group - b.group);
    const total = row.reduce((sum, entry) => sum + entry.people.length, 0);
    let index = 0;
    const ordered = besideInLaws(bySiblingAge(row));
    orderedRows.push(ordered);
    for (const entry of ordered) {
      for (const id of entry.people) {
        positions.set(id, { x: (index++ - (total - 1) / 2) * slot, y: level * rowGap });
      }
    }
  }

  const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const x = id => positions.get(id).x;
  const families = new Map();
  for (const id of ids) {
    if (!parents.get(id).length) continue;
    const key = [...parents.get(id)].sort((a, b) => a - b).join(',');
    if (!families.has(key)) families.set(key, { parents: parents.get(id), children: [] });
    families.get(key).children.push(id);
  }
  const towardsParents = entry => entry.people.filter(id => parents.get(id).length)
    .map(id => average(parents.get(id).map(x)) - x(id));
  const towardsChildren = entry => [...families.values()]
    .filter(family => family.parents.some(id => entry.people.includes(id)))
    .map(family => {
      const childXs = family.children.map(x);
      return (Math.min(...childXs) + Math.max(...childXs)) / 2 - average(family.parents.map(x));
    });
  // Moves each couple as close as possible to its relatives without reordering or overlapping the row.
  function slide(row, preferred, fallback) {
    const blocks = [];
    let offset = 0;
    for (const entry of row) {
      let shifts = preferred(entry);
      if (!shifts.length) shifts = fallback(entry);
      const weight = shifts.length || 0.01;
      const target = x(entry.people[0]) + (shifts.length ? average(shifts) : 0) - offset;
      let block = { sum: target * weight, weight, entries: [{ entry, offset }] };
      while (blocks.length && blocks.at(-1).sum / blocks.at(-1).weight >= block.sum / block.weight) {
        const previous = blocks.pop();
        block = { sum: previous.sum + block.sum, weight: previous.weight + block.weight, entries: [...previous.entries, ...block.entries] };
      }
      blocks.push(block);
      offset += entry.people.length * slot;
    }
    for (const block of blocks) {
      for (const { entry, offset } of block.entries) {
        entry.people.forEach((id, i) => { positions.get(id).x = block.sum / block.weight + offset + i * slot; });
      }
    }
  }
  for (let pass = 0; pass < 10; pass++) {
    for (const row of [...orderedRows].reverse()) slide(row, towardsChildren, towardsParents);
    for (const row of orderedRows) slide(row, towardsParents, towardsChildren);
  }
  for (const position of positions.values()) position.x = Math.round(position.x);
  return { positions, marriageConflict: !groupedRanks };
}

export function parentBranches(relationships, positions) {
  const parentsByChild = new Map();
  const marriages = new Set();
  for (const relation of relationships) {
    if (relation.type === 'marriage' && positions.has(relation.person1_id) && positions.has(relation.person2_id)) {
      marriages.add([relation.person1_id, relation.person2_id].sort((a, b) => a - b).join(','));
    }
    if (relation.type !== 'parent' || !positions.has(relation.person1_id) || !positions.has(relation.person2_id)) continue;
    // Birth and adoptive parents of one child are drawn as separate branches.
    const childKey = `${relation.person2_id}:${relation.adopted ? 1 : 0}`;
    if (!parentsByChild.has(childKey)) parentsByChild.set(childKey, { child: relation.person2_id, adopted: Boolean(relation.adopted), parents: new Set() });
    parentsByChild.get(childKey).parents.add(relation.person1_id);
  }
  const branches = new Map();
  for (const { child, adopted, parents } of parentsByChild.values()) {
    const parentIds = [...parents].sort((a, b) => a - b);
    const key = `${parentIds.join(',')}:${positions.get(child).y}:${adopted}`;
    if (!branches.has(key)) branches.set(key, { parents: parentIds, children: [], ...(adopted && { adopted }) });
    branches.get(key).children.push(child);
  }
  const rows = new Map();
  for (const [id, position] of positions) {
    if (!rows.has(position.y)) rows.set(position.y, []);
    rows.get(position.y).push({ id, x: position.x });
  }
  const adjacent = new Set();
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length; i++) {
      adjacent.add([row[i - 1].id, row[i].id].sort((a, b) => a - b).join(','));
    }
  }
  for (const branch of branches.values()) {
    const key = branch.parents.join(',');
    branch.marriageJunction = branch.parents.length === 2 && marriages.has(key) && adjacent.has(key);
  }
  const branchRows = new Map();
  for (const branch of branches.values()) {
    const childY = positions.get(branch.children[0]).y;
    const parentY = Math.max(...branch.parents.map(id => positions.get(id).y));
    const key = `${parentY}:${childY}`;
    if (!branchRows.has(key)) branchRows.set(key, []);
    const parentXs = branch.parents.map(id => positions.get(id).x);
    const origins = branch.marriageJunction ? [(parentXs[0] + parentXs[1]) / 2] : parentXs;
    const xs = [...origins, ...branch.children.map(id => positions.get(id).x)];
    branchRows.get(key).push({ branch, left: Math.min(...xs), right: Math.max(...xs) });
  }
  for (const row of branchRows.values()) {
    row.sort((a, b) => a.left - b.left || a.right - b.right);
    const laneEnds = [];
    for (const entry of row) {
      let lane = laneEnds.findIndex(end => end < entry.left);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = entry.right;
      entry.lane = lane;
    }
    for (const entry of row) entry.branch.laneFraction = (entry.lane + 1) / (laneEnds.length + 1);
  }
  return [...branches.values()];
}

// A descendants view includes spouses, but not the spouses' own parents or other families.
export function focusIds(relationships, personId, mode) {
  const downward = mode === 'descendants';
  const ids = new Set([personId]);
  for (const id of ids) {
    for (const relation of relationships) {
      if (relation.type !== 'parent') continue;
      if (downward && relation.person1_id === id) ids.add(relation.person2_id);
      if (!downward && relation.person2_id === id) ids.add(relation.person1_id);
    }
  }
  if (downward) {
    const family = new Set(ids);
    for (const relation of relationships) {
      if (relation.type !== 'marriage') continue;
      if (family.has(relation.person1_id)) ids.add(relation.person2_id);
      if (family.has(relation.person2_id)) ids.add(relation.person1_id);
    }
  }
  return ids;
}

function relatives(relationships) {
  const parentLinks = relationships.filter(relation => relation.type === 'parent');
  return {
    spousesOf: id => relationships
      .filter(relation => relation.type === 'marriage' && (relation.person1_id === id || relation.person2_id === id))
      .map(relation => relation.person1_id === id ? relation.person2_id : relation.person1_id),
    parentsOf: id => parentLinks.filter(relation => relation.person2_id === id).map(relation => relation.person1_id),
    childrenOf: id => parentLinks.filter(relation => relation.person1_id === id).map(relation => relation.person2_id)
  };
}

// The children who belong to this person's card, including those linked only to their spouse.
function familyChildren(relationships, personId) {
  const { spousesOf, parentsOf, childrenOf } = relatives(relationships);
  const children = new Set(childrenOf(personId));
  for (const partner of spousesOf(personId)) {
    const others = spousesOf(partner).filter(id => id !== personId);
    // Children from the partner's other marriage belong to that family.
    for (const child of childrenOf(partner)) {
      if (!parentsOf(child).some(id => others.includes(id))) children.add(child);
    }
  }
  return children;
}

// One person's immediate family, plus the line of ancestors leading down to them.
export function familyOf(members, relationships, personId) {
  const { spousesOf, parentsOf, childrenOf } = relatives(relationships);
  const byId = new Map(members.map(member => [member.id, member]));
  const people = ids => [...new Set(ids)].map(id => byId.get(id)).filter(Boolean);
  const adopted = (parents, child) => relationships.some(relation => relation.type === 'parent'
    && relation.adopted && parents.includes(relation.person1_id) && relation.person2_id === child);
  const spouseIds = spousesOf(personId);
  const depths = new Map();
  function depth(id) {
    if (!depths.has(id)) depths.set(id, Math.max(0, ...parentsOf(id).map(parent => depth(parent) + 1)));
    return depths.get(id);
  }
  // Follows the longest recorded line upwards, preferring the father when both reach equally far.
  const elder = id => people(parentsOf(id))
    .sort((a, b) => depth(b.id) - depth(a.id) || (b.gender === 'male') - (a.gender === 'male'))[0];
  const lineage = [];
  for (let member = byId.get(personId); member; member = elder(member.id)) lineage.unshift(member);
  return {
    lineage,
    parents: people(parentsOf(personId))
      .sort((a, b) => (b.gender === 'male') - (a.gender === 'male'))
      .map(member => ({ member, adopted: adopted([member.id], personId) })),
    spouses: people(spouseIds).map(member => ({
      member,
      marriageDate: relationships.find(relation => relation.type === 'marriage'
        && [relation.person1_id, relation.person2_id].includes(personId)
        && [relation.person1_id, relation.person2_id].includes(member.id))?.marriage_date || null
    })),
    siblings: people([personId, ...parentsOf(personId).flatMap(childrenOf)]).sort(compareSiblings),
    children: people(familyChildren(relationships, personId)).sort(compareSiblings).map(member => ({
      member,
      otherParents: people(parentsOf(member.id).filter(id => spouseIds.includes(id))),
      adopted: adopted([personId, ...spouseIds], member.id)
    }))
  };
}

// The oldest recorded couples, largest family first. Partners who married in are left out.
export function startingFamilies(members, relationships) {
  const { spousesOf, parentsOf, childrenOf } = relatives(relationships);
  const byId = new Map(members.map(member => [member.id, member]));
  const covered = new Set();
  const families = [];
  for (const { id } of members) {
    const couple = [id, ...spousesOf(id)].filter(person => byId.has(person));
    if (covered.has(id) || couple.some(person => parentsOf(person).length)) continue;
    couple.forEach(person => covered.add(person));
    const descendants = new Set(couple.flatMap(childrenOf));
    for (const person of descendants) childrenOf(person).forEach(child => descendants.add(child));
    families.push({
      couple: couple.map(person => byId.get(person)).sort((a, b) => (b.gender === 'male') - (a.gender === 'male')),
      descendants: descendants.size
    });
  }
  return families.sort((a, b) => b.descendants - a.descendants);
}

// The people hidden when this person's family is collapsed into their card.
export function foldedIds(relationships, personId) {
  const { spousesOf, parentsOf, childrenOf } = relatives(relationships);
  const partners = spousesOf(personId);
  const hidden = familyChildren(relationships, personId);
  for (const id of hidden) childrenOf(id).forEach(child => hidden.add(child));
  // Married-in partners fold away too, unless their own parents are in the tree.
  for (const id of [...hidden]) {
    for (const spouse of spousesOf(id)) {
      if (spouse !== personId && !partners.includes(spouse) && !parentsOf(spouse).length
        && spousesOf(spouse).every(other => hidden.has(other))) hidden.add(spouse);
    }
  }
  return hidden;
}

// One card per family to collapse, at every generation, so that opening one reveals just the next.
export function overviewFolds(relationships, ids) {
  const hasParents = new Set(relationships.filter(relation => relation.type === 'parent').map(relation => relation.person2_id));
  const folds = new Set();
  const covered = new Set();
  for (const id of [...ids].sort((a, b) => hasParents.has(b) - hasParents.has(a))) {
    const children = [...familyChildren(relationships, id)];
    if (children.every(child => covered.has(child))) continue;
    folds.add(id);
    children.forEach(child => covered.add(child));
  }
  return folds;
}

// Who is on screen: the top generation, then whatever has been opened below it, always with spouses
// and the spouses' parents. Positions come from the fully expanded layout, so the smallest y is the top.
export function shownIds(relationships, positions, collapsed, targetId = null) {
  const links = relationships.filter(relation => positions.has(relation.person1_id) && positions.has(relation.person2_id));
  const { spousesOf, parentsOf, childrenOf } = relatives(links);
  const closed = new Set([...collapsed].filter(id => positions.has(id)).flatMap(id => [...familyChildren(links, id)]));
  const top = Math.min(...[...positions.values()].map(position => position.y));
  const shown = new Set([...positions.keys()].filter(id => positions.get(id).y === top));
  if (positions.has(targetId)) shown.add(targetId);
  for (const id of shown) {
    spousesOf(id).forEach(spouse => shown.add(spouse));
    parentsOf(id).forEach(parent => shown.add(parent));
    childrenOf(id).filter(child => !closed.has(child)).forEach(child => shown.add(child));
  }
  return shown;
}

export function descendantsOf(selectedId, relationships, positions) {
  if (!positions.has(selectedId)) return new Set();
  const children = new Map();
  for (const relation of relationships) {
    if (relation.type !== 'parent' || !positions.has(relation.person1_id) || !positions.has(relation.person2_id)) continue;
    if (!children.has(relation.person1_id)) children.set(relation.person1_id, []);
    children.get(relation.person1_id).push(relation.person2_id);
  }
  const descendants = new Set([selectedId]);
  const queue = [selectedId];
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i]) || []) {
      if (!descendants.has(child)) { descendants.add(child); queue.push(child); }
    }
  }
  return descendants;
}

// Branch lines for a left-to-right tree: worked out top-down, then turned back on their side.
// Positions are the top-down ones; boxes are as drawn.
export function sidewaysSegments(branch, boxes, positions, activeParents = null) {
  const turned = new Map([...boxes].map(([id, box]) => [id, { left: box.top, right: box.bottom, top: box.left, bottom: box.right }]));
  return branchSegments(branch, turned, positions, activeParents)
    .map(({ x1, y1, x2, y2 }) => ({ x1: y1, y1: x1, x2: y2, y2: x2 }));
}

export function branchSegments(branch, boxes, positions, activeParents = null) {
  if (activeParents && !branch.parents.some(id => activeParents.has(id))) return [];
  const parentBoxes = branch.parents.map(id => boxes.get(id));
  const childBoxes = branch.children.map(id => boxes.get(id));
  const parentXs = branch.parents.map(id => positions.get(id).x);
  const childXs = branch.children.map(id => positions.get(id).x);
  const parentBottom = Math.max(...parentBoxes.map(box => box.bottom));
  const childTop = Math.min(...childBoxes.map(box => box.top));
  const branchY = parentBottom + (childTop - parentBottom) * branch.laneFraction;
  const segments = [];
  const line = (x1, y1, x2, y2) => segments.push({ x1, y1, x2, y2 });
  let origins;
  if (branch.marriageJunction) {
    const midpoint = (parentXs[0] + parentXs[1]) / 2;
    line(midpoint, positions.get(branch.parents[0]).y, midpoint, branchY);
    origins = [midpoint];
  } else {
    origins = [];
    parentXs.forEach((x, index) => {
      if (!activeParents || activeParents.has(branch.parents[index])) {
        origins.push(x);
        line(x, parentBoxes[index].bottom, x, branchY);
      }
    });
  }
  line(Math.min(...origins, ...childXs), branchY, Math.max(...origins, ...childXs), branchY);
  childXs.forEach((x, index) => line(x, branchY, x, childBoxes[index].top));
  return segments;
}
