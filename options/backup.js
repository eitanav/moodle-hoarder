// Settings, "storage": the backup of the study page (lib/backup.js).
(function (MH) {
  'use strict';
  const { h, icon, formatSize } = MH;
  const amounts = (counts) => [['bk.transcripts', counts.transcripts], ['bk.docs', counts.docs], ['bk.notes', counts.notes], ['bk.cards', counts.cards]].filter(([, n]) => n).map(([key, n]) => t(key, { n })).join(', ');
  const reason = (e) => (/^backup-/.test(e.code || '') ? t(`err.${e.code}`) : t(e.name === 'QuotaExceededError' ? 'bk.err.space' : 'bk.err.other'));

  function draw(el) {
    const status = h('p', { class: 'bk-status', role: 'status' });
    const say = (text, bad) => { status.textContent = text; status.classList.toggle('bad', !!bad); };
    // While one of them works, neither can start again.
    const during = async (key, fn) => {
      const all = [make, back]; all.forEach((b) => { b.disabled = true; }); say(t(key));
      try { await fn(); } catch (e) { console.warn('[MH] backup:', e.message); say(reason(e), true); } finally { all.forEach((b) => { b.disabled = false; }); }
    };
    const make = h('button', { class: 'btn', id: 'bk-make', onclick: () => during('bk.making', async () => {
      const { blob, counts } = await MH.backup.create({ version: chrome.runtime.getManifest().version });
      if (!Object.values(counts).some(Boolean)) return say(t('bk.nothing'));
      const a = h('a', { href: URL.createObjectURL(blob), download: `moodle-hoarder-backup_${MH.isoDate()}.zip` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      say(t('bk.made', { what: amounts(counts), size: formatSize(blob.size) }));
    }) }, icon('down'), t('bk.make'));
    const file = h('input', { type: 'file', accept: '.zip,application/zip', hidden: true, id: 'bk-file', onchange: () => {
      const f = file.files[0];
      if (f) during('bk.reading', async () => {
        const data = await MH.backup.read(f);
        const inside = amounts(Object.fromEntries(MH.backup.STORES.map((s) => [s, data.rows[s].length])));
        if (!inside) return say(t('bk.nothing.inside'), true);
        if (!(await MH.ask(t('bk.confirm', { date: MH.dateTime(data.at), what: inside }), { yes: t('bk.restore') }))) return say('');
        say(t('bk.restoring'));
        const out = await MH.backup.restore(data), sum = (k) => Object.values(out).reduce((n, x) => n + x[k], 0);
        const added = amounts(Object.fromEntries(Object.entries(out).map(([s, x]) => [s, x.added])));
        say([added ? t('bk.done', { what: added }) : t('bk.done.none'), sum('changed') ? t('bk.done.changed', { n: sum('changed') }) : '', data.bad ? t('bk.done.bad', { n: data.bad }) : ''].filter(Boolean).join(' '));
      });
      file.value = '';
    } });
    const back = h('button', { class: 'btn', id: 'bk-back', onclick: () => file.click() }, icon('upload'), t('bk.restore'));
    const about = [h('p', {}, t('bk.hint')), h('p', {}, t('bk.without'))];
    // personal:start
    about.push(h('p', {}, t('bk.personal')));
    // personal:end
    el.append(h('div', { class: 'set' }, h('div', { class: 'about' }, h('span', { class: 'name' }, t('bk.title')), about, status), h('div', { class: 'bk-acts' }, make, back, file)));
  }
  MH.optionExtras = MH.optionExtras || {};
  (MH.optionExtras.storage = MH.optionExtras.storage || []).push(draw);
})(self.MH = self.MH || {});
