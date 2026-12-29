// Development version only: updates and Zoom diagnostics in the options page.
self.drawDevSections = () => {
  const { h } = MH;
  const status = h('span', { class: 'mut', role: 'status' });
  const url = h('input', { class: 'field', type: 'url', dir: 'ltr', placeholder: 'https://….zoom.us/rec/share/…', 'aria-label': t('dev.research') });
  const note = h('span', { class: 'mut', role: 'status' });
  document.getElementById('about').before(h('section', { id: 'dev' }, h('h2', {}, t('opt.dev')), row({ key: 'checkUpdates' }),
    h('div', { class: 'set' }, h('button', { class: 'btn', onclick: async () => {
      status.textContent = '…';
      try { const r = await MH.updates.check(true); if (r.newer) status.replaceChildren(MH.updates.banner(r.latest)); else status.textContent = t('dev.update.latest'); } catch (e) { status.textContent = t('dev.update.failed', { error: e.message }); }
    } }, t('dev.check')), status),
    h('div', { class: 'set' }, h('div', { class: 'about' }, h('span', { class: 'name' }, t('dev.research')), h('p', {}, t('dev.research.hint')), note), url,
      h('button', { class: 'btn', onclick: async () => {
        if (!/^https:\/\/([\w-]+\.)*zoom\.us\/rec\//.test(url.value.trim())) return url.focus();
        await MH.send({ type: 'mh-deep-research', shareUrl: url.value.trim() });
        note.textContent = t('dev.research.started');
      } }, t('dev.research.go')))));
};
if (document.getElementById('about')) self.drawDevSections();
