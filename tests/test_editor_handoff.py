"""A producer update through the installed GUI and the unchanged Host client."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any

import pytest

pytest.importorskip("caddforge.host.editors", reason="Scoped editor protocol awaits Core release")
from caddforge.host.conformance import Client, check_descriptor

from caddforge_gui.scoped_editor import document

PRODUCER = """
from pathlib import Path
from pydantic import Field
from caddforge.config import BaseConfig
from caddforge.core import InputPort, Workflow
from caddforge.host import HostSpec,Capabilities,Requirements,Item,InputSemantics
from caddforge.gui import GuiToolSpec,GuiEditorSpec

class Config(BaseConfig):
    source:Path
    copies:int=Field(2,ge=1,le=10)

class EmptyCallback:
    def __bool__(self): return False
    def __call__(self,config,state):
        return {"copies":state["count"]} if "count" in state else {"copies":state["copies"]}
class Producer:
    section="fixture"
    name="repeat"
    config_cls=Config
    workflow_cls=Workflow
    input_ports=(InputPort("text","file","source",semantics=InputSemantics("text",("txt",))),)
    host_spec=HostSpec(editable=("copies",),requirements=Requirements(planning=(),local=()),
        setup=Capabilities(required=("editor.v1",)),execution=Capabilities(),results=Capabilities())
    host_editor_module="portable.js"
    def validate_host_settings(self, settings):
        from pydantic import ValidationError
        assert set(settings)<=set(self.host_spec.editable)
        if settings.get("copies")==37:
            raise ValidationError.from_exception_data("Settings",[dict(loc=("copies",),type="int_type",input=None)])
        settings["copies"]=37
    def inspect_host_input(self,*args): return Item(format="txt",records=("one",))
    def host_editor_state(self,config):
        return {"copies":config.copies,"label":config.source.read_text()}
    host_editor_patch=EmptyCallback()

class Extension:
    plugin_id="fixture"
    display_name="Repeat"
    api_version="v1"
    ui_compat_version="1"
    nav_items=[]
    remote_modules=[]
    frontend_dir=str(Path(__file__).parent)
    tools=(GuiToolSpec("fixture/repeat","Repeat","Print text",editors=(
        GuiEditorSpec("count","Repeat count","standalone.js",config_fields=("copies",)),)),)
