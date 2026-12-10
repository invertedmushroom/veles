// Embedded inside the opaque test frame, ahead of the workspace scripts.
(function (actions, token) {
  const nativeFrame = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  const pending = new Map();
  const counts = new Map();
  function release(id) {
    if (!pending.has(id)) return;
    const fn = pending.get(id);
    pending.delete(id);
    const count = counts.get(fn) - 1;
    if (count) counts.set(fn, count);
    else counts.delete(fn);
  }
  const errors = [];
  let peakPending = 0;
  let callbacksLimited = 0;
  window.requestAnimationFrame = fn => {
    const count = counts.get(fn) || 0;
    if (count >= 4 || pending.size >= 64) { callbacksLimited++; return 0; }
    const id = nativeFrame(time => { release(id); fn(time); });
    pending.set(id, fn);
    counts.set(fn, count + 1);
    peakPending = Math.max(peakPending, pending.size);
    return id;
  };
  window.cancelAnimationFrame = id => { release(id); nativeCancel(id); };
  function recordError(message) {
    const text = String(message).slice(0, 300);
    if (errors.length < 6 && !errors.includes(text)) errors.push(text);
  }
  addEventListener("error", event => recordError(event.message || "Resource failed to load"), true);
  addEventListener("unhandledrejection", event => recordError(event.reason));
  addEventListener("click", event => { if (event.target.closest?.("a,area")) event.preventDefault(); }, true);
  addEventListener("submit", event => event.preventDefault(), true);
  const nextFrame = () => new Promise(resolve => nativeFrame(resolve));
  function bounds(el) {
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map(Math.round);
  }
  function canvasView() {
    const canvas = document.querySelector("canvas");
    if (!canvas || !canvas.width || !canvas.height) return {};
    const copy = document.createElement("canvas");
    const scale = Math.min(1, 480 / canvas.width, 320 / canvas.height);
    copy.width = Math.max(1, Math.round(canvas.width * scale));
    copy.height = Math.max(1, Math.round(canvas.height * scale));
    const description = { width: canvas.width, height: canvas.height, bounds: bounds(canvas) };
    try {
      copy.getContext("2d").drawImage(canvas, 0, 0, copy.width, copy.height);
      const image = copy.toDataURL("image/jpeg", 0.65);
      if (image.length <= 180000) return { description, image };
    } catch (error) { recordError(error); }
    return { description };
  }
  function observe() {
    const elements = document.querySelectorAll("button,input,textarea,select,[role=button],a[href]");
    return {
      text: document.body.innerText.trim().slice(0, 1200),
      controls: Array.from(elements).slice(0, 8).map(el => ({
        tag: el.localName, id: el.id.slice(0, 60), bounds: bounds(el),
        label: (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || "").slice(0, 80),
      })),
    };
  }
  function tap(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) throw new Error("No target at these viewport coordinates.");
    const options = { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true };
    el.dispatchEvent(new PointerEvent("pointerdown", { ...options, buttons: 1 }));
    el.dispatchEvent(new MouseEvent("mousedown", { ...options, buttons: 1 }));
    el.dispatchEvent(new PointerEvent("pointerup", options));
    el.dispatchEvent(new MouseEvent("mouseup", options));
    el.dispatchEvent(new MouseEvent("click", options));
  }
  function visibleControl(selector) {
    const el = document.querySelector(selector);
    if (!el) throw new Error("No matching element: " + selector);
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const r = el.getBoundingClientRect();
    const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (el.matches(":disabled") || !r.width || !r.height || !target || !el.contains(target)) throw new Error("Control is disabled, hidden or covered: " + selector);
    return el;
  }
  async function act(action) {
    if (action.type === "key") {
      const target = document.activeElement || document.body;
      const key = action.key;
      const code = key === " " ? "Space" : /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key;
      const options = { key, code, bubbles: true, cancelable: true };
      target.dispatchEvent(new KeyboardEvent("keydown", options));
      await nextFrame();
      target.dispatchEvent(new KeyboardEvent("keyup", options));
      return;
    }
    if (action.type === "tap") { tap(action.x, action.y); return; }
    const el = visibleControl(action.selector);
    if (action.type === "click") { const r = el.getBoundingClientRect(); el.focus?.(); tap(r.x + r.width / 2, r.y + r.height / 2); return; }
    if (action.type !== "fill" || !(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && /^(text|search|email|url|tel|number)$/.test(el.type))) throw new Error("Unsupported control");
    el.value = action.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  async function run() {
    await nextFrame();
    await nextFrame();
    const before = observe();
    const first = canvasView();
    const performed = [];
    for (const action of actions) {
      try { await act(action); await nextFrame(); performed.push({ ...action, dispatched: true }); }
      catch (error) { performed.push({ ...action, error: String(error).slice(0, 300) }); break; }
    }
    const times = [];
    for (let i = 0; i < 9; i++) times.push(await nextFrame());
    const intervals = times.slice(1).map((t, i) => Math.round((t - times[i]) * 10) / 10);
    const final = canvasView();
    const report = {
      viewport: [innerWidth, innerHeight], before, actions: performed, after: observe(),
      canvas: final.description, canvasPixelsChanged: first.image && final.image ? first.image !== final.image : null,
      frameIntervalsMs: intervals, peakPendingCallbacks: peakPending, callbacksLimited, errors,
    };
    parent.postMessage({ token, report: JSON.stringify(report), image: final.image }, "*");
  }
  addEventListener("load", () => { run().catch(error => parent.postMessage({ token, error: String(error).slice(0, 300) }, "*")); }, { once: true });
})
