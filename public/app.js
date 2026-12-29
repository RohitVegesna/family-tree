import { branchSegments, compareSiblings, descendantsOf, familyLayout, focusIds, foldedIds, overviewFolds, parentBranches, shownIds, sidewaysSegments } from './layout.js';
import { graphNode } from './graph-node.js';
import { renderFamily } from './family-view.js';

const $ = selector => document.querySelector(selector);
const memberForm = $('#member-form');
const relationshipForm = $('#relationship-form');
const graphCornerRadius = 12;
const readableScale = 0.85;
let frameView = () => {};
let members = [];
let relationships = [];
let selectedId = null;
let centeredId = null;
let focus = null;
let lastDepth = 'all';
const collapsed = new Set();
let treeFolds = [];
let openable = [];
let sideways = false;
let view = 'family';
let initialLoad = true;
let network;
let toastTimer;
let signedIn = false;
let darkTheme = false;
const graphPhotos = new Map();

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && signedIn && path !== '/api/login') setSignedIn(false);
    throw new Error(result.error || 'The request failed.');
  }
  return result;
}

function setSignedIn(value) {
  signedIn = value;
  for (const selector of ['#add-menu', '#graph-add', '#graph-connect', '#graph-edit']) $(selector).hidden = !value;
  $('#auth-button').textContent = value ? 'Sign out' : 'Sign in';
  renderDetails();
  renderFamilyView();
  if (network) positionGraphAddButton();
}

function applyTheme(dark) {
  const previousView = network ? { position: network.getViewPosition(), scale: network.getScale() } : null;
  darkTheme = dark;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
  $('#theme-toggle').setAttribute('aria-label', label);
  $('#theme-toggle').title = label;
  if (network) {
    renderGraph();
    network.moveTo(previousView);
  }
}

async function refresh(preferredId = selectedId) {
  const data = await request('/api/tree');
  members = data.members;
  relationships = data.relationships;
  const membersById = new Map(members.map(member => [member.id, member]));
  for (const [id, photo] of graphPhotos) {
    const member = membersById.get(id);
    if (!member?.has_photo || photo.url !== photoUrl(member)) graphPhotos.delete(id);
  }
  if (members.some(member => member.id === preferredId)) {
    selectedId = preferredId;
    centeredId = preferredId;
  } else {
    selectedId = null;
    if (!members.some(member => member.id === centeredId)) centeredId = null;
  }
  if (initialLoad) foldEverything();
  initialLoad = false;
  render();
}

function initials(name) {
  return name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
}

function dateText(value) {
  if (!value) return 'Not added';
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function photoUrl(member) {
  return `/api/members/${member.id}/photo?v=${encodeURIComponent(member.updated_at)}`;
}

function avatar(member, large = false) {
  const className = `avatar${large ? ' avatar-large' : ''}`;
  if (!member.has_photo) return element('span', className, initials(member.name));
  const image = element('img', `${className} avatar-photo`);
  image.alt = '';
  image.addEventListener('error', () => {
    image.replaceWith(element('span', className, initials(member.name)));
    notify(`Could not load the photo for ${member.name}.`);
  }, { once: true });
  image.src = photoUrl(member);
  return image;
}

function graphPhoto(member) {
  if (!member.has_photo) return null;
  const url = photoUrl(member);
  let photo = graphPhotos.get(member.id);
  if (!photo || photo.url !== url) {
    const image = new Image();
    photo = { image, url };
    graphPhotos.set(member.id, photo);
    image.onload = () => network?.redraw();
    image.onerror = () => notify(`Could not load the photo for ${member.name}.`);
    image.src = url;
  }
  return photo.image;
}

function drawGraphPhotos(context, shown) {
  for (const member of shown) {
    const image = graphPhoto(member);
    if (!image?.complete || !image.naturalWidth) continue;
    const box = network.getBoundingBox(member.id);
    // vis-network expands box bounding boxes by the corner radius.
    const x = box.left + graphCornerRadius + 10 + 16;
    const y = (box.top + box.bottom) / 2;
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.save();
    context.beginPath();
    context.arc(x, y, 16, 0, Math.PI * 2);
    context.clip();
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, x - 16, y - 16, 32, 32);
    context.restore();
  }
}

function selectPerson(id) {
  selectedId = id;
  centeredId = id;
  render();
}

function goToPerson(id) {
  $('#search').value = '';
  $('#search-results').hidden = true;
  selectPerson(id);
  network?.focus(id, { scale: 1 });
}

function renderSearchResults() {
  const query = $('#search').value.trim().toLocaleLowerCase();
  const results = $('#search-results');
  results.replaceChildren();
  results.hidden = !query;
  if (!query) return;
  const matches = members.filter(member => member.name.toLocaleLowerCase().includes(query));
  if (!matches.length) results.append(element('p', 'empty-list', 'No people match your search.'));
  for (const member of matches.slice(0, 8)) {
    const button = element('button', 'search-result');
    button.type = 'button';
    const info = element('span', 'person-info');
    info.append(element('strong', '', member.name), element('small', '', member.location || 'Family member'));
    button.append(avatar(member), info);
    button.addEventListener('click', () => goToPerson(member.id));
    results.append(button);
  }
  if (matches.length > 8) results.append(element('p', 'empty-list', `${matches.length - 8} more. Keep typing to narrow the list.`));
}

function renderPeople() {
  const query = $('#list-search').value.trim().toLocaleLowerCase();
  const filtered = members.filter(member => member.name.toLocaleLowerCase().includes(query));
  const list = $('#people-list');
  list.replaceChildren();
  if (!filtered.length) {
    list.append(element('p', 'empty-list', query ? 'No people match your search.' : 'No family members yet.'));
    return;
  }
  for (const member of filtered) {
    const button = element('button', `person-row${member.id === selectedId ? ' selected' : ''}`);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(member.id === selectedId));
    button.append(avatar(member));
    const info = element('span', 'person-info');
    info.append(element('strong', '', member.name), element('small', '', member.location || 'Family member'));
    button.append(info, element('span', 'person-arrow', '›'));
    button.addEventListener('click', () => selectPerson(member.id));
    list.append(button);
  }
}

