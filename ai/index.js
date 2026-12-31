// AI work: meaning vectors for search. Each passage gets a list of numbers that
// is close to that of a text with the same meaning, so that a question finds a
// passage that uses other words.
//   task.params: { recs: [ids], docs: [ids] }, or nothing for all there is
// Every batch is saved as soon as it is ready, so work that was stopped goes on
// where it was; a passage whose text did not change is not done twice.
(function (MH) {
  'use strict';
  const BATCH = 16;

  MH.aiTasks = MH.aiTasks || {};
  MH.aiTasks.index = async ({ task, signal, ai, progress }) => {
    const model = ai.config.embedModel;
    if (!model) throw new MH.MHError('ai-model', 'no search model');
    const [recs, docs] = await Promise.all([MH.idb.all('transcripts'), MH.idb.all('docs')]);
    const all = MH.library.passages({ recs: recs.filter((r) => !r.temp), docs });
    await MH.vectors.prune(all);
    const { params } = task, wanted = (p) => !params || (p.src.kind === 'rec' ? params.recs : params.docs)?.includes(p.src.id);
    const todo = (await MH.vectors.missing(all, model)).filter(wanted);
    for (let i = 0; i < todo.length; i += BATCH) {
      if (signal.aborted) throw new MH.MHError('cancelled');
      progress(i, todo.length, todo[i].title);
      const part = todo.slice(i, i + BATCH);
      await MH.vectors.save(part, await ai.embed(part.map((p) => p.text), { signal }), model);
    }
    progress(todo.length, todo.length, '');
  };
})(self.MH = self.MH || {});
