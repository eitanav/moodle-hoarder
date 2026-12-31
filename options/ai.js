// Settings: the local assistant. Leads somebody who never heard of a language
// model from nothing to a working one: install, allow, download, test.
(function (MH) {
  'use strict';
  const { h, icon, formatSize } = MH;
  const SITE = 'https://ollama.com/download';
  const SPEED = 'mhAiSpeed'; // { model, in, out }, also used by the study page
  const KNOWN = [
    { name: 'gemma3:4b', size: 3.3e9, text: 'main' },
    { name: 'gemma3:1b', size: 8.2e8, text: 'light' },
    { name: 'embeddinggemma', size: 6.2e8, text: 'embed', embed: true },
  ];
  const HOUR_AND_A_HALF = 52000; // characters of Hebrew speech
  const SAMPLE = 'הכליה מנקה את הדם בשלושה תהליכים. בסינון, הלחץ של הדם בנימי הפקעית דוחף מים ומומסים קטנים דרך קרום הסינון אל הצינורית. חלבונים גדולים ותאי דם לא עוברים, ולכן חלבון בשתן הוא סימן לפגיעה בפקעית. קצב הסינון אצל מבוגר בריא הוא בערך מאה עשרים וחמישה מיליליטר לדקה, שהם מאה ושמונים ליטר ביום. בספיגה החוזרת, מים, גלוקוז, נתרן וחומצות אמינו חוזרים מהצינורית אל הדם. באבובית הקריבה נספגים בערך שני שלישים מהמים ומהנתרן וכל הגלוקוז. כשרמת הגלוקוז בדם גבוהה מאוד הנשאים רוויים, והגלוקוז מופיע בשתן. בהפרשה, חומרים כמו יוני מימן ואשלגן עוברים מהדם אל הצינורית באופן פעיל. בסוף היום נשאר בערך ליטר וחצי של שתן, כלומר יותר מתשעים ותשעה אחוז ממה שסונן חזר אל הדם. הורמון נוגד השתנה פותח תעלות מים בצינור המאסף, ואז השתן מרוכז יותר.';

  // Kept outside the drawing: changing the language redraws the whole page, and
  // a download must not notice.
  const pulls = new Map(); // model name -> { ctl, done, total, status, since, error }
  let state = null, test = null, refused = false, tools = null, body = null, polling = 0;

  const enabled = () => tools.settings.aiEnabled;
  const errText = (code) => reasonText(document.documentElement.lang, code);
  const installed = (name) => state?.models?.find((m) => m.name === name);
  const pulling = () => [...pulls.values()].some((p) => p.ctl);

  async function refresh() {
    try {
      await MH.ai.prepare(tools.settings);
      state = await MH.ai.status();
    } catch (e) { state = { state: 'no-server', models: [], error: e.code }; }
    draw();
  }
  // Ollama is installed and opened outside the browser, so look by ourselves.
  function poll() {
    clearInterval(polling);
    polling = setInterval(() => {
      if (!body?.isConnected || !enabled()) return clearInterval(polling);
      if (!document.hidden && ['no-server', 'blocked', 'no-permission'].includes(state?.state)) refresh();
    }, 4000);
  }

  // ----- Downloading -----
  async function get(names) {
    const queue = names.filter((n) => !installed(n) && !pulls.get(n)?.ctl);
    for (const n of queue) pulls.set(n, { ctl: new AbortController(), done: 0, total: 0, status: 'wait', since: 0 });
    draw();
    for (const n of queue) {
      const p = pulls.get(n);
      if (p.ctl.signal.aborted) continue;
      p.status = 'start';
      try {
        await MH.ai.pull(n, (x) => {
          if (!p.since && x.done) { p.since = Date.now(); p.first = x.done; }
          Object.assign(p, { done: x.done, total: x.total, status: x.total && x.done < x.total ? 'load' : /verif|writ/.test(x.status) ? 'check' : p.status });
          patch(n);
        }, p.ctl.signal);
        pulls.delete(n);
      } catch (e) { stopped(p, e.code || 'ai-server'); if (e.code !== 'cancelled') { for (const x of queue) if (pulls.get(x)?.status === 'wait') stopped(pulls.get(x), 'cancelled'); await refresh(); return; } }
      await refresh();
    }
  }
  function stopped(p, code) { p.ctl = null; p.error = code; }
  addEventListener('beforeunload', (e) => { if (pulling()) e.preventDefault(); });

  function progressText(p) {
    if (p.status === 'wait' || p.status === 'start' || p.status === 'check' || !p.total) return t({ wait: 'opt.ai.pull.wait', check: 'opt.ai.pull.check' }[p.status] || 'opt.ai.pull.start');
    const speed = (p.done - p.first) / Math.max(1, (Date.now() - p.since) / 1000);
    const left = speed > 0 && Date.now() - p.since > 5000 ? Math.ceil((p.total - p.done) / speed / 60) : 0;
    return [t('opt.ai.pull.of', { done: formatSize(p.done), total: formatSize(p.total) }), left && left < 600 && t('opt.ai.pull.left.m', { n: left })].filter(Boolean).join(' · ');
  }
  // In place: redrawing several times a second would move the stop button
  // away under the pointer.
  function patch(name) {
    const el = body?.querySelector(`[data-model="${CSS.escape(name)}"]`), p = pulls.get(name);
    if (!el || !p) return;
    const text = el.querySelector('.ai-pull'), bar = el.querySelector('.bar');
    if (!text || !bar) return draw();
    text.textContent = progressText(p);
    const part = p.total ? p.done / p.total : 0;
    bar.classList.toggle('wait', !part && p.status !== 'wait');
    bar.firstChild.style.width = part ? `${part * 100}%` : '';
    bar.setAttribute('aria-valuenow', String(Math.round(part * 100)));
  }

  // ----- Drawing -----
  const step = (key, how, ...kids) => h('li', { class: `ai-step ${how}` }, h('span', { class: 'ai-mark', 'aria-hidden': 'true' }, how === 'done' ? icon('check') : null), h('div', {}, h('h3', {}, t(key)), kids));
  const p = (key, vars) => h('p', {}, t(key, vars));
  const btn = (key, onclick, props = {}) => h('button', { ...props, class: `btn ${props.class || ''}`, onclick }, t(key));

  function drawInstall() {
    const s = state.state, link = h('a', { class: `btn ${s === 'no-server' ? 'primary' : ''}`, href: SITE, target: '_blank' }, icon('open'), t('opt.ai.step.install.open'));
    if (['ready', 'no-model'].includes(s)) return step('opt.ai.step.install', 'done', p('opt.ai.step.install.ok', { version: state.version || '' }));
    if (s === 'blocked') return step('opt.ai.step.install', 'now', h('p', { class: 'ai-bad' }, t('opt.ai.blocked')), h('div', { class: 'ai-acts' }, btn('opt.ai.check', refresh)));
    return step('opt.ai.step.install', 'now', p('opt.ai.step.install.text'), s === 'no-server' && h('p', { class: 'ai-bad' }, t('opt.ai.step.install.off')),
      h('div', { class: 'ai-acts' }, link, s === 'no-server' && btn('opt.ai.check', refresh)));
  }
  function drawAllow() {
    if (state.state !== 'no-permission') return step('opt.ai.step.allow', 'done', p('opt.ai.step.allow.ok'));
    return step('opt.ai.step.allow', 'now', p('opt.ai.step.allow.text'), refused && h('p', { class: 'ai-bad' }, t('opt.ai.step.allow.no')),
      h('div', { class: 'ai-acts' }, btn('opt.ai.step.allow.btn', async () => { refused = !(await MH.ai.allow().catch(() => false)); await refresh(); }, { class: 'primary', id: 'ai-allow' })));
  }

  function modelRow(m) {
    const here = installed(m.name), pull = pulls.get(m.name), key = m.embed ? 'embedModel' : 'model';
    const used = here && state[key] === m.name, size = here?.size || m.size;
    const alone = here && !m.embed && state.models.filter((x) => !isEmbed(x)).length < 2;
    const kids = [h('div', { class: 'about' }, h('span', { class: 'name' }, t(`opt.ai.model.${m.text}`)), ' ', h('span', { class: 'mut num', dir: 'ltr' }, `${m.name} · ${formatSize(size)}`), h('p', {}, t(`opt.ai.model.${m.text}.text`)))];
    if (pull?.ctl) {
      kids.push(btn('opt.ai.pull.stop', (e) => { e.currentTarget.disabled = true; pull.ctl.abort(); if (pull.status === 'wait') { stopped(pull, 'cancelled'); draw(); } }),
        h('div', { class: 'ai-progress' }, h('div', { class: 'bar wait', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': m.name }, h('i')), h('p', { class: 'ai-pull num' }, progressText(pull))));
    } else if (here) {
      kids.push(h('div', { class: 'ai-acts' }, used ? h('span', { class: 'tag ok' }, t('opt.ai.model.used')) : btn('opt.ai.model.use', async () => { await tools.set(m.embed ? 'aiEmbedModel' : 'aiModel', m.name); test = null; await refresh(); }, { class: 'small' }),
        h('button', { class: 'btn icon', title: t('opt.ai.model.remove', { name: m.name }), 'aria-label': t('opt.ai.model.remove', { name: m.name }), onclick: () => remove(m, alone) }, icon('trash'))));
    } else kids.push(btn('opt.ai.model.get', () => get([m.name]), { class: 'small' }));
    if (pull?.error) kids.push(h('p', { class: pull.error === 'cancelled' ? 'ai-note' : 'ai-note ai-bad', role: 'status' }, pull.error === 'cancelled' ? t('opt.ai.pull.stopped') : pull.error === 'ai-model' ? t('opt.ai.pull.missing') : pull.error === 'ai-pull' ? t('opt.ai.pull.net') : errText(pull.error)));
    return h('div', { class: 'set', data: { model: m.name } }, kids);
  }
  const isEmbed = (m) => (m.capabilities ? m.capabilities.includes('embedding') : /embed/i.test(m.name));
  async function remove(m) {
    if (!(await MH.ask(t('opt.ai.model.remove.confirm', { name: m.name }), { yes: t('look.remove'), danger: true }))) return;
    try { await MH.ai.remove(m.name); pulls.delete(m.name); } catch (e) { pulls.set(m.name, { error: e.code }); }
    test = null;
    await refresh();
  }

  function drawModels() {
    if (!['ready', 'no-model'].includes(state.state)) return step('opt.ai.step.model', 'later');
    const weak = (navigator.deviceMemory || 8) < 8;
    const main = KNOWN[weak ? 1 : 0], both = [main, KNOWN[2]].filter((m) => !installed(m.name));
    const others = state.models.filter((m) => !KNOWN.some((k) => k.name === m.name)).map((m) => ({ ...m, text: 'other', embed: isEmbed(m) }));
    const none = state.state === 'no-model' && !pulling();
    return step('opt.ai.step.model', state.state === 'ready' ? 'done' : 'now', state.state !== 'ready' && p('opt.ai.step.model.text'),
      state.state === 'no-model' && state.cloud?.length > 0 && h('p', { class: 'ai-bad', id: 'ai-cloud' }, t('opt.ai.cloud', { names: state.cloud.join(', ') })),
      none && h('div', { class: 'ai-acts' }, h('button', { class: 'btn primary', id: 'ai-get', onclick: () => get(both.map((m) => m.name)) }, icon('down'), t('opt.ai.get.both', { size: formatSize(both.reduce((n, m) => n + m.size, 0)) }))),
      none && weak && p('opt.ai.get.both.small'),
      h('div', { class: 'ai-models' }, [...KNOWN, ...others].map(modelRow)));
  }

  async function runTest() {
    const run = test = { state: 'loading', text: '' };
    draw();
    try {
      const r = await MH.ai.chat({
        system: 'ענה בעברית פשוטה, לפי הטקסט, ב־3 משפטים.',
        // The time in front makes sure nothing is reused from an earlier test.
        prompt: `${Date.now()}\n${SAMPLE}\n\nשאלה: ${MH_STRINGS['opt.ai.test.q'][0]}`, limit: 260,
        onText: (x) => { if (test !== run) return; const first = run.state !== 'writing'; run.state = 'writing'; run.text = x; if (first) draw(); else { const el = body?.querySelector('.ai-answer'); if (el) el.textContent = x; } },
      });
      const speed = r.speed || { in: 100, out: r.tokensOut / Math.max(1, r.seconds) };
      Object.assign(run, { state: 'done', text: r.text, minutes: MH.ai.minutes(HOUR_AND_A_HALF, speed), odd: (r.text.match(/[א-ת]/g) || []).length < r.text.length * 0.4 });
      await chrome.storage.local.set({ [SPEED]: { model: MH.ai.config.model, ...speed } });
    } catch (e) { Object.assign(run, { state: 'error', error: e.code || 'ai-server' }); if (e.code === 'ai-server') await refresh(); }
    if (test === run) draw();
  }
  function drawTest() {
    if (state.state !== 'ready') return step('opt.ai.step.test', 'later');
    const busy = test && ['loading', 'writing'].includes(test.state), ok = test?.state === 'done' && !test.odd;
    return step('opt.ai.step.test', ok ? 'done' : 'now', !test && p('opt.ai.step.test.text'),
      test && h('div', { class: 'ai-test', 'aria-live': 'polite' }, h('p', { class: 'mut' }, t('opt.ai.test.q')),
        test.state === 'loading' ? [p('opt.ai.test.loading'), h('div', { class: 'bar wait' }, h('i'))] : test.state === 'error' ? h('p', { class: 'ai-bad' }, errText(test.error)) : h('p', { class: 'ai-answer', dir: 'auto' }, test.text)),
      test?.state === 'done' && (test.odd ? h('p', { class: 'ai-bad' }, t('opt.ai.test.odd')) : h('p', { class: 'ai-speed' }, t('opt.ai.test.speed', { n: test.minutes }))),
      ok && test.minutes > 45 && p('opt.ai.test.slow'),
      h('div', { class: 'ai-acts' }, btn(test ? 'opt.ai.test.again' : 'opt.ai.test.btn', runTest, { disabled: busy, id: 'ai-test', class: test ? '' : 'primary' })));
  }

  function draw() {
    if (!body?.isConnected) return;
    const focus = document.activeElement?.id;
    if (!enabled()) return body.replaceChildren(h('dl', { class: 'ai-cost' }, ['price', 'memory', 'disk', 'speed', 'trust'].map((k) => [h('dt', {}, t(`opt.ai.cost.${k}`)), h('dd', {}, t(`opt.ai.cost.${k}.v`))])));
    if (!state) return body.replaceChildren(h('div', { class: 'bar wait' }, h('i')));
    body.replaceChildren(h('ol', { class: 'ai-steps' }, drawInstall(), drawAllow(), drawModels(), drawTest()),
      state.state === 'ready' && test?.state === 'done' && !test.odd ? h('div', { class: 'ai-ready' }, h('p', {}, t('opt.ai.ready')), h('button', { class: 'btn primary', onclick: () => MH.openStudy('summary') }, t('opt.ai.ready.open'))) : '');
    for (const n of pulls.keys()) if (pulls.get(n).ctl) patch(n);
    if (focus) document.getElementById(focus)?.focus();
  }

  MH.optionExtras = MH.optionExtras || {};
  (MH.optionExtras.ai = MH.optionExtras.ai || []).push((el, given) => {
    tools = given;
    const onoff = given.row({ key: 'aiEnabled' });
    onoff.querySelector('input').addEventListener('change', async (e) => {
      const on = e.target.checked;
      await given.set('aiEnabled', on); // the row does it too; here only to know that it is stored
      if (on) { state = null; draw(); await refresh(); poll(); } else draw();
    });
    el.append(onoff, body = h('div', { id: 'ai-body' }));
    queueMicrotask(async () => { draw(); if (enabled()) { await refresh(); poll(); } });
  });
})(self.MH = self.MH || {});
