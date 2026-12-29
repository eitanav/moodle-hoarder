// Development version only: "new version" line at the top of the popup.
(async () => {
  if ((await getSettings()).checkUpdates === false) return;
  const r = await MH.updates.check().catch(() => null);
  if (r?.newer) document.getElementById('update').replaceChildren(MH.updates.banner(r.latest));
})();
