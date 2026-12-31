// Settings: transcription on this computer. Leads from nothing to a connected
// tool: install, allow, connect. The tool itself is transcriber/ in the
// repository; the extension only talks to it over 127.0.0.1.
(function (MH) {
  'use strict';
  const { h, icon, formatSize } = MH;
  const PYTHON = 'https://www.python.org/downloads/';
  const TOOL = 'https://github.com/eitanav/moodle-hoarder/archive/refs/heads/main.zip';
  const COMMANDS = 'cd transcriber\npython3 -m venv .venv\n.venv/bin/python -m pip install -r requirements.txt\n.venv/bin/python run_web.py';
  const WAITS = ['no-permission', 'no-server', 'other-program', 'not-paired', 'not-installed'];

  let state = null, tools = null, body = null, polling = 0, refused = false, wrong = '', code = '';
  const enabled = () => tools.settings.localTranscriber;
  const errText = (c) => reasonText(document.documentElement.lang, c);
  const windows = () => (navigator.userAgentData?.platform || navigator.platform || '').startsWith('Win');

  async function refresh() {
    const before = JSON.stringify(state);
    state = await MH.transcriber.status(tools.settings);
    if (JSON.stringify(state) !== before) draw();
  }
  // The tool is started and paired outside the browser, so look by ourselves.
  function poll() {
    clearInterval(polling);
    polling = setInterval(() => {
      if (!body?.isConnected || !enabled()) return clearInterval(polling);
      if (!document.hidden && WAITS.includes(state?.state)) refresh();
    }, 4000);
  }

  // ----- Drawing -----
  const p = (key, vars, props = {}) => h('p', props, t(key, vars));
  const bad = (key, vars) => p(key, vars, { class: 'ai-bad' });
  const btn = (key, onclick, props = {}) => h('button', { type: 'button', ...props, class: `btn ${props.class || ''}`, onclick }, t(key));
  const link = (key, href, primary) => h('a', { class: `btn ${primary ? 'primary' : ''}`, href, target: '_blank' }, icon('open'), t(key));
  const step = (key, how, ...kids) => h('li', { class: `ai-step ${how}` }, h('span', { class: 'ai-mark', 'aria-hidden': 'true' }, how === 'done' ? icon('check') : null), h('div', {}, h('h3', {}, t(key)), kids));

  function drawInstall() {
    const s = state.state, up = ['not-paired', 'ready'].includes(s);
    if (up) return step('opt.tr.install', 'done', p('opt.tr.install.ok', { version: state.version }));
    if (s === 'not-installed') return step('opt.tr.install', 'now', bad('opt.tr.install.missing', { list: state.missing.join(', ') }), h('div', { class: 'ai-acts' }, btn('opt.tr.check', refresh)));
    return step('opt.tr.install', 'now',
      h('ol', { class: 'tr-how' }, [windows() && 'opt.tr.install.python', 'opt.tr.install.zip', windows() && 'opt.tr.install.run'].filter(Boolean).map((k) => h('li', {}, t(k)))),
      h('details', { open: !windows() }, h('summary', {}, t('opt.tr.install.other')), h('pre', { dir: 'ltr', class: 'tr-code', tabIndex: 0 }, COMMANDS)),
      s === 'no-server' && bad('opt.tr.install.off'), s === 'other-program' && bad('opt.tr.install.other-program'), s === 'bad-url' && h('p', { class: 'ai-bad' }, errText('tr-url')),
      h('div', { class: 'ai-acts' }, windows() && link('opt.tr.install.python.open', PYTHON), link('opt.tr.install.zip.open', TOOL), s !== 'no-permission' && btn('opt.tr.check', refresh)));
  }
  function drawAllow() {
    if (state.state === 'bad-url') return step('opt.ai.step.allow', 'later');
    if (state.state !== 'no-permission') return step('opt.ai.step.allow', 'done', p('opt.ai.step.allow.ok'));
    return step('opt.ai.step.allow', 'now', p('opt.ai.step.allow.text'), refused && bad('opt.tr.allow.no'),
      h('div', { class: 'ai-acts' }, btn('opt.ai.step.allow.btn', async () => { refused = !(await MH.transcriber.allow(tools.settings).catch(() => false)); state = null; await refresh(); }, { class: 'primary', id: 'tr-allow' })));
  }
  function drawPair() {
    if (['ready', 'not-installed'].includes(state.state)) return step('opt.tr.pair', 'done', p('opt.tr.pair.ok'));
    if (state.state !== 'not-paired') return step('opt.tr.pair', 'later');
    const input = h('input', { id: 'tr-code', class: 'field num', dir: 'ltr', inputmode: 'numeric', autocomplete: 'off', maxlength: '7', value: code, 'aria-label': t('opt.tr.pair.code'), 'aria-invalid': wrong ? 'true' : null, 'aria-describedby': wrong ? 'tr-wrong' : null, placeholder: t('opt.tr.pair.code'), oninput: () => { code = input.value; } });
    const form = h('form', { class: 'ai-acts', onsubmit: async (e) => {
      e.preventDefault();
      if (input.value.replace(/\D/g, '').length !== 6) { wrong = 'tr-code'; draw(); return document.getElementById('tr-code')?.focus(); }
      e.submitter && (e.submitter.disabled = true);
      wrong = await MH.transcriber.pair(tools.settings, input.value).then(() => '', (x) => x.code || 'other');
      code = '';
      state = null;
      await refresh();
      document.getElementById(wrong ? 'tr-code' : 'tr-go')?.focus();
    } }, input, h('button', { class: 'btn primary', type: 'submit' }, t('opt.tr.pair.btn')));
    return step('opt.tr.pair', 'now', p('opt.tr.pair.text'), h('div', { class: 'ai-acts' }, link('opt.tr.pair.open', `${tools.settings.transcriberUrl.replace(/\/+$/, '')}/#pair`)), form,
      wrong && h('p', { class: 'ai-bad', id: 'tr-wrong', role: 'alert' }, errText(wrong)));
  }
  function drawReady() {
    if (state.state !== 'ready') return step('opt.tr.ready', 'later');
    const low = state.free < state.download + 4e9;
    return step('opt.tr.ready', 'done', p('opt.tr.ready.model', { name: state.model }), p(state.gpu ? 'opt.tr.ready.gpu' : 'opt.tr.ready.cpu'),
      !state.downloaded && p('opt.tr.ready.download', { size: formatSize(state.download) }), low ? bad('opt.tr.ready.low', { size: formatSize(state.free) }) : p('opt.tr.ready.space', { size: formatSize(state.free) }),
      h('div', { class: 'ai-acts' }, h('a', { class: 'btn primary', id: 'tr-go', href: 'options/transcribe.html', target: '_blank' }, t('opt.tr.go')), btn('opt.tr.check', refresh)));
  }
  function draw() {
    if (!body?.isConnected) return;
    const focus = document.activeElement?.id;
    if (!enabled()) return body.replaceChildren(h('dl', { class: 'tr-cost' }, ['price', 'disk', 'time', 'trust'].map((k) => [h('dt', {}, t(`opt.tr.cost.${k}`)), h('dd', {}, t(`opt.tr.cost.${k}.v`))])));
    if (!state) return body.replaceChildren(h('div', { class: 'bar wait' }, h('i')));
    body.replaceChildren(h('ol', { class: 'ai-steps' }, drawInstall(), drawAllow(), drawPair(), drawReady()), address());
    if (focus) document.getElementById(focus)?.focus();
  }
  // Another address means another permission and another key.
  function address() {
    const row = tools.row({ key: 'transcriberUrl', text: 'http://127.0.0.1:8765' }), input = row.querySelector('input');
    input.addEventListener('input', () => { clearTimeout(address.timer); address.timer = setTimeout(() => { refused = false; refresh(); }, 700); });
    return row;
  }

  MH.optionExtras = MH.optionExtras || {};
  (MH.optionExtras.transcriber = MH.optionExtras.transcriber || []).push((el, given) => {
    tools = given;
    const onoff = given.row({ key: 'localTranscriber' });
    onoff.querySelector('input').addEventListener('change', async (e) => {
      await given.set('localTranscriber', e.target.checked); // the row does it too; here only to know that it is stored
      state = null;
      draw();
      if (enabled()) { await refresh(); poll(); } else MH.send({ type: 'mh-local-cancel' }); // nothing could move any more
    });
    el.append(onoff, body = h('div', { id: 'tr-body' }));
    queueMicrotask(async () => { draw(); if (enabled()) { state = null; await refresh(); poll(); } });
  });
})(self.MH = self.MH || {});
