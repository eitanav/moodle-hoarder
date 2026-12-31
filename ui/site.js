// Adding a Moodle from a click (popup and settings), and the buttons that bring
// a stopped download back.
(function (MH) {
  'use strict';
  const { h, icon, send } = MH, S = MH.site;

  // Call it straight from the click: Chrome asks for a permission only then.
  // The popup may be closed while it asks, so bg/site.js knows what was wanted
  // and finishes by itself.
  async function connectSite(url, { seen = false } = {}) {
    const wanted = chrome.storage.session.set({ mhSiteWanted: { url, seen, at: Date.now() } });
    const ok = await chrome.permissions.request({ origins: [S.pattern(url)] }).catch(() => false);
    await wanted;
    if (!ok) { await chrome.storage.session.remove('mhSiteWanted'); return { ok: false, error: 'refused' }; }
    return send({ type: 'mh-site-set', url, seen });
  }
  const siteError = (code) => t({ empty: 'site.err.address', address: 'site.err.address', domain: 'site.err.domain', 'not-moodle': 'site.err.not', unreachable: 'site.err.away', refused: 'site.err.refused' }[code] || 'site.err.away');
  const siteName = (url) => { const known = S.LIST.find((x) => x.url === S.baseOf(url)); return known ? t(`site.name.${known.id}`) : S.label(url); };

  // The popup, on a page of a Moodle it does not know.
  function offerSite(url, { show, message, done }) {
    const site = S.parse(url);
    if (site.error) { message(t('site.offer.title'), siteError(site.error)); return true; }
    const say = h('p', { class: 'tag bad', role: 'alert', hidden: true, style: 'white-space:normal;margin-bottom:8px;padding:4px 10px' });
    const go = h('button', { class: 'btn primary', onclick: async () => {
      go.disabled = true; say.hidden = true;
      const r = await connectSite(site.url, { seen: true });
      if (r.ok) return done();
      go.disabled = false; say.hidden = false; say.textContent = siteError(r.error);
    } }, icon('check'), h('span', { class: 'lbl' }, t('site.offer.go')));
    const tested = S.LIST.some((x) => x.url === site.url && x.tested);
    show(h('div', { class: 'empty' }, h('h2', {}, t('site.offer.title')), h('p', {}, t('site.offer.text', { host: S.label(site.url) })), !tested && h('p', {}, t('site.untested'))), [say, h('div', { class: 'row' }, go)]);
    return true;
  }

  // Next to "continue" on a download that stopped.
  function jobHelp(j, resume) {
    if (j.state !== 'error' || !j.site) return null;
    if (j.message === 'auth') return h('a', { class: 'btn small', href: `${j.site}/my/`, target: '_blank' }, t('job.login'));
    if (j.message === 'permission') return h('button', { class: 'btn small', onclick: async () => { if (await chrome.permissions.request({ origins: [S.pattern(j.site)] }).catch(() => false)) resume(); } }, t('job.allow'));
    return null;
  }

  Object.assign(MH, { connectSite, siteError, siteName, offerSite, jobHelp });
})(self.MH = self.MH || {});
