/** Trusted host adapter. Only the sandbox receives installed editor code. */
export async function mountEditor(host, descriptor, session, {request, onSaved, onCancel, onDirty, onFinish}) {
  const bytes = new TextEncoder().encode(session.document);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(digest, n => n.toString(16).padStart(2, "0")).join("");
  if (descriptor.version !== 1 || descriptor.sha256 !== hex || descriptor.sandbox !== "allow-scripts")
    throw new Error("Editor changed. Refresh the tool and reopen your draft.");

  const frame = document.createElement("iframe");
  frame.title = descriptor.title;
  frame.sandbox = "allow-scripts";
  frame.referrerPolicy = "no-referrer";
  frame.style.cssText = "width:100%;height:22rem;border:1px solid #8888;border-radius:8px;box-sizing:border-box";
  const controls = document.createElement("div");
  controls.style.cssText = "display:flex;gap:.6rem;flex-wrap:wrap;align-items:center;padding:.75rem 0";
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  status.style.cssText = "flex:1 1 13rem;overflow-wrap:anywhere";
  const save = document.createElement("button"), cancel = document.createElement("button");
  save.textContent = "Save changes";
  cancel.textContent = "Cancel editing";
  for (const button of [save, cancel]) {
    button.type = "button";
    button.style.cssText = "font:inherit;padding:.55rem .85rem;min-height:44px;cursor:pointer";
  }
  save.style.cssText += ";background:#075b63;color:white;border:1px solid #33848a;border-radius:6px";
  cancel.style.cssText += ";background:transparent;color:inherit;border:1px solid #888;border-radius:6px";
  controls.append(status, cancel, save);
  const {port1, port2} = new MessageChannel();
  let revision = session.revision, dirty = session.dirty, saved = session.saved;
  let ready = false, closed = false, saving = false, failed = false, pending = 0;
  let chain = Promise.resolve(), message = "";
  let flush, draining, updateError;
  const remaining = () => session.expires * 1000 - Date.now();
  function render() {
    if (closed || draining) return;
    const expired = remaining() <= 0;
    frame.inert = expired || failed || saving;
    save.disabled = expired || failed || saving || !ready || pending > 0;
    save.textContent = saved ? "Continue to review" : "Save changes";
    save.style.opacity = save.disabled ? ".65" : "1";
    cancel.disabled = saving || pending > 0;
    cancel.textContent = failed || expired ? "Close editor" : "Cancel editing";
    const label = message || (saving ? "Saving…" : pending ? "Recording changes…" : !ready ?
      "Opening editor…" : dirty ? "Unsaved changes" : saved ? "Saved for review" : "Save to continue to review");
    const text = expired ? "Session expired. Reopen from the last saved draft." :
      label + (remaining() < 300000 ? " · Expires in under 5 minutes" : "");
    if (text !== status.textContent) status.textContent = text;
  }
  const timer = setInterval(render, 1000);
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    flush?.();
    flush = null;
    port1.postMessage({type:"dispose"});
    port1.close();
    frame.remove();
    controls.remove();
  }
  function barrier() {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { flush = null; reject(new Error("Editor did not respond")); }, 5000);
      flush = () => { clearTimeout(timeout); resolve(); };
      port1.postMessage({type:"flush"});
    });
  }
  function dispose() {
    if (closed) return Promise.resolve();
    if (draining) return draining;
    if (saving) return Promise.reject(new Error("Wait for the current editor action"));
    frame.inert = true;
    save.disabled = cancel.disabled = true;
    clearInterval(timer);
    draining = (async () => {
      try {
        if (ready && !failed && remaining() > 0) await barrier();
        await chain;
        if (updateError) throw updateError;
      } finally { close(); }
    })();
    return draining;
  }
  function stop() {
    if (closed || draining) return;
    failed = true;
    onDirty();
    message = "Editor unavailable. Reopen the draft before continuing.";
    render();
  }
  const send = (action, extra = {}) => request({action, version:1, session:session.session, revision, ...extra});
  port1.onmessage = ({data}) => {
    if (closed || failed || remaining() <= 0) return;
    if (data?.type === "height" && Number.isFinite(data.height)) {
      frame.style.height = Math.min(800, Math.max(160, data.height)) + "px";
      return;
    }
    if (data?.type === "flushed" && flush) { flush(); flush = null; return; }
    if (data?.type === "ready") {
      ready = true;
      if (saved && !draining) onSaved(session.draft);
      render();
      return;
    }
    if (data?.type !== "change" || !data.state || typeof data.state !== "object" ||
        Array.isArray(data.state) || (saving && !flush)) { stop(); return; }
    dirty = true;
    saved = false;
    pending++;
    message = "";
    render();
    if (!draining) onDirty();
    chain = chain.then(async () => {
      if (!failed && !updateError) revision = (await send("update", {state:data.state})).revision;
    }).catch(error => { updateError = error || new Error("Update failed"); stop(); }).finally(() => { pending--; render(); });
  };
  save.onclick = async () => {
    if (save.disabled) return;
    saving = true;
    message = "";
    render();
    try {
      // Flush cross-frame messages queued just before the host click.
      await barrier();
      await chain;
      if (closed || failed || remaining() <= 0) return;
      if (saved) {
        close();
        onFinish?.();
        return;
      }
      const result = await send("save");
      if (closed || failed || remaining() <= 0) return;
      revision = result.revision;
      saved = true;
      dirty = false;
      onSaved(result.draft);
    } catch (error) {
      if (error?.code === "validation_failed") {
        message = "Check " + (error.fields?.[0]?.loc?.join(" › ") || "editor values") + " and save again.";
        status.tabIndex = -1;
        status.focus();
      } else stop();
    } finally { saving = false; render(); }
  };
  cancel.onclick = async () => {
    if (cancel.disabled) return;
    saving = true;
    render();
    try {
      if (!failed && remaining() > 0) await send("cancel");
      if (!closed) { close(); onCancel(); }
    } catch { saving = false; stop(); }
  };
  frame.addEventListener("load", () => {
    if (closed) return;
    frame.contentWindow.postMessage("editor.v1", "*", [port2]);
    port1.postMessage({type:"init", state:session.state});
  }, {once:true});
  frame.srcdoc = session.document;
  render();
  host.replaceChildren(frame, controls);
  return {dispose};
}
