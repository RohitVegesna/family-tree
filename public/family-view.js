import { familyOf, startingFamilies } from './layout.js';

function lifeDates(member, dateText) {
  const born = member.birth_date?.slice(0, 4);
  if (member.vital_status !== 'deceased') return born ? `Born ${dateText(member.birth_date)}` : '';
  const died = member.death_date?.slice(0, 4);
  return born || died ? `${born || '?'} – ${died || '?'}` : 'Deceased';
}

const names = people => people.map(person => person.name).join(', ');
const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;

function closeContactMenus(keep) {
  for (const menu of document.querySelectorAll('.contact-menu[open]')) if (!menu.contains(keep)) menu.open = false;
}
if (globalThis.document) {
  document.addEventListener('click', event => closeContactMenus(event.target));
  document.addEventListener('keydown', event => { if (event.key === 'Escape') closeContactMenus(); });
}

// Draws one family at a time, so names stay readable on any screen without zooming.
export function renderFamily(container, { members, relationships, selectedId, signedIn, element, avatar, dateText, open, actions }) {
  const person = members.find(member => member.id === selectedId);

  function card(member, notes = [], className = '') {
    const tone = member.vital_status === 'deceased' ? 'deceased' : member.gender;
    const button = element('button', `family-card ${tone || ''} ${className}`);
    button.type = 'button';
    const info = element('span', 'family-card-info');
    info.append(element('strong', '', member.name));
    for (const note of [lifeDates(member, dateText), ...notes]) if (note) info.append(element('small', '', note));
    button.append(avatar(member), info);
    button.addEventListener('click', () => open(member.id));
    return button;
  }

  function section(title, className, cards) {
    const block = element('section', `family-section ${className}`);
    const list = element('div', 'family-cards');
    list.append(...cards);
    block.append(element('h3', '', title), list);
    return block;
  }

  function button(label, className, callback) {
    const control = element('button', className, label);
    control.type = 'button';
    control.addEventListener('click', callback);
    return control;
  }

  container.replaceChildren();
  if (!members.length) {
    container.append(element('p', 'empty-list', 'Add a family member to get started.'));
    return;
  }

  if (!person) {
    const families = startingFamilies(members, relationships).map(({ couple, descendants }) => {
      const group = element('div', 'family-group');
      group.append(...couple.map(member => card(member)));
      group.append(element('small', 'family-count', descendants ? count(descendants, 'descendant', 'descendants') : 'No descendants added'));
      return group;
    });
    const heading = element('h2', 'family-title', 'Where the family begins');
    heading.tabIndex = -1;
    container.append(heading, element('p', 'family-hint', 'Choose anyone to see their family, or search for a name above.'));
    const list = element('div', 'family-groups');
    list.append(...families);
    container.append(list);
    return;
  }

  const family = familyOf(members, relationships, person.id);
  const trail = element('nav', 'family-trail');
  trail.setAttribute('aria-label', 'Family line');
  trail.append(button('⌂ Start', 'text-button', () => open(null)));
  for (const ancestor of family.lineage) {
    const crumb = button(ancestor.name, 'text-button', () => open(ancestor.id));
    if (ancestor.id === person.id) crumb.setAttribute('aria-current', 'page');
    trail.append(element('span', '', '›'), crumb);
  }
  container.append(trail);

  if (family.parents.length) {
    container.append(section('Parents', 'family-parents', family.parents.map(({ member, adopted }) =>
      card(member, [adopted && 'Adoptive parent']))));
  }

  const couple = element('div', 'family-couple');
  const focus = element('article', `family-focus ${person.vital_status === 'deceased' ? 'deceased' : person.gender || ''}`);
  const heading = element('h2', 'family-title', person.name);
  heading.tabIndex = -1;
  const summary = element('div', 'family-focus-info');
  summary.append(heading);
  for (const fact of [lifeDates(person, dateText), person.location]) if (fact) summary.append(element('p', '', fact));
  const top = element('div', 'family-focus-top');
  top.append(avatar(person, true), summary);
  if (person.gothram) {
    const gothram = element('dl', 'family-gothram');
    gothram.append(element('dt', '', 'Gothram'), element('dd', '', person.gothram));
    top.append(gothram);
  }
  const reach = element('div', 'family-tool-group');
  if (person.contact_number) {
    const call = element('a', '', 'Call');
    call.href = `tel:${person.contact_number.replace(/[^0-9+]/g, '')}`;
    // WhatsApp links only work with the country code.
    if (person.contact_number.trim().startsWith('+')) {
      const chat = element('a', '', 'WhatsApp');
      chat.href = `https://wa.me/${person.contact_number.replace(/\D/g, '')}`;
      chat.target = '_blank';
      chat.rel = 'noopener noreferrer';
      const menu = element('details', 'contact-menu');
      const options = element('div', 'add-options');
      options.append(call, chat);
      options.addEventListener('click', () => { menu.open = false; });
      menu.append(element('summary', 'button secondary', 'Contact ▾'), options);
      reach.append(menu);
    } else {
      call.className = 'button secondary';
      reach.append(call);
    }
  }
  reach.append(button('All details', 'button secondary', actions.details));
  const tools = element('div', 'family-tools');
  tools.append(reach);
  if (signedIn) {
    const manage = element('div', 'family-tool-group family-manage');
    manage.append(
      button('Edit', 'button secondary', () => actions.edit(person)),
      button('Link existing', 'button secondary', actions.connect),
      button('+ Add relative', 'button primary', () => actions.add(person))
    );
    tools.append(manage);
  }
  focus.append(top, tools);
  couple.append(focus);
  if (family.spouses.length) {
    couple.append(section('Married to', 'family-spouses', family.spouses.map(({ member, marriageDate }) =>
      card(member, [marriageDate && `Married ${dateText(marriageDate)}`]))));
  }
  container.append(couple);

  if (family.siblings.length > 1) {
    container.append(section('Brothers and sisters, eldest first', 'family-siblings', family.siblings.map(member => {
      const sibling = card(member, [], member.id === person.id ? 'current' : '');
      if (member.id === person.id) sibling.setAttribute('aria-current', 'true');
      return sibling;
    })));
  }

  if (family.children.length) {
    const cards = family.children.map(({ member, otherParents, adopted }) => {
      const next = familyOf(members, relationships, member.id);
      return card(member, [
        adopted && 'Adopted',
        family.spouses.length > 1 && otherParents.length && `With ${names(otherParents)}`,
        next.spouses.length && `♥ ${names(next.spouses.map(spouse => spouse.member))}`,
        next.children.length && `${count(next.children.length, 'child', 'children')}: ${names(next.children.map(child => child.member))}`
      ]);
    });
    container.append(section(`${count(cards.length, 'Child', 'Children')}, eldest first`, 'family-children', cards));
  }
}
