// Thème Océan : tout est dans theme.css (permission ui.theme). Le code peut aussi changer le
// style à la volée, par exemple selon le thème clair ou sombre :
thermobox.on('app:theme', ({ theme }) => {
  thermobox.ui.css(theme === 'dark' ? ':root { --tb-ocean-glow: #0b3d6b; }' : ':root { --tb-ocean-glow: #d3e6f8; }');
});
