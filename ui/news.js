// "What is new" at the top of the popup: files, grades and deadlines that were
// added since the last visit (lib/news.js). One card, gone once it was seen.
(function (MH) {
  'use strict';
  const { h, icon, send } = MH;
  const when = (ts) => MH.dateTime(ts, new Date(ts).toDateString() === new Date().toDateString() ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'numeric' });
  const due = (ts) => MH.dateTime(ts, { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

  // page: what the open tab is. { site, dash: is it Moodle's dashboard, cfg() }
  async function mountNews(root, page) {
    const { checkNews } = await getSettings();
    if (!checkNews) return root.replaceChildren();
    let note = '', timer = null;
    const draw = async () => {
      const news = await MH.news.current(page.site);
      if (!news || (!news.count && !page.dash)) return root.replaceChildren();
      root.replaceChildren(card(news));
    };
    const get = async (list) => {
      const r = await send({ type: 'mh-course-start', courses: list.map((c) => ({ courseName: c.name, courseId: c.id, courseUrl: c.url, only: [...c.fresh, ...c.changed].map((i) => i.id) })) });
      note = r.ok ? '' : MH.errText(r.error);
      draw();
    };
    const files = (c) => c.fresh.length + c.changed.length;

    function course(c) {
      const line = (key, list) => list.length > 0 && h('p', { class: 'news-what', title: list.map((i) => i.name).join('\n') }, h('span', { class: 'mut' }, t(key, { n: list.length })), ' ', h('span', { dir: 'auto' }, list.map((i) => i.name).join(', ')));
      return h('li', {}, h('div', { class: 'news-txt' }, h('strong', { dir: 'auto' }, c.name), line('news.fresh', c.fresh), line('news.changed', c.changed),
        c.grades.map((g) => h('p', {}, t(g.again ? 'news.grade.again' : 'news.grade', { name: g.name, grade: g.grade })))),
      files(c) > 0 && h('button', { class: 'btn small', title: t('news.get'), 'aria-label': `${t('news.get')}: ${c.name}`, onclick: (e) => { e.currentTarget.disabled = true; get([c]); } }, icon('down')));
    }
    function card(news) {
      const again = h('button', { class: 'btn icon', title: t('news.check'), 'aria-label': t('news.check'), onclick: async () => {
        again.disabled = true;
        const r = await send({ type: 'mh-news-check', url: page.site, cfg: await page.cfg(), now: true });
        note = r.ok ? t('news.checking') : '';
        draw();
        clearTimeout(timer); timer = setTimeout(() => { note = ''; draw(); }, 60000);
      } }, icon('refresh'));
      const some = news.courses.filter(files);
      return h('div', { class: 'news' },
        h('div', { class: 'news-top' }, h('h2', {}, t(news.count ? 'news.title' : news.watched ? 'news.none' : 'news.nocourses')), h('span', { class: 'mut num' }, news.at ? when(news.at) : ''), page.dash && again),
        note && h('p', { class: 'mut', role: 'status' }, note),
        news.count > 0 && h('ul', {}, news.courses.map(course), news.deadlines.map((d) => h('li', {}, h('div', { class: 'news-txt' }, h('p', {}, t('news.deadline', { name: d.title, date: due(d.due) })), d.course && h('p', { class: 'mut', dir: 'auto' }, d.course))))),
        news.count > 0 && h('div', { class: 'news-end' }, some.length > 1 && h('button', { class: 'btn small', onclick: (e) => { e.currentTarget.disabled = true; get(some); } }, icon('down'), t('news.all')),
          h('button', { class: 'btn small quiet', onclick: () => send({ type: 'mh-news-seen', site: page.site }) }, t('news.seen'))));
    }
    await draw();
    chrome.storage.onChanged.addListener((c, area) => {
      if (area !== 'local' || !Object.keys(c).some((k) => k.startsWith(MH.news.NAME) || k.startsWith('seen_'))) return;
      if (Object.keys(c).some((k) => k.startsWith(MH.news.NAME))) note = '';
      draw();
    });
  }
  Object.assign(MH, { mountNews });
})(self.MH = self.MH || {});