function setFocus(mode, id) {
  // A focused view starts fully open; the main tree's folds come back afterwards.
  if (!focus) treeFolds = [...collapsed];
  collapsed.clear();
  focus = { mode, id };
  $('#depth').value = mode;
  selectedId = id;
  centeredId = id;
  render();
}

function clearFocus() {
  if (focus) {
    collapsed.clear();
    treeFolds.forEach(id => collapsed.add(id));
  }
  focus = null;
  $('#depth').value = lastDepth;
}

function toggleFocus(mode) {
  if (focus?.mode === mode && focus.id === selectedId) {
    clearFocus();
    renderGraph();
  } else setFocus(mode, selectedId);
}

function visibleIds() {
  if (focus) {
    const ids = focusIds(relationships, focus.id, focus.mode);
    // Choosing someone outside the focused view returns to the normal tree.
    if (members.some(member => member.id === focus.id) && (selectedId === null || ids.has(selectedId))) return ids;
    clearFocus();
  }
  if ($('#depth').value === 'all') return new Set(members.map(member => member.id));
  const centre = centeredId ?? members[0]?.id;
  const ids = new Set(centre ? [centre] : []);
  let frontier = [...ids];
  const adjacency = new Map(members.map(member => [member.id, []]));
  for (const relation of relationships) {
    adjacency.get(relation.person1_id)?.push(relation.person2_id);
    adjacency.get(relation.person2_id)?.push(relation.person1_id);
  }
  for (let depth = 0; depth < Number($('#depth').value); depth++) {
    const next = [];
    for (const id of frontier) {
      for (const neighbour of adjacency.get(id) || []) {
        if (!ids.has(neighbour)) { ids.add(neighbour); next.push(neighbour); }
      }
    }
    frontier = next;
  }
  return ids;
}

function coupleOf(id) {
  return [id, ...relationships.filter(relation => relation.type === 'marriage' && (relation.person1_id === id || relation.person2_id === id))
    .map(relation => relation.person1_id === id ? relation.person2_id : relation.person1_id)];
}

function foldScope(ids) {
  return focus ? relationships.filter(relation => ids.has(relation.person1_id) && ids.has(relation.person2_id)) : relationships;
}

function foldEverything() {
  selectedId = null;
  if (!focus) $('#depth').value = lastDepth = 'all';
  centeredId = focus?.id ?? null;
  const ids = visibleIds();
  collapsed.clear();
  overviewFolds(foldScope(ids), ids).forEach(id => collapsed.add(id));
}

function collapseAll() {
  foldEverything();
  if (!collapsed.size) notify('There are no branches to collapse.');
  render();
}

function showNextGeneration() {
  openable.flatMap(coupleOf).forEach(id => collapsed.delete(id));
  renderGraph();
}

// Zooms in on the current person rather than shrinking a wide tree until names are unreadable.
function frameGraph(positions) {
  network.fit();
  if (!positions.size || network.getScale() >= readableScale) return;
  const points = [...positions.values()];
  const left = Math.min(...points.map(point => point.x));
  const right = Math.max(...points.map(point => point.x));
  const top = Math.min(...points.map(point => point.y));
  const bottom = Math.max(...points.map(point => point.y));
  const width = $('#network').clientWidth / readableScale;
  const height = $('#network').clientHeight / readableScale;
  const chosen = positions.get(selectedId) || positions.get(centeredId);
  const fitsVertically = bottom - top + 120 <= height;
  // With nobody chosen: the newest generation, reading a sideways tree from the top like a list.
  const x = chosen?.x ?? (!sideways ? (left + right) / 2 : right - left + 200 <= width ? (left + right) / 2 : right + 100 - width / 2);
  const y = fitsVertically ? (top + bottom) / 2 : chosen?.y ?? (sideways ? top - 50 + height / 2 : bottom);
  network.moveTo({ position: { x, y }, scale: readableScale });
}

function zoomGraph(factor, animation = false) {
  if (network) network.moveTo({ scale: Math.max(0.1, Math.min(3, network.getScale() * factor)), animation });
}

// The wheel scrolls a left-to-right tree like a list; Ctrl + wheel zooms.
function scrollGraph(event) {
  if (!sideways || !network) return;
  event.preventDefault();
  if (event.ctrlKey) return zoomGraph(event.deltaY < 0 ? 1.1 : 1 / 1.1);
  const step = (event.deltaMode === 1 ? 16 : 1) / network.getScale();
  const { x, y } = network.getViewPosition();
  const across = event.shiftKey ? event.deltaY : event.deltaX;
  const down = event.shiftKey ? 0 : event.deltaY;
  network.moveTo({ position: { x: x + across * step, y: y + down * step } });
}

function applyOrientation(value) {
  sideways = value;
  $('#orientation').textContent = sideways ? 'Top down view' : 'Left to right view';
  $('#orientation').setAttribute('aria-pressed', String(sideways));
  $('#scroll-tip').textContent = sideways ? 'Scroll to move · Ctrl + scroll to zoom' : 'Scroll to zoom';
  if (network) renderGraph();
}

