"""Optional Chromium test for isolated editing with installed packages."""

import os
from pathlib import Path

import pytest

pytest.importorskip("caddforge.host.editors")
pytest.importorskip("playwright")
from playwright.sync_api import expect, sync_playwright
from test_editor_handoff import MODULE, launch

import caddforge_gui


def test_sandbox(tmp_path: Path) -> None:
    evidence = tmp_path
    p = tmp_path
    client, tool, draft = launch(p)
    module = (Path(caddforge_gui.__file__).parent / "static/assets/editor-handoff.js").read_text()

    def request(params: dict) -> dict:
        print(params["action"], params.get("revision"), flush=True)
        return client.request("editor", **params)

    with sync_playwright() as w:
        browser = w.chromium.launch(
            executable_path=os.environ.get("CADDFORGE_CHROMIUM"),
        )
        page = browser.new_page()
        page.set_default_timeout(7000)
        page.on("pageerror", lambda e: print(e))
        page.on("console", lambda m: print(m.text[:200]))
        page.route(
            "**/*",
            lambda r: r.fulfill(
                content_type="text/html",
                body='<style>:root{color-scheme:light dark;font:16px/1.5 system-ui}body{max-width:44rem;margin:1rem auto;padding:0 1rem}</style><h1>Edit draft</h1><div id="host"></div>',
            ),
        )
        page.goto("http://localhost/")
        page.expose_function("requestEditor", request)
        page.add_script_tag(type="module", content=module + "\nwindow.mountEditor=mountEditor;")
        page.wait_for_function("typeof mountEditor==='function'")

        def mount(s: dict) -> None:
            page.evaluate(
                """async ([d,s])=>{window.saved=null;window.cancelled=false;window.finished=false;window.changes=0;
             window.adapter=await mountEditor(document.querySelector('#host'),d,s,{
               request: async p=>{if(window.delay && p.action==="update")await window.delay;const r=await requestEditor(p);if(r.error) throw {code:r.error,fields:r.fields};return r.result;},
               onFinish:()=>window.finished=true,onDirty:()=>{window.changes++;window.saved=null;},onSaved:d=>window.saved=d,onCancel:()=>window.cancelled=true});}""",
                [tool["workbench"]["editor"], s],
            )
            expect(page.frame_locator("iframe").locator("input")).to_be_visible()

        for i, (width, theme) in enumerate([(880, "light"), (360, "dark")]):
            page.set_viewport_size({"width": width, "height": 650})
            page.emulate_media(color_scheme=theme)
            if i:
                (p / "portable.js").write_text(MODULE.replace("Repeat count", "Number of copies"))
                from caddforge.host.conformance import check_descriptor

                tool = check_descriptor(client, "fixture/repeat")
                draft["descriptor"] = tool["descriptor_fingerprint"]
            s = client.call("editor", version=1, action="start", draft=draft)
            mount(s)
            frame = page.frame_locator("iframe")
            assert (
                page.frames[1].evaluate(
                    "()=>{try{return parent.document.title}catch(e){return e.name}}"
                )
                == "SecurityError"
            )
            assert (
                page.frames[1].evaluate(
                    "()=>{try{return localStorage.length}catch(e){return e.name}}"
                )
                == "SecurityError"
            )
            page.keyboard.press("Tab")
            selector = frame.locator("input")
            expect(selector).to_be_focused()
            selector.fill("0")
            expect(page.get_by_role("status")).to_contain_text("Unsaved")
            save = page.get_by_role("button", name="Save changes")
            save.click()
            expect(page.get_by_role("status")).to_contain_text("Check")
            page.screenshot(path=str(evidence / (theme + "-invalid.png")))
            selector.fill("4")
            expect(page.get_by_role("status")).to_contain_text("Unsaved")
            page.evaluate("adapter.dispose()")
            s = client.call("editor", version=1, action="resume", session=s["session"])
            mount(s)
            expect(selector).to_have_value("4")
            save.click()
            page.wait_for_function("!!window.saved")
            assert client.call("review", **page.evaluate("window.saved"))["snapshot"][
                "settings"
            ] == {"copies": 4}
            assert not (p / "state/runs").exists()
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
            page.screenshot(path=str(evidence / (theme + ".png")))
            page.evaluate("adapter.dispose()")
            mount(client.call("editor", version=1, action="resume", session=s["session"]))
            page.wait_for_function("!!window.saved")
            page.get_by_role("button", name="Continue to review").click()
            page.wait_for_function("window.finished")
            assert not page.frames[1:]
            assert client.call("review", **page.evaluate("window.saved"))["snapshot"][
                "settings"
            ] == {"copies": 4}
            mount(client.call("editor", version=1, action="resume", session=s["session"]))
            page.get_by_role("button", name="Cancel editing").click()
            page.wait_for_function("window.cancelled")
            assert not page.frames[1:]
        for failure in [False, True]:
            s = client.call("editor", version=1, action="start", draft=draft)
            mount(s)
            page.evaluate(
                "window.delay=new Promise((resolve,reject)=>{window.release=resolve;window.fail=reject;});void 0"
            )
            selector.fill("1")
            selector.fill("7")
            page.wait_for_function("window.changes===2")
            page.evaluate("window.done=adapter.dispose().then(()=>true,()=>false);void 0")
            page.evaluate("window.fail()" if failure else "window.release()")
            assert page.evaluate("window.done") is not failure
            assert page.evaluate("window.changes") == 2
            if not failure:
                assert (
                    client.call("editor", version=1, action="resume", session=s["session"])[
                        "state"
                    ]["copies"]
                    == 7
                )
        browser.close()
