export function graphNode(member, position, selectedId, dark = false) {
  const selected = member.id === selectedId;
  const deceased = member.vital_status === 'deceased';
  const genders = {
    male: { background: '#e5f1fb', border: '#8bb8d7' },
    female: { background: '#e7f2e7', border: '#9abf9e' }
  };
  const gender = genders[member.gender];
  const darkGenders = {
    male: { background: '#29475d', border: '#78acce' },
    female: { background: '#314b39', border: '#87b78e' }
  };
  const background = dark ? (deceased ? '#42494b' : darkGenders[member.gender]?.background || '#29352f') : (deceased ? '#e8e9eb' : gender?.background || '#ffffff');
  const border = selected ? (dark ? '#a3e4b7' : '#385b48') : dark ? (deceased ? '#abb2b2' : darkGenders[member.gender]?.border || '#798b80') : deceased ? '#a4a8ae' : gender?.border || '#dce5dc';
  const name = member.name.length > 35 ? `${member.name.slice(0, 32)}...` : member.name;
  return {
    id: member.id,
    label: name,
    ...position,
    ...(member.has_photo ? {
      margin: { top: 16, bottom: 16, left: 54, right: 20 },
      widthConstraint: { maximum: 126 }
    } : {}),
    color: { background, border, highlight: { background, border } },
    font: { color: dark ? '#f0f7f1' : '#263c30', size: 14, face: 'Arial', bold: true },
    borderWidth: selected ? 3.5 : 1.5,
    borderWidthSelected: selected ? 3.5 : 1.5
  };
}