// Removes collapsed families from the view and returns the badge count for each collapsed card.
function applyFolds(ids) {
  const badges = new Map();
  const canFold = new Set();
  // Ancestor views only go upward, so there is nothing to fold.
  if (focus?.mode === 'ancestors') return { badges, canFold };
  const scope = foldScope(ids);
  const { positions } = familyLayout(members.filter(member => ids.has(member.id)), relationships);
  let shown = shownIds(scope, positions, collapsed);
  // Choosing a hidden person expands their branch.
  if (ids.has(selectedId) && !shown.has(selectedId)) {
    for (const id of collapsed) {
      if (foldedIds(scope, id).has(selectedId)) collapsed.delete(id);
    }
    shown = shownIds(scope, positions, collapsed, selectedId);
  }
  for (const id of collapsed) {
    if (!shown.has(id)) continue;
    const count = [...foldedIds(scope, id)].filter(person => ids.has(person) && !shown.has(person)).length;
    if (count) badges.set(id, count);
  }
  for (const id of ids) {
    if (!shown.has(id)) ids.delete(id);
  }
  if (selectedId && (foldedIds(scope, selectedId).size || coupleOf(selectedId).some(id => collapsed.has(id)))) canFold.add(selectedId);
  return { badges, canFold };
}

function toggleCollapse() {
  const folded = coupleOf(selectedId).filter(id => collapsed.has(id));
  if (folded.length) folded.forEach(id => collapsed.delete(id));
  else collapsed.add(selectedId);
  centeredId = selectedId;
  renderGraph();
}

function drawFoldBadges(context, badges) {
  const areas = [];
  context.save();
  context.font = 'bold 12px Arial';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const [id, count] of badges) {
    const box = network.getBoundingBox(id);
    if (!box) continue;
    const label = `+${count}`;
    const width = Math.max(24, context.measureText(label).width + 12);
    const area = { id, left: box.right - graphCornerRadius - width / 2, top: box.top + graphCornerRadius - 11, width, height: 22 };
    context.fillStyle = darkTheme ? '#92d8a4' : '#436a50';
    context.beginPath();
    context.roundRect(area.left, area.top, area.width, area.height, 11);
    context.fill();
    context.fillStyle = darkTheme ? '#1b2620' : '#fff';
    context.fillText(label, area.left + width / 2, area.top + 11.5);
    areas.push(area);
  }
  context.restore();
  return areas;
}

function marriageEdge(relation, highlighted) {
  const color = highlighted ? (darkTheme ? '#92d8a4' : '#397b4e') : (darkTheme ? '#e5b78e' : '#d5a77f');
  return {
    id: relation.id,
    from: relation.person1_id,
    to: relation.person2_id,
    color: { color, highlight: color },
    dashes: true,
    width: highlighted ? 3 : 2,
    label: 'married',
    font: { size: 11, color: darkTheme ? color : highlighted ? '#397b4e' : '#a27c5c', strokeWidth: 4, strokeColor: darkTheme ? '#1b2620' : '#f8faf6' }
  };
}

function showDetails() {
  setFullscreen(false);
  const details = $('#member-details');
  details.scrollIntoView({ behavior: 'smooth', block: 'start' });
  details.focus({ preventScroll: true });
}

function renderFamilyView() {
  if (view !== 'family' || initialLoad) return;
  renderFamily($('#family-view'), {
    members, relationships, selectedId, signedIn, element, avatar, dateText,
    open: openFamily,
    actions: { add: member => openMember(null, member), connect: () => openRelationship(), edit: openMember, details: showDetails }
  });
}

function openFamily(id) {
  if (id === null) {
    selectedId = null;
    render();
  } else selectPerson(id);
  $('#family-view .family-title')?.focus({ preventScroll: true });
  const card = $('#tree-card');
  if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start' });
}

function applyView(value) {
  view = value;
  $('#tree-card').dataset.view = view;
  for (const name of ['family', 'tree']) $(`#view-${name}`).setAttribute('aria-pressed', String(view === name));
  if (view === 'family') setFullscreen(false);
}

function chooseView(value) {
  applyView(value);
  centeredId = selectedId ?? centeredId;
  render();
  try { localStorage.setItem('family-tree-view', view); }
  catch (error) { console.warn('Could not save view preference:', error); notify('View preference could not be saved.'); }
}

