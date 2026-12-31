// Settings, section "Moodle": which Moodle the extension works with.
(function (MH) {
  'use strict';
  const { h } = MH, S = MH.site;
  let said = null; // { text, bad }: survives the redraw after a change

  async function draw(el, { redraw }) {
    const box = h('div', { class: 'set' });
    el.querySelector('h2').after(box);
    const now = S.baseOf((await getSettings()).moodleUrl), known = S.LIST.some((x) => x.url === now), allowed = await S.hasAccess(now);
    const pick = h('select', { class: 'field', id: 's-moodleUrl', style: 'width:min(100%,300px)', onchange: () => { say(); sync(); } },
      S.LIST.map((x) => h('option', { value: x.url, selected: x.url === now }, x.tested ? t(`site.name.${x.id}`) : t('site.option.untested', { name: t(`site.name.${x.id}`) }))),
      !known && h('option', { value: now, selected: true }, S.label(now)),
      h('option', { value: '' }, t('site.other')));
    const text = h('input', { class: 'field', id: 's-moodleText', type: 'text', style: 'width:min(100%,360px)', dir: 'ltr', placeholder: 'moodle.example.ac.il', 'aria-label': t('site.other.label'), autocomplete: 'off', spellcheck: 'false' });
    const status = h('p', { class: 'wide', role: 'status' });
    const say = (s = null) => { said = s; status.replaceChildren(s ? h('span', { class: s.bad ? 'tag bad' : 'tag ok', style: 'white-space:normal;padding:4px 10px' }, s.text) : ''); };
    const go = h('button', { class: 'btn primary', onclick: async () => {
      const { url, error } = pick.value ? { url: pick.value } : S.parse(text.value);
      if (error) { say({ text: MH.siteError(error), bad: true }); return text.focus(); }
      go.disabled = true;
      const r = await MH.connectSite(url);
      if (!r.ok) { go.disabled = false; return say({ text: MH.siteError(r.error), bad: true }); }
      said = { text: t('site.done', { name: MH.siteName(r.url) }) };
      redraw();
    } }, t('site.use'));
    const line = () => h('div', { style: 'display:flex;flex-wrap:wrap;gap:8px' }), choice = line(), typed = line();
    choice.append(pick); typed.append(text);
    const other = h('div', { class: 'wide', hidden: true }, typed, h('p', {}, t('site.other.hint')));
    function sync() {
      other.hidden = !!pick.value;
      go.hidden = pick.value === now && allowed;
      (pick.value ? choice : typed).append(go); // after what it acts on
      if (!pick.value) text.focus();
    }
    text.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
    box.append(h('div', { class: 'about' }, h('label', { class: 'name', for: 's-moodleUrl' }, t('site.setting')), h('p', {}, t('site.setting.hint'))),
      choice, other, status);
    if (!allowed) say({ text: t('err.permission'), bad: true });
    else if (said) say(said);
    else if (!S.LIST.some((x) => x.url === now && x.tested)) status.textContent = t('site.untested');
    sync();
  }
  (MH.optionExtras = MH.optionExtras || {}).moodle = [draw];
})(self.MH = self.MH || {});
