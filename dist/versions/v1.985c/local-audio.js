// Resume audio on a real user gesture; browsers can suspend audio on first load.
for (const event of ['pointerdown', 'keydown']) {
  window.addEventListener(event, function () {
    const context = window.pc?.app?.soundManager?.context;
    if (context?.state === 'suspended') context.resume().catch(console.warn);
  }, {capture: true});
}