function renderGraph() {
  // A hidden graph has no size to draw into, so it is built when the full tree is opened.
  if (view !== 'tree') {
    network?.destroy();
    network = null;
    return;
  }
  const ids = visibleIds();
  const { badges, canFold } = applyFolds(ids);
  let badgeAreas = [];
  const shown = members.filter(member => ids.has(member.id));
  const layout = familyLayout(shown, relationships, ...(sideways ? [100, 280] : []));
  // The layout is worked out top-down; the left-to-right tree swaps the axes on screen.
  const screen = sideways
    ? new Map([...layout.positions].map(([id, { x, y }]) => [id, { x: y, y: x }]))
    : layout.positions;
  const segmentsFor = sideways ? sidewaysSegments : branchSegments;
  const visibleRelationships = relationships.filter(relation => ids.has(relation.person1_id) && ids.has(relation.person2_id));
  const descendants = descendantsOf(selectedId, visibleRelationships, layout.positions);
  const branches = parentBranches(visibleRelationships, layout.positions);
  const highlightedMarriages = new Set(branches.filter(branch => branch.marriageJunction && branch.parents.some(id => descendants.has(id)))
    .map(branch => branch.parents.join(',')));
  const nodes = new vis.DataSet(shown.map(member => graphNode(member, screen.get(member.id), selectedId, darkTheme)));
  const marriages = visibleRelationships.filter(relation => relation.type === 'marriage');
  const edges = new vis.DataSet(marriages.map(relation => {
    const key = [relation.person1_id, relation.person2_id].sort((a, b) => a - b).join(',');
    return marriageEdge(relation, highlightedMarriages.has(key));
  }));
  if (network) network.destroy();
  network = new vis.Network($('#network'), { nodes, edges }, {
    nodes: { shape: 'box', widthConstraint: { maximum: 160 }, margin: { top: 16, bottom: 16, left: 20, right: 20 }, shapeProperties: { borderRadius: graphCornerRadius }, shadow: { enabled: true, color: 'rgba(55,75,60,.08)', size: 8, x: 0, y: 3 } },
    edges: { smooth: false },
    physics: false,
    interaction: { hover: true, dragNodes: false, navigationButtons: false, keyboard: false, zoomView: !sideways }
  });
  network.on('beforeDrawing', context => {
    const boxes = new Map(shown.map(member => [member.id, network.getBoundingBox(member.id)]));
    context.save();
    context.strokeStyle = darkTheme ? '#87a994' : '#9db7a1';
    context.lineWidth = 2;
    context.lineJoin = 'round';
    const strokeBranches = activeParents => {
      for (const adopted of [false, true]) {
        context.setLineDash(adopted ? [3, 5] : []);
        context.beginPath();
        for (const branch of branches.filter(branch => Boolean(branch.adopted) === adopted)) {
          for (const segment of segmentsFor(branch, boxes, layout.positions, activeParents)) {
            context.moveTo(segment.x1, segment.y1);
            context.lineTo(segment.x2, segment.y2);
          }
        }
        context.stroke();
      }
    };
    strokeBranches();
    context.strokeStyle = darkTheme ? '#92d8a4' : '#397b4e';
    context.lineWidth = 3.5;
    strokeBranches(descendants);
    context.restore();
  });
  network.on('afterDrawing', context => {
    drawGraphPhotos(context, shown);
    badgeAreas = drawFoldBadges(context, badges);
    positionGraphAddButton();
  });
  network.on('click', params => {
    const { x, y } = params.pointer.canvas;
    const badge = badgeAreas.find(area => x >= area.left && x <= area.left + area.width && y >= area.top && y <= area.top + area.height);
    if (badge) {
      collapsed.delete(badge.id);
      selectPerson(badge.id);
    } else if (params.nodes.length && params.nodes[0] !== selectedId) selectPerson(params.nodes[0]);
    else if (!params.nodes.length && !params.edges.length && selectedId !== null) {
      const boxes = new Map(shown.map(member => [member.id, network.getBoundingBox(member.id)]));
      const point = params.pointer.canvas;
      const tolerance = 5 / network.getScale();
      const onBranch = branches.some(branch => segmentsFor(branch, boxes, layout.positions).some(segment => {
        const x = Math.max(Math.min(segment.x1, segment.x2), Math.min(point.x, Math.max(segment.x1, segment.x2)));
        const y = Math.max(Math.min(segment.y1, segment.y2), Math.min(point.y, Math.max(segment.y1, segment.y2)));
        return Math.hypot(point.x - x, point.y - y) <= tolerance;
      }));
      if (onBranch) return;
      const previous = members.find(member => member.id === selectedId);
      selectedId = null;
      $('#center-label').hidden = true;
      descendants.clear();
      network.unselectAll();
      nodes.update(graphNode(previous, screen.get(previous.id), selectedId, darkTheme));
      edges.update(marriages.map(relation => marriageEdge(relation, false)));
      renderPeople();
      renderDetails();
      network.redraw();
    }
  });
  const isCollapsed = Boolean(selectedId) && coupleOf(selectedId).some(id => collapsed.has(id));
  const collapseButton = $('#graph-collapse');
  collapseButton.hidden = !canFold.has(selectedId);
  collapseButton.title = isCollapsed ? 'Expand branch' : 'Collapse branch';
  collapseButton.setAttribute('aria-label', collapseButton.title);
  collapseButton.setAttribute('aria-pressed', String(isCollapsed));
  $('#collapse-all').hidden = focus?.mode === 'ancestors';
  $('#collapse-all').textContent = badges.size ? 'Expand all' : 'Collapse all';
  openable = [...badges.keys()];
  $('#next-generation').hidden = !openable.length;
  $('#next-generation').textContent = `Next generation ${sideways ? '→' : '↓'}`;
  frameView = () => frameGraph(screen);
  frameView();
  $('#layout-warning').hidden = !layout.marriageConflict;
  $('#graph-summary').textContent = `Showing ${shown.length} of ${members.length} ${members.length === 1 ? 'person' : 'people'}`;
  $('#center-label').hidden = !selectedId || Boolean(focus);
  $('#center-name').textContent = members.find(member => member.id === centeredId)?.name || 'no one';
  $('#focus-bar').hidden = !focus;
  if (focus) {
    const title = focus.mode === 'descendants' ? 'Descendants' : 'Ancestors';
    const name = members.find(member => member.id === focus.id).name;
    $('#focus-text').textContent = `${title} of ${name} · ${shown.length} ${shown.length === 1 ? 'person' : 'people'}`;
  }
}

function positionGraphAddButton() {
  const actions = $('#graph-actions');
  if (!selectedId) { actions.hidden = true; return; }
  for (const mode of ['descendants', 'ancestors']) {
    $(`#graph-${mode}`).setAttribute('aria-pressed', String(focus?.mode === mode && focus.id === selectedId));
  }
  const box = network.getBoundingBox(selectedId);
  const position = network.canvasToDOM({ x: (box.left + box.right) / 2, y: box.bottom });
  const graph = $('#network');
  actions.hidden = position.x < 0 || position.x > graph.clientWidth || position.y < 0 || position.y + 44 > graph.clientHeight;
  const halfWidth = actions.offsetWidth / 2;
  actions.style.left = `${Math.max(halfWidth, Math.min(graph.clientWidth - halfWidth, position.x))}px`;
  actions.style.top = `${position.y + 8}px`;
}

