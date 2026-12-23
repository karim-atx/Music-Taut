// Before the first paint: the colours the player chose (Settings), else the device's. Then src/ui/theme.ts takes over.
(function () {
  var chosen = null;
  try {
    chosen = localStorage.getItem('taut.theme');
  } catch (e) {
    // Blocked storage: the device's colours.
  }
  document.documentElement.dataset.theme =
    chosen === 'light' || chosen === 'dark' ? chosen : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
})();
