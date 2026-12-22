(() => {
  const finish = () => {
    globalThis.__supatermPreviewComposition?.resolve();
    delete globalThis.__supatermPreviewComposition;
  };
  document.addEventListener(
    "compositionstart",
    () => {
      finish();
      globalThis.__supatermPreviewComposition = Promise.withResolvers();
    },
    true,
  );
  document.addEventListener("compositionend", finish, true);
  document.addEventListener("blur", finish, true);
})();