function actionButton(label, callback, className = '') {
  const button = element('button', `text-button ${className}`, label);
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

function iconButton(label, path, callback, className = '') {
  const button = element('button', `icon-action ${className}`);
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  button.append(svg);
  button.addEventListener('click', callback);
  return button;
}

function renderDetails() {
  const container = $('#details');
  container.replaceChildren();
  // Start at the top for a new person, but keep the place while editing the same one.
  if (container.dataset.member !== String(selectedId)) {
    container.dataset.member = String(selectedId);
    $('#member-details').scrollTop = 0;
  }
  const member = members.find(person => person.id === selectedId);
  if (!member) {
    container.append(element('p', 'empty-list', members.length ? 'Select a family member to see their details.' : 'Add a family member to get started.'));
    return;
  }
  const heading = element('div', 'details-person');
  const name = element('div', 'details-name');
  name.append(element('h2', '', member.name), element('p', '', 'Family member'));
  if (member.has_photo) {
    const showPhoto = () => {
      $('#photo-dialog-title').textContent = member.name;
      const image = $('#photo-dialog-image');
      image.alt = `Photo of ${member.name}`;
      image.onerror = () => notify(`Could not load the photo for ${member.name}.`);
      image.src = photoUrl(member);
      $('#photo-dialog').showModal();
    };
    const photoButton = element('button', 'details-photo');
    photoButton.type = 'button';
    photoButton.setAttribute('aria-label', `View ${member.name}'s photo`);
    photoButton.title = 'View photo';
    const image = avatar(member, true);
    const viewButton = actionButton('View photo', showPhoto, 'view-photo');
    image.addEventListener('error', () => {
      photoButton.replaceWith(element('span', 'avatar avatar-large', initials(member.name)));
      viewButton.remove();
    }, { once: true });
    photoButton.append(image);
    photoButton.addEventListener('click', showPhoto);
    name.append(viewButton);
    heading.append(photoButton);
  } else {
    heading.append(avatar(member, true));
  }
  heading.append(name);
  container.append(heading);
  const details = [
    ['GENDER', member.gender ? member.gender[0].toUpperCase() + member.gender.slice(1) : 'Not specified'],
    ['LIFE STATUS', member.vital_status ? member.vital_status[0].toUpperCase() + member.vital_status.slice(1) : 'Unknown'],
    ['DATE OF BIRTH', dateText(member.birth_date)],
    ...(member.vital_status === 'deceased' ? [['DIED ON', dateText(member.death_date)]] : []),
    ['BIRTH ORDER', member.birth_order ? String(member.birth_order) : 'Not added'],
    ['GOTHRAM', member.gothram || 'Not added'],
    ['LIVES IN', member.location || 'Not added'],
    ['CONTACT NUMBER', member.contact_number || 'Not added']
  ];
  if (member.gender === 'female') details.push(["MOTHER'S MAIDEN NAME", member.mothers_maiden_name || 'Not added']);
  container.append(detailsSection('Personal details', detailFields(details)));
  const connected = connectionsFor(member);
  const rows = connected.map(({ relation, other, label }) => {
    const row = element('div', 'connection-row');
    const text = element('div', 'connection-text');
    text.append(element('span', '', label), actionButton(other.name, () => selectPerson(other.id)));
    if (relation.type === 'marriage' && relation.marriage_date) text.append(element('small', '', `Married ${dateText(relation.marriage_date)}`));
    row.append(text);
    if (signedIn) {
      const actions = element('div', 'connection-actions');
      actions.append(
        iconButton(`Edit relationship with ${other.name}`, 'M4 20l4-.8L19 8.2a2.1 2.1 0 0 0-3-3L5 16.2 4 20zm10.5-13.5l3 3', () => openRelationship(relation)),
        iconButton(`Remove relationship with ${other.name}`, 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5', () => deleteRelationship(relation), 'danger')
      );
      row.append(actions);
    }
    return row;
  });
  if (!rows.length) rows.push(element('p', 'empty-list', signedIn ? 'No connections yet. Add one to grow your tree.' : 'No connections yet.'));
  const relationshipSection = detailsSection('Relationships', ...rows);
  relationshipSection.querySelector('h3').append(element('span', 'small-count', String(connected.length)));
  container.append(relationshipSection, detailsSection('Other', detailFields([['LAST UPDATED', dateText(member.updated_at)]])));
  if (signedIn) {
    const memberActions = element('div', 'member-actions');
    memberActions.append(actionButton('Edit details', () => openMember(member)), actionButton('Delete member', () => deleteMember(member), 'danger'));
    container.append(memberActions);
  }
}

function detailsSection(title, ...content) {
  const section = element('section', 'details-section');
  section.append(element('h3', '', title), ...content);
  return section;
}

function detailFields(details) {
  const fields = element('dl', 'details-fields');
  for (const [label, value] of details) {
    const row = element('div', 'detail-field');
    row.append(element('dt', '', label), element('dd', '', value));
    fields.append(row);
  }
  return fields;
}

function connectionsFor(member) {
  const connections = relationships
    .filter(relation => relation.person1_id === member.id || relation.person2_id === member.id)
    .map(relation => {
      const isFirst = relation.person1_id === member.id;
      const other = members.find(person => person.id === (isFirst ? relation.person2_id : relation.person1_id));
      const kind = relation.type === 'marriage' ? 'Married to' : isFirst ? 'Parent of' : 'Child of';
      return { relation, other, label: relation.adopted ? `${kind} (adopted)` : kind };
    })
    .filter(connection => connection.other);
  const isChild = connection => connection.label.startsWith('Parent of');
  const children = connections.filter(isChild);
  return [
    ...connections.filter(connection => !isChild(connection)),
    ...children.sort((a, b) => compareSiblings(a.other, b.other))
  ];
}

function render() {
  $('#member-count').textContent = `${members.length} ${members.length === 1 ? 'person' : 'people'}`;
  $('#list-count').textContent = String(members.length);
  renderPeople();
  renderFamilyView();
  renderGraph();
  renderDetails();
}

function updateDeathDateVisibility() {
  const deceased = memberForm.elements.vital_status.value === 'deceased';
  $('#death-date-label').hidden = !deceased;
  memberForm.elements.death_date.disabled = !deceased;
}

function updateMaidenNameVisibility() {
  const visible = memberForm.elements.gender.value === 'female';
  $('#maiden-name-label').hidden = !visible;
  memberForm.elements.mothers_maiden_name.disabled = !visible;
}

function searchableSelect(select) {
  const wrap = element('div', 'picker');
  const input = element('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.required = select.required;
  const list = element('div', 'picker-list');
  list.hidden = true;
  select.required = false;
  select.hidden = true;
  select.before(wrap);
  wrap.append(input, list, select);

  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const sync = () => {
    input.value = select.value ? select.selectedOptions[0].text : '';
    input.placeholder = `${select.options[0]?.text ?? ''} (type to search)`;
    input.disabled = select.disabled;
    input.setAttribute('aria-label', select.closest('label').firstChild.textContent.trim());
    close();
  };
  const choose = value => {
    select.value = value;
    sync();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const show = query => {
    const text = query.trim().toLocaleLowerCase();
    const matches = [...select.options].filter(option => !text || (option.value && option.text.toLocaleLowerCase().includes(text)));
    list.replaceChildren(...matches.map(option => {
      const button = element('button', 'picker-option', option.text);
      button.type = 'button';
      const member = members.find(person => String(person.id) === option.value);
      const detail = [member?.birth_date?.slice(0, 4), member?.location].filter(Boolean).join(' · ');
      if (detail) button.append(element('small', '', detail));
      button.addEventListener('click', () => choose(option.value));
      return button;
    }));
    if (!matches.length) list.append(element('p', 'empty-list', 'No people match your search.'));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  input.addEventListener('click', () => { input.select(); show(''); });
  input.addEventListener('input', () => show(input.value));
  wrap.addEventListener('focusout', event => { if (!wrap.contains(event.relatedTarget)) sync(); });
  list.addEventListener('mousedown', event => event.preventDefault());
  wrap.addEventListener('keydown', event => {
    const options = [...list.querySelectorAll('button')];
    const index = options.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) { show(''); return; }
      const next = index + (event.key === 'ArrowDown' ? 1 : -1);
      (options[Math.min(next, options.length - 1)] || input).focus();
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      input.focus();
      sync();
    } else if (event.key === 'Enter' && !list.hidden && index < 0) {
      event.preventDefault();
      options[0]?.click();
    }
  });
  return sync;
}

const [syncRelativePerson, syncSecondParent] = ['relative_person_id', 'second_parent_id']
  .map(name => searchableSelect(memberForm.elements[name]));
const relationshipPickers = ['person1_id', 'person2_id'].map(name => searchableSelect(relationshipForm.elements[name]));

function updateRelativeFields() {
  const relativeId = memberForm.elements.relative_person_id.value;
  const enabled = relativeId !== '';
  const marriage = enabled && memberForm.elements.relative_type.value === 'marriage';
  const child = enabled && memberForm.elements.relative_type.value === 'child';
  const secondParent = memberForm.elements.second_parent_id;
  const previous = secondParent.value;
  secondParent.replaceChildren(new Option('Not selected', ''));
  for (const person of members) {
    if (String(person.id) !== relativeId) secondParent.add(new Option(person.name, person.id));
  }
  if (previous !== relativeId) secondParent.value = previous;
  $('#relative-type-label').hidden = !enabled;
  memberForm.elements.relative_type.disabled = !enabled;
  $('#second-parent-label').hidden = !child;
  memberForm.elements.second_parent_id.disabled = !child;
  $('#relative-marriage-date-label').hidden = !marriage;
  memberForm.elements.relative_marriage_date.disabled = !marriage;
  $('#relative-adopted-label').hidden = !enabled || marriage;
  memberForm.elements.relative_adopted.disabled = !enabled || marriage;
  syncRelativePerson();
  syncSecondParent();
}

function openMember(member = null, relative = null) {
  memberForm.reset();
  $('#member-error').textContent = '';
  $('#member-dialog-title').textContent = member ? 'Edit family member' : relative ? 'Add a relative' : 'Add a family member';
  $('#photo-remove-label').hidden = !member?.has_photo;
  const canConnect = !member && members.length > 0;
  const relativePerson = memberForm.elements.relative_person_id;
  relativePerson.replaceChildren(new Option('No connection yet', ''));
  if (canConnect) for (const person of members) relativePerson.add(new Option(person.name, person.id));
  relativePerson.value = relative?.id ?? '';
  relativePerson.disabled = !canConnect;
  $('#relative-person-label').hidden = !canConnect;
  const connections = $('#member-connections');
  connections.replaceChildren();
  if (!canConnect) {
    const existing = member ? connectionsFor(member) : [];
    for (const { other, label } of existing) connections.append(element('p', 'form-connection', `${label} ${other.name}`));
    connections.append(element('p', 'empty-list', existing.length ? 'Edit or remove these from the member’s details.'
      : member ? 'No connections yet.' : 'Connections can be added once there is another family member.'));
  }
  for (const key of ['id', 'name', 'gender', 'vital_status', 'birth_date', 'location',   'contact_number', 'mothers_maiden_name', 'death_date', 'gothram', 'birth_order']) memberForm.elements[key].value = member?.[key] ?? '';
    updateDeathDateVisibility();
  updateMaidenNameVisibility();
  updateRelativeFields();
  $('#member-dialog').showModal();
}

function updateRelationshipLabels() {
  const marriage = relationshipForm.elements.type.value === 'marriage';
  $('#person1-label').firstChild.textContent = marriage ? 'First person' : 'Parent';
  $('#person2-label').firstChild.textContent = marriage ? 'Second person' : 'Child';
  $('#marriage-date-label').hidden = !marriage;
  $('#adopted-label').hidden = marriage;
  for (const sync of relationshipPickers) sync();
}

function openRelationship(relation = null) {
  if (members.length < 2) { notify('Add at least two family members before creating a connection.'); return; }
  relationshipForm.reset();
  $('#relationship-error').textContent = '';
  $('#relationship-dialog-title').textContent = relation ? 'Edit connection' : 'Add a connection';
  for (const key of ['person1_id', 'person2_id']) {
    const select = relationshipForm.elements[key];
    select.replaceChildren(new Option('Select a family member', ''));
    for (const member of members) select.add(new Option(member.name, member.id));
  }
  relationshipForm.elements.id.value = relation?.id ?? '';
  relationshipForm.elements.type.value = relation?.type ?? 'parent';
  relationshipForm.elements.person1_id.value = relation?.person1_id ?? selectedId ?? '';
  relationshipForm.elements.person2_id.value = relation?.person2_id ?? '';
  relationshipForm.elements.marriage_date.value = relation?.marriage_date ?? '';
  relationshipForm.elements.adopted.checked = Boolean(relation?.adopted);
  updateRelationshipLabels();
  $('#relationship-dialog').showModal();
}

async function deleteMember(member) {
  if (!confirm(`Delete ${member.name}? Their connections will also be removed.`)) return;
  try { await request(`/api/members/${member.id}`, { method: 'DELETE' }); await refresh(); notify('Family member removed.'); }
  catch (error) { notify(error.message); }
}

async function deleteRelationship(relation) {
  if (!confirm('Remove this connection? Both family members will be kept.')) return;
  try { await request(`/api/relationships/${relation.id}`, { method: 'DELETE' }); await refresh(); notify('Connection removed.'); }
  catch (error) { notify(error.message); }
}

memberForm.addEventListener('submit', async event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(memberForm));
  const photoFile = memberForm.elements.photo_file.files[0];
  const id = values.id;
  delete values.id;
  delete values.photo_file;
  const removePhoto = values.remove_photo === 'on';
  delete values.remove_photo;
  if (values.relative_person_id) {
    values.connection = { type: values.relative_type, person_id: Number(values.relative_person_id), marriage_date: values.relative_marriage_date || '' };
    if (values.second_parent_id) values.connection.second_parent_id = Number(values.second_parent_id);
    if (values.relative_adopted) values.connection.adopted = true;
  }
  delete values.relative_adopted;
  delete values.relative_person_id;
  delete values.relative_type;
  delete values.relative_marriage_date;
  delete values.second_parent_id;
  const submitButton = memberForm.querySelector('button[type=submit]');
  submitButton.disabled = true;
  try {
    if (photoFile) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photoFile.type)) throw new Error('Choose a JPEG, PNG, or WebP photo.');
      if (photoFile.size > 2 * 1024 * 1024) throw new Error('Photo must be 2 MB or smaller.');
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Could not read the selected photo.'));
        reader.readAsDataURL(photoFile);
      });
      const image = new Image();
      image.src = dataUrl;
      try { await image.decode(); } catch { throw new Error('The selected photo could not be opened.'); }
      values.photo = dataUrl;
    } else if (removePhoto) {
      values.photo = null;
    }
    const result = await request(`/api/members${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(values) });
    graphPhotos.delete(result.id);
    $('#member-dialog').close();
    await refresh(result.id);
    notify(id ? 'Family member updated.' : 'Family member added.');
  } catch (error) { $('#member-error').textContent = error.message; }
  finally { submitButton.disabled = false; }
});

relationshipForm.addEventListener('submit', async event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(relationshipForm));
  const id = values.id;
  delete values.id;
  values.person1_id = Number(values.person1_id);
  values.person2_id = Number(values.person2_id);
  if (values.type !== 'marriage') values.marriage_date = '';
  values.adopted = values.type === 'parent' && relationshipForm.elements.adopted.checked;
  try {
    await request(`/api/relationships${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(values) });
    $('#relationship-dialog').close();
    await refresh();
    notify(id ? 'Connection updated.' : 'Connection added.');
  } catch (error) { $('#relationship-error').textContent = error.message; }
});

