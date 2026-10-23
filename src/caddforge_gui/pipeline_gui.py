"""The host's internal workflow view; scientific stage renderers remain unchanged."""

from caddforge.gui import GuiToolSpec


def pipeline_spec() -> GuiToolSpec:
    return GuiToolSpec(
        "pipeline/run",
        "Prepared calculation",
        "Registered preparation and calculation stages.",
        catalog_visible=False,
        terminal_diagnostics=True,
    )
