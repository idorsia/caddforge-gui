"""Build a self-contained document for a trusted, installed setup editor."""

from __future__ import annotations

import base64
import hashlib
import html
from pathlib import Path

_BOOT = """
window.addEventListener("message", async function connect(event) {
  if (event.source !== parent || event.data !== "editor.v1" || event.ports.length !== 1) return;
  window.removeEventListener("message", connect);
  const [port] = event.ports;
  const controller = new AbortController();
  let editor;
  port.onmessage = async ({data}) => {
    if (data.type === "flush") {
      port.postMessage({type:"flushed"});
    } else if (data.type === "dispose") {
      controller.abort();
      editor?.dispose?.();
      port.close();
    } else if (data.type === "init" && !editor) {
      try {
        editor = await mount(document.querySelector("main"), {
          state: data.state,
          signal: controller.signal,
          onChange: state => port.postMessage({type:"change",state}),
        });
        if (controller.signal.aborted) editor?.dispose?.();
        else {
          const observer = new ResizeObserver(() => port.postMessage({
            type:"height", height:document.querySelector("main").offsetHeight + 52,
          }));
          observer.observe(document.querySelector("main"));
          controller.signal.addEventListener("abort", () => observer.disconnect());
          port.postMessage({type:"ready"});
        }
      } catch {
        port.postMessage({type:"failed"});
      }
    }
  };
});
"""


def document(directory: str, module: str, title: str) -> str:
    """Bind one bundled module to an isolated port without HTTP or filesystem APIs."""
    folder = Path(directory).resolve(strict=True)
    source = (folder / module).resolve(strict=True)
    if (
        not source.is_relative_to(folder)
        or source.suffix != ".js"
        or source.stat().st_size > 768 * 1024
    ):
        raise ValueError("Invalid portable editor module")
    code = source.read_text(encoding="utf-8") + "\n" + _BOOT
    if "</script" in code.lower():
        raise ValueError("Unsafe editor script terminator")
    digest = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
    policy = (
        "default-src 'none'; base-uri 'none'; form-action 'none'; "
        f"script-src 'sha256-{digest}'; style-src 'unsafe-inline'; img-src data:"
    )
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
        f"<title>{html.escape(title)}</title>"
        "<style>:root{color-scheme:light dark;font:1rem/1.5 system-ui}body{margin:1rem}"
        "button,input,select{font:inherit;max-width:100%}:focus-visible{outline:3px solid Highlight}</style>"
        f'</head><body><main></main><script type="module">{code}</script></body></html>'
    )