function setAddMenu(open) {
  $('#add-options').hidden = !open;
  $('#add-button').setAttribute('aria-expanded', String(open));
}

function chooseAdd(openForm) {
  setAddMenu(false);
  // Closing the dialog returns focus here rather than to the now hidden menu item.
  $('#add-button').focus();
  openForm();
}

$('#add-button').addEventListener('click', () => setAddMenu($('#add-options').hidden));
$('#add-member').addEventListener('click', () => chooseAdd(openMember));
$('#add-relationship').addEventListener('click', () => chooseAdd(openRelationship));
document.addEventListener('click', event => { if (!$('#add-menu').contains(event.target)) setAddMenu(false); });
$('#add-menu').addEventListener('focusout', event => {
  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setAddMenu(false);
});
$('#add-menu').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('#add-options').hidden) return;
  setAddMenu(false);
  $('#add-button').focus();
});
$('#auth-button').addEventListener('click', async () => {
  if (!signedIn) {
    $('#login-form').reset();
    $('#login-error').textContent = '';
    $('#login-dialog').showModal();
    return;
  }
  try {
    await request('/api/logout', { method: 'POST', body: '{}' });
    setSignedIn(false);
    for (const id of ['#member-dialog', '#relationship-dialog']) if ($(id).open) $(id).close();
    notify('Signed out.');
  } catch (error) { notify(error.message); }
});
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  $('#login-error').textContent = '';
  try {
    await request('/api/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    form.reset();
    $('#login-dialog').close();
    setSignedIn(true);
    notify('Signed in.');
  } catch (error) { $('#login-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#theme-toggle').addEventListener('click', () => {
  applyTheme(!darkTheme);
  try { localStorage.setItem('family-tree-theme', darkTheme ? 'dark' : 'light'); }
  catch (error) { console.warn('Could not save theme preference:', error); notify('Theme preference could not be saved.'); }
});
$('#graph-add').addEventListener('click', () => {
  const relative = members.find(member => member.id === selectedId);
  if (relative) openMember(null, relative);
});
$('#graph-connect').addEventListener('click', () => openRelationship());
$('#graph-edit').addEventListener('click', () => {
  const member = members.find(person => person.id === selectedId);
  if (member) openMember(member);
});
function setFullscreen(active) {
  if (document.body.classList.contains('graph-fullscreen') === active) return;
  document.body.classList.toggle('graph-fullscreen', active);
  $('#fullscreen').textContent = active ? 'Exit full screen' : 'Full screen';
  $('#fullscreen').setAttribute('aria-pressed', String(active));
  // The whole page goes fullscreen so dialogs and toasts stay visible; CSS alone covers browsers without the API.
  if (active) document.documentElement.requestFullscreen?.().catch(error => console.warn('Fullscreen unavailable:', error));
  else if (document.fullscreenElement) document.exitFullscreen();
  setTimeout(() => frameView(), 300);
}

$('#fullscreen').addEventListener('click', () => setFullscreen(!document.body.classList.contains('graph-fullscreen')));
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setFullscreen(false); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setFullscreen(false);
});
$('#graph-view').addEventListener('click', showDetails);
for (const name of ['family', 'tree']) $(`#view-${name}`).addEventListener('click', () => chooseView(name));
$('#list-search').addEventListener('input', renderPeople);
$('#search').addEventListener('input', renderSearchResults);
$('#search').addEventListener('focus', renderSearchResults);
$('.search-wrap').addEventListener('focusout', event => {
  if (!event.currentTarget.contains(event.relatedTarget)) $('#search-results').hidden = true;
});
// Keeps the input focused so the list is not hidden before the click lands.
$('#search-results').addEventListener('mousedown', event => event.preventDefault());
$('.search-wrap').addEventListener('keydown', event => {
  const options = [...$('#search-results').querySelectorAll('button')];
  if ($('#search-results').hidden) return;
  const index = options.indexOf(document.activeElement);
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    $('#search').focus();
    $('#search-results').hidden = true;
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    (options[Math.min(next, options.length - 1)] || $('#search')).focus();
  } else if (event.key === 'Enter' && index < 0 && options.length) {
    event.preventDefault();
    options[0].click();
  }
});
$('#depth').addEventListener('change', () => {
  const value = $('#depth').value;
  if (value === 'descendants' || value === 'ancestors') {
    const id = selectedId ?? focus?.id;
    if (id) setFocus(value, id);
    else {
      $('#depth').value = lastDepth;
      notify('Select a person first.');
    }
    return;
  }
  lastDepth = value;
  clearFocus();
  // Asking for a number of connections means showing all of them.
  if (value !== 'all') collapsed.clear();
  renderGraph();
});
$('#focus-exit').addEventListener('click', () => {
  clearFocus();
  centeredId = selectedId ?? centeredId;
  renderGraph();
});
for (const mode of ['descendants', 'ancestors']) $(`#graph-${mode}`).addEventListener('click', () => toggleFocus(mode));
$('#graph-collapse').addEventListener('click', toggleCollapse);
$('#next-generation').addEventListener('click', showNextGeneration);
$('#collapse-all').addEventListener('click', () => {
  if ($('#collapse-all').textContent === 'Collapse all') return collapseAll();
  collapsed.clear();
  renderGraph();
});
for (const [id, factor] of [['#zoom-in', 1.3], ['#zoom-out', 1 / 1.3]]) {
  $(id).addEventListener('click', () => zoomGraph(factor, true));
}
$('#network').addEventListener('wheel', scrollGraph, { passive: false });
$('#orientation').addEventListener('click', () => {
  applyOrientation(!sideways);
  try { localStorage.setItem('family-tree-layout', sideways ? 'sideways' : 'top-down'); }
  catch (error) { console.warn('Could not save layout preference:', error); notify('Layout preference could not be saved.'); }
});
$('#fit').addEventListener('click', () => network?.fit({ animation: true }));
memberForm.elements.gender.addEventListener('change', updateMaidenNameVisibility);
memberForm.elements.vital_status.addEventListener('change', updateDeathDateVisibility);
memberForm.elements.photo_file.addEventListener('change', () => { memberForm.elements.remove_photo.checked = false; });
memberForm.elements.relative_person_id.addEventListener('change', updateRelativeFields);
memberForm.elements.relative_type.addEventListener('change', updateRelativeFields);
relationshipForm.elements.type.addEventListener('change', updateRelationshipLabels);
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => $(`#${button.dataset.close}`).close()));
try { applyTheme(localStorage.getItem('family-tree-theme') === 'dark'); }
catch (error) { console.warn('Could not load theme preference:', error); notify('Theme preference could not be loaded.'); }
try { applyOrientation(localStorage.getItem('family-tree-layout') === 'sideways'); }
catch (error) { console.warn('Could not load layout preference:', error); notify('Layout preference could not be loaded.'); }
try { applyView(localStorage.getItem('family-tree-view') === 'tree' ? 'tree' : 'family'); }
catch (error) { console.warn('Could not load view preference:', error); notify('View preference could not be loaded.'); }
request('/api/session').then(session => {
  $('#storage-label').textContent = session.hosted ? 'Stored in the cloud' : 'Stored locally on this device';
  setSignedIn(session.authenticated);
}).catch(error => notify(`Could not check sign-in status: ${error.message}`));
refresh().catch(error => notify(`Could not load family tree: ${error.message}`));
