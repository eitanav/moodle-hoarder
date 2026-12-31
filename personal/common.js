// Shared by the tabs of the personal area: names of semesters and days, the
// one form for editing a row, and the calendar file with its preview.
(function (MH) {
  'use strict';
  const { h, icon, vault, days: D, grades: G, timetable: T } = MH;

  const BLANK = {
    rules: { rule: 'last', degrees: [], target: '', scope: 'all' },
    scenarios: { list: [], current: '' },
    terms: { map: {}, alarm: 0, examAlarm: 0, current: '' },
    log: { events: {} },
  };
  const read = (data, id) => ({ ...structuredClone(BLANK[id]), ...data.meta.find((x) => x.id === id) });
  const metaOf = (data, id) => vault.meta(data, id, BLANK[id]);
  // `change('courses', (rows, data) => ...)`: one transaction, meta included.
  const change = (store, fn) => vault.edit(store === 'meta' ? ['meta'] : [store, 'meta'], (data) => fn(data[store], data)).catch((e) => { MH.toast(t('me.error', { msg: e?.message || '' }), { bad: true }); throw e; });

  // ----- Words -----
  const HE = () => document.documentElement.lang !== 'en';
  const yearText = (y) => { if (!y) return t('me.year.none'); const n = G.yearRank(y); return !HE() && /^תש/.test(y) ? `${n - 1}/${String(n).slice(2)}` : y; };
  const termName = (x) => (x ? t({ א: 'me.term.1', ב: 'me.term.2', קיץ: 'me.term.3', שנתי: 'me.term.4' }[x]) : '');
  const termText = ({ year, term }) => [year && yearText(year), termName(term)].filter(Boolean).join(', ') || t('me.year.none');
  const format = (day, opts) => new Date(`${day}T12:00:00Z`).toLocaleDateString(HE() ? 'he-IL' : 'en-GB', { timeZone: 'UTC', ...opts });
  const dayText = (day) => (D.valid(day) ? format(day, { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' }) : t('me.nodate'));
  const weekday = (i, long = true) => format(D.add('2027-01-03', i), { weekday: long ? 'long' : 'short' });
  const sittingText = (s) => (s ? (s === 'מיוחד' ? t('me.sitting.special') : t('me.sitting', { x: HE() ? `${s}׳` : { א: 'A', ב: 'B', ג: 'C' }[s] || s })) : '');
  const hours = (from, to) => h('span', { class: 'num', dir: 'ltr' }, [from, to].filter(Boolean).join('–')); // an hour range reads left to right in Hebrew too
  const today = () => D.of(Date.now());

  function download(name, text, type) {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  const heading = (title, text, ...actions) => h('div', { class: 'heading' }, h('div', {}, h('h1', { dir: 'auto' }, title), text && h('p', { class: 'mut' }, text)), actions.length ? h('div', { class: 'acts' }, actions) : null);
  const empty = (title, text, ...actions) => h('div', { class: 'empty' }, h('h2', {}, title), h('p', { class: 'mut' }, text), h('div', { class: 'acts' }, actions));
  const button = (label, onclick, cls = '', ic) => h('button', { class: `btn ${cls}`, type: 'button', onclick }, ic && icon(ic), h('span', { class: 'lbl' }, label));
  const iconButton = (label, ic, onclick, more = {}) => h('button', { class: 'btn icon small', type: 'button', title: label, 'aria-label': label, onclick, ...more }, icon(ic));

  // ----- A form for one row -----
  // fields: [{ k, label, type: 'text' | 'date' | 'time' | 'select', options?, value, need?, wide?, check?(value) -> error text }]
  // Enter saves, Escape leaves.
  function form({ title, fields, save, cancel, remove }) {
    const inputs = {};
    const el = h('form', { class: 'me-form card', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      let bad = null;
      const out = {};
      for (const f of fields) {
        const input = inputs[f.k], value = input.type === 'checkbox' ? input.checked : MH.tableReader.clean(input.value), error = f.need && !value ? t('me.form.need') : f.check?.(value) || '';
        out[f.k] = value;
        input.setAttribute('aria-invalid', String(!!error));
        input.closest('label').querySelector('.err').textContent = error;
        if (error) bad = bad || input;
      }
      if (bad) return bad.focus();
      const twist = await save(out);
      if (typeof twist === 'string') el.querySelector('.me-form-error').textContent = twist;
    }, onkeydown: (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      if (e.key === 'Enter' && e.target.matches('select, [type="checkbox"]')) { e.preventDefault(); el.requestSubmit(); } // the browser does this only for text
    } },
    title && h('h2', {}, title),
    h('div', { class: 'me-fields' }, fields.map((f) => {
      inputs[f.k] = f.type === 'select' ? h('select', { class: 'field' }, f.options.map(([value, text]) => h('option', { value, selected: value === (f.value ?? '') }, text)))
        : f.type === 'check' ? h('input', { type: 'checkbox', checked: !!f.value }) : h('input', { class: `field${f.type && f.type !== 'text' ? ' num' : ''}`, type: f.type || 'text', value: String(f.value ?? ''), dir: f.type ? null : 'auto', inputmode: f.number ? 'decimal' : null, autocomplete: 'off', list: f.list });
      inputs[f.k].dataset.f = f.k;
      return h('label', { class: `${f.wide ? 'wide' : ''}${f.type === 'check' ? ' tick' : ''}` }, h('span', {}, f.label), inputs[f.k], h('span', { class: 'err', role: 'alert' }));
    })),
    h('p', { class: 'me-form-error', role: 'alert' }),
    h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'submit' }, t('me.save')), button(t('look.cancel'), cancel), remove && button(t('me.delete'), remove, 'quiet', 'trash')));
    setTimeout(() => { if (el.isConnected && !el.contains(document.activeElement)) inputs[fields[0].k].focus(); });
    return el;
  }
  const checkDate = (v) => (v && !D.valid(v) ? t('me.form.date') : '');

  // ----- The calendar file -----
  // What will be written, before it is written. The numbers of the entries go
  // up only when the file is really saved.
  function calendar({ data, prefix, events, name, file, close, redraw }) {
    const plan = T.against(read(data, 'log').events, events, prefix), count = (s) => plan.list.filter((e) => e.state === s).length;
    const word = { new: ['me.cal.new', 'new'], changed: ['me.cal.changed', 'warn'], cancelled: ['me.cal.cancelled', 'bad'], same: ['me.cal.same', ''] };
    const line = (e) => h('li', {}, h('span', { class: `tag ${word[e.state][1]}` }, t(word[e.state][0])), h('span', { class: 'me-cal-t', dir: 'auto' }, e.summary),
      h('span', { class: 'mut' }, e.until && e.until > e.date ? [weekday(D.weekday(e.date)), ' ', hours(e.from, e.to), ' ', t('me.cal.weeks', { from: dayText(e.date), to: dayText(e.until) }), e.except.length ? ` ${t('me.cal.except', { n: e.except.length })}` : '', e.moves.length ? ` ${t('me.cal.moves', { n: e.moves.length })}` : ''] : [dayText(e.date), ' ', e.from ? hours(e.from, e.to) : t('me.cal.allday')], e.place ? [' · ', h('span', { dir: 'auto' }, e.place)] : ''));
    const go = button(t('me.cal.save'), async () => {
      go.disabled = true;
      // Numbered again inside the transaction: another tab may have saved too.
      const list = await vault.edit(['meta'], (d) => { const log = vault.meta(d, 'log', BLANK.log), made = T.against(log.events, events, prefix); log.events = made.log; return made.list; });
      download(`${MH.sanitizeFilename(file)}.ics`, T.write(list, { name }), 'text/calendar');
      MH.toast(t('me.cal.saved'));
      close(); redraw();
    }, 'primary', 'down');
    const box = h('section', { class: 'me-cal card', id: 'calendar', 'aria-label': t('me.cal.title') }, h('div', { class: 'me-top' }, h('h2', {}, t('me.cal.title')), iconButton(t('look.close'), 'x', () => { close(); redraw(); })),
      !plan.list.length ? h('p', {}, t('me.cal.none')) : [
        h('p', {}, t('me.cal.sum', { new: count('new'), changed: count('changed'), cancelled: count('cancelled'), same: count('same') })),
        h('ul', { class: 'me-cal-list' }, plan.list.map(line)),
        h('details', {}, h('summary', {}, t('me.cal.how')), h('p', { class: 'mut' }, t('me.cal.how.text'))),
        h('div', { class: 'acts' }, go)]);
    return box;
  }

  MH.me = { read, metaOf, change, yearText, termName, termText, dayText, weekday, sittingText, hours, today, format, download, heading, empty, button, iconButton, form, checkDate, calendar };
  MH.personalTabs = [];
})(self.MH = self.MH || {});
