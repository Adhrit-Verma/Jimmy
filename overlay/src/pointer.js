// D86: is the mouse on something of Jimmy's? One answer, from what is under it now.
// It used to be some fifteen "mouse in" / "mouse out" calls; a panel that closed under the mouse
// never sent its "out", and the full-screen overlay went on swallowing every click.
// Whatever can be clicked carries `pointer-events-auto`; everything else is `-none`.
export function watchPointer(bridge) {
  let x = -1, y = -1, over = false, timer = null;
  const look = () => {
    const hit = x >= 0 && !document.body.dataset.quiet ? document.elementFromPoint(x, y)?.closest(".pointer-events-auto") : null;
    if (hit) {
      const r = hit.getBoundingClientRect();
      bridge?.pointerOverUi([r.left, r.top, r.right, r.bottom]);    // each time: main.cjs lets go by itself without it
    } else if (over) bridge?.pointerOverUi(null);
    over = !!hit;
    if (over && !timer) timer = setInterval(look, 120);             // it can close, move or grow under a still mouse
    if (!over && timer) { clearInterval(timer); timer = null; }
  };
  const move = (e) => { x = e.clientX; y = e.clientY; look(); };
  const gone = () => { x = -1; look(); };
  window.addEventListener("mousemove", move, { passive: true });
  document.addEventListener("mouseleave", gone);
  return () => { gone(); window.removeEventListener("mousemove", move); document.removeEventListener("mouseleave", gone); };
}
