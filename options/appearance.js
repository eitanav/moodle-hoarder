// Settings, section "appearance": whose colours the extension wears.
(function (MH) {
  'use strict';
  const { h, campus } = MH;
  const name = (p) => t(`look.${p}`);

  // Every Moodle the user has or had: the one in the settings, the last one
  // open, and whatever already has a palette of its own.
  const sites = (settings) => [...new Set([campus.origin, campus.originOf(settings.moodleUrl), ...Object.keys(settings.campusSites)].filter(Boolean))];

  function draw(el, { set, row, settings }) {
    const box = h('div');
    el.querySelector('#s-theme-n')?.closest('.set').after(row({ key: 'campusAuto' }), box);
    const now = campus.resolve(campus.origin, settings), auto = settings.campusAuto;

    const cards = h('div', { class: 'palettes', role: 'radiogroup', 'aria-labelledby': 'look-campus' }, campus.PALETTES.map((p) => h('label', { class: 'palette', data: { campus: p } },
      h('input', { type: 'radio', name: 'campus', value: p, checked: p === now, onchange: async () => { await updateSetting('campusTheme', p); await set('campusAuto', false); } }),
      h('span', { class: 'swatch', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('span', { class: 'who' }, name(p), ['bgu', 'tau'].includes(p) ? h('span', { class: 'tag warn' }, t('look.proposal')) : null))));
    const list = auto ? sites(settings) : [];
    const pick = (site) => {
      const own = settings.campusSites[site] || '';
      return h('select', { class: 'field', 'aria-label': `${t('look.site.palette')}: ${site}`, onchange: (e) => {
        const { [site]: _, ...rest } = settings.campusSites;
        set('campusSites', e.target.value ? { ...rest, [site]: e.target.value } : rest);
      } }, h('option', { value: '', selected: !own }, t('look.site.auto', { name: name(campus.known(site) || 'boost') })), campus.PALETTES.map((p) => h('option', { value: p, selected: p === own }, name(p))));
    };
    box.replaceChildren(
      h('div', { class: 'set' }, h('div', { class: 'about' }, h('span', { class: 'name', id: 'look-campus' }, t('look.campus')), h('p', {}, t(auto ? 'look.campus.auto' : 'look.campus.own'))), cards, h('p', { class: 'wide' }, t('look.proposal.note'))),
      list.length ? h('div', { class: 'set' }, h('div', { class: 'about' }, h('span', { class: 'name' }, t('look.sites')), h('p', {}, t('look.sites.hint'))),
        h('table', { class: 'sites' }, h('thead', {}, h('tr', {}, h('th', {}, t('look.site')), h('th', {}, t('look.site.palette')))),
          h('tbody', {}, list.map((site) => h('tr', {}, h('td', {}, h('span', { dir: 'ltr' }, site.replace(/^https:\/\//, '')), site === campus.origin ? h('span', { class: 'tag ok' }, t('look.site.now')) : null), h('td', {}, pick(site))))))) : '');
  }
  (MH.optionExtras = MH.optionExtras || {}).look = [draw];
})(self.MH = self.MH || {});
