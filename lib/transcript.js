// Transcript parsing and output: WebVTT (Zoom), SRT (Whisper and friends) and
// our own "[00:12:30] text" files, so an exported file can be imported back.
(function (MH) {
  'use strict';
  const { pad2, stripBidi } = MH;

  function toSeconds(ts) {
    const parts = String(ts).replace(',', '.').split(':').map(Number);
    if (parts.some(isNaN)) return 0;
    return parts.reduce((acc, p) => acc * 60 + p, 0);
  }
  function clock(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    return `${pad2(Math.floor(sec / 3600))}:${pad2(Math.floor((sec % 3600) / 60))}:${pad2(sec % 60)}`;
  }
  function srtClock(sec) {
    const ms = Math.round(Math.max(0, sec) * 1000);
    return `${clock(ms / 1000)},${String(ms % 1000).padStart(3, '0')}`;
  }

  const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&lrm;': '', '&rlm;': '' };
  function cleanCueText(s) {
    return stripBidi(s)
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/<\d{1,2}:[\d:.]+>/g, '')
      .replace(/&(?:amp|lt|gt|quot|#39|nbsp|lrm|rlm);/g, (e) => ENTITIES[e])
      .replace(/\s+/g, ' ').trim();
  }

  // Zoom prefixes a cue with "Name Surname: ". Accept it only when it looks
  // like a name, so "חשוב: ..." or "12:30" is not mistaken for a speaker.
  const NOT_SPEAKER = /^(?:חשוב|הערה|שאלה|תשובה|דוגמה|לדוגמה|כלומר|note|important|question|answer|example|q|a)$/i;
  function splitSpeaker(text, vttVoice) {
    if (vttVoice) return { speaker: vttVoice, text };
    const m = text.match(/^([^:.,!?\d]{2,48}):\s+(\S.*)$/s);
    if (!m || m[1].trim().split(/\s+/).length > 5 || NOT_SPEAKER.test(m[1].trim())) return { speaker: '', text };
    return { speaker: m[1].trim(), text: m[2] };
  }

  const TIMING = /^\s*((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})/;

  function parseCues(source) {
    const blocks = String(source || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.split('\n');
      const i = lines.findIndex((l) => TIMING.test(l));
      if (i < 0) continue;
      const m = TIMING.exec(lines[i]);
      const raw = lines.slice(i + 1).join(' ');
      const voice = /<v(?:\.[^\s>]*)?\s+([^>]+)>/i.exec(raw);
      const text = cleanCueText(raw);
      if (!text) continue;
      cues.push({ start: toSeconds(m[1]), end: toSeconds(m[2]), ...splitSpeaker(text, voice ? cleanCueText(voice[1]) : '') });
    }
    // A name that shows up once in a long transcript is a sentence with a
    // colon, not a speaker label.
    const counts = new Map();
    for (const c of cues) if (c.speaker) counts.set(c.speaker, (counts.get(c.speaker) || 0) + 1);
    if (cues.length > 12) {
      for (const c of cues) {
        if (c.speaker && counts.get(c.speaker) < 2) { c.text = `${c.speaker}: ${c.text}`; c.speaker = ''; }
      }
    }
    return cues;
  }

  // "[00:12:30] text" or "[00:00:01.000 - 00:00:04.000] text"
  function parseTimedText(source) {
    const cues = [];
    for (const line of String(source || '').replace(/^\ufeff/, '').split(/\r?\n/)) {
      const m = line.match(/^\s*[[(]?((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d+)?)(?:\s*(?:-->|-|–|→)\s*((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d+)?))?[\])]?\s+(\S.*)$/);
      const text = cleanCueText(m ? m[3] : line);
      if (!text) continue;
      if (m) cues.push({ start: toSeconds(m[1]), end: m[2] ? toSeconds(m[2]) : 0, ...splitSpeaker(text) });
      else if (cues.length) cues[cues.length - 1].text += ' ' + text;
    }
    cues.forEach((c, i) => { if (!c.end) c.end = cues[i + 1] ? cues[i + 1].start : c.start + 5; });
    return cues;
  }

  function parseTranscript(source) {
    const s = String(source || '');
    const cues = /-->/.test(s) ? parseCues(s) : parseTimedText(s);
    if (cues.length) return cues;
    return s.split(/\r?\n/).map(cleanCueText).filter(Boolean).map((text) => ({ start: 0, end: 0, speaker: '', text, untimed: true }));
  }

  // Zoom cuts cues every couple of seconds, often mid-sentence. Join them into
  // paragraphs that end at a speaker change, a pause, or a sentence end.
  function toParagraphs(cues, { soft = 25, hard = 60, pause = 4 } = {}) {
    const out = [];
    for (const c of cues) {
      const last = out[out.length - 1];
      const span = last ? c.end - last.start : 0;
      const fresh = !last || c.untimed || last.speaker !== c.speaker || c.start - last.end > pause || span > hard
        || (span > soft && /[.!?…׃]["'”)]?$/.test(last.text));
      if (fresh) out.push({ start: c.start, end: c.end, speaker: c.speaker, text: c.text, ...(c.untimed ? { untimed: true } : {}) });
      else { last.text += ' ' + c.text; last.end = c.end; }
    }
    return out;
  }

  function toReadableText(cues) {
    let speaker = null;
    return toParagraphs(cues).map((p) => {
      const who = p.speaker && p.speaker !== speaker ? `${p.speaker}: ` : '';
      if (p.speaker) speaker = p.speaker;
      return p.untimed ? who + p.text : `[${clock(p.start)}] ${who}${p.text}`;
    }).join('\r\n');
  }

  // Speech has no formatting, so whatever looks like it is taken literally.
  const plain = (s) => String(s).replace(/[\\`*_[\]<>#|~]/g, '\\$&').replace(/^(\s*)([-+])(?=\s)/, '$1\\$2').replace(/^(\s*\d+)([.)])(?=\s)/, '$1\\$2');
  function toMarkdownText(cues, { title, about, url }) {
    const link = /^https?:\/\/[^\s<>]+$/.test(url || '') ? `<${url}>` : '';
    const head = [`# ${plain(title)}`, about && plain(about), link].filter(Boolean);
    return [...head, ...toReadableText(cues).split('\r\n').map((l) => l.replace(/^(\[[\d:]+\] )?(.*)$/, (_, time, rest) => (time ? `**${time.slice(1, -2)}** ${plain(rest)}` : plain(rest))))].join('\n\n') + '\n';
  }

  function toSRT(cues) {
    return cues.map((c, i) => `${i + 1}\r\n${srtClock(c.start)} --> ${srtClock(c.end)}\r\n${c.speaker ? c.speaker + ': ' : ''}${c.text}\r\n`).join('\r\n');
  }

  // A real cue, not just "-->": that also ends every HTML comment.
  const isVtt = (s) => typeof s === 'string' && !/^\s*</.test(s) && (/^\ufeff?\s*WEBVTT/.test(s) || /\d{2}:\d{2}[.,]\d{3}\s*-->/.test(s));

  Object.assign(MH, { isVtt, toSeconds, clock, parseTranscript, toParagraphs, toReadableText, toMarkdownText, toSRT });
})(self.MH = self.MH || {});