"""
MODULE = """
export function mount(host,{state, onChange,signal}) {
  const title=document.createElement("h2");
  title.textContent="Repeat count";
  const label=document.createElement("label");
  label.textContent=state.label+" (1–10)";
  const input=document.createElement("input");
  input.type="number"; input.min=1; input.max=10;
  input.style.display="block";
  input.value=state.copies;
  input.addEventListener("input",()=>onChange({...state,copies:input.valueAsNumber}),{signal});
  label.append(input);
  host.append(title,label);
  return {dispose(){host.replaceChildren();}};
}
"""


def launch(folder: Path) -> tuple[Client, dict[str, Any], dict[str, Any]]:
    """Provide an installed bridge fixture for protocol and browser tests."""
    (folder / "demo.py").write_text(PRODUCER)
    (folder / "portable.js").write_text(MODULE)
    (folder / "standalone.js").write_text("export function mount(){}")
    client = Client(
        sys.executable,
        {
            **os.environ,
            "PYTHONPATH": str(folder),
            "CADDFORGE_HOST_ROOT": str(folder / "state"),
            "CADD_FORGE_DEV_PLUGINS": "demo:Producer",
            "CADD_FORGE_DEV_GUI_EXTENSIONS": "demo:Extension",
        },
    )
    tool = check_descriptor(client, "fixture/repeat")
    data = b"Sample"
    handle = client.call(
        "upload",
        data=base64.b64encode(data).decode(),
        suffix=".txt",
        sha256=hashlib.sha256(data).hexdigest(),
    )["handle"]
    return (
        client,
        tool,
        {
            "tool": tool["id"],
            "descriptor": tool["descriptor_fingerprint"],
            "settings": {},
            "inputs": {"text": [handle]},
        },
    )


def test_handoff(tmp_path: Path) -> None:
    client, tool, draft = launch(tmp_path)
    editor = tool["workbench"]["editor"]
    assert editor["sandbox"] == "allow-scripts" and editor["version"] == 1
    a, b = [client.call("editor", version=1, action="start", draft=draft) for _ in range(2)]
    assert a["state"] == {"copies": 2, "label": "Sample"}
    assert str(tmp_path) not in json.dumps(a)
    assert hashlib.sha256(a["document"].encode()).hexdigest() == editor["sha256"]
    assert "standalone.js" not in a["document"]
    common = {"version": 1, "session": a["session"]}
    client.call("editor", **common, action="update", revision=0, state={"copies": 0})
    assert (
        client.request("editor", **common, action="save", revision=1)["error"]
        == "validation_failed"
    )
    assert client.call("editor", **common, action="resume")["dirty"]
    client.call("editor", **common, action="update", revision=1, state={"count": 4})
    saved = client.call("editor", **common, action="save", revision=2)
    assert client.call("review", **saved["draft"])["snapshot"]["settings"] == {"copies": 4}
    assert not (tmp_path / "state" / "runs").exists()
    assert client.call("editor", version=1, session=b["session"], action="cancel", revision=0)[
        "cancelled"
    ]
    (tmp_path / "portable.js").write_text(MODULE.replace("Repeat count", "Number of copies"))
    assert client.request("editor", **common, action="resume")["error"] == "stale_descriptor"
    draft["descriptor"] = check_descriptor(client, "fixture/repeat")["descriptor_fingerprint"]
    assert (
        "Number of copies"
        in client.call("editor", version=1, action="start", draft=draft)["document"]
    )


def test_confined_bundle(tmp_path: Path) -> None:
    assets = tmp_path / "assets"
    assets.mkdir()
    (tmp_path / "outside.js").write_text(MODULE)
    (assets / "link.js").symlink_to(tmp_path / "outside.js")
    with pytest.raises(ValueError):
        document(str(assets), "link.js", "test")


def test_invalid_callback(tmp_path: Path) -> None:
    client, _, _ = launch(tmp_path)
    (tmp_path / "demo.py").write_text(
        PRODUCER.replace("host_editor_patch=EmptyCallback()", "host_editor_patch=0")
    )
    result = client.call("catalog")
    tool = next(t for t in result["tools"] if t["id"] == "fixture/repeat")
    assert "missing:editor.v1" in tool["blockers"]["setup"]


@pytest.mark.parametrize("fields", ["('copies',)", "('source',)", "()", "('copies','copies')"])
def test_portable_subset(tmp_path: Path, fields: str) -> None:
    client, _, _ = launch(tmp_path)
    (tmp_path / "demo.py").write_text(
        PRODUCER.replace('config_fields=("copies",)', 'config_fields=("copies","file_override")')
        .replace('    copies:int=', '    file_override:str|None=None\n    copies:int=')
        .replace('    host_editor_module=', f'    host_editor_fields={fields}\n    host_editor_module=')
    )
    tool = next(t for t in client.call("catalog")["tools"] if t["id"] == "fixture/repeat")
    if fields == "('copies',)":
        assert tool["workbench"]["editor"]["fields"] == ["copies"]
        assert not tool["blockers"]["setup"]
    else:
        assert "missing:editor.v1" in tool["blockers"]["setup"]

def test_portable_validation_location(tmp_path: Path) -> None:
    client, _, draft = launch(tmp_path)
    draft["settings"] = {"copies": 37}
    response = client.request("validate", **draft)
    assert response["error"] == "validation_failed"
    assert response["fields"] == [{"loc": ["copies"], "type": "int_type"}]
    draft["settings"] = {"copies": 2}
    assert client.call("validate", **draft)["settings"]["copies"] == 2
