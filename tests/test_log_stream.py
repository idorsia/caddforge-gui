from __future__ import annotations

import asyncio
import json
from pathlib import Path

from caddforge_gui.artifacts import stream_log_events


def _collect_lines(path: Path, *, initial_tail_bytes: int, expected: int) -> list[str]:
    async def _run() -> list[str]:
        lines: list[str] = []
        stream = stream_log_events(path, poll_interval=0.001, initial_tail_bytes=initial_tail_bytes)
        try:
            while len(lines) < expected:
                event = await asyncio.wait_for(stream.__anext__(), timeout=0.5)
                payload = event.strip()
                if not payload.startswith("data: "):
                    continue
                message = json.loads(payload[6:])
                line = str(message.get("line", ""))
                if line:
                    lines.append(line)
        finally:
            await stream.aclose()
        return lines

    return asyncio.run(_run())


def test_tail_stream_reads_from_start_when_requested(tmp_path: Path) -> None:
    log_path = tmp_path / "stdout.log"
    log_path.write_text("line000\nline001\nline002\n", encoding="utf-8")

    lines = _collect_lines(log_path, initial_tail_bytes=0, expected=3)
    assert lines == ["line000", "line001", "line002"]


def test_tail_stream_starts_from_end_slice(tmp_path: Path) -> None:
    log_path = tmp_path / "stdout.log"
    content = "".join(f"line{i:03d}\n" for i in range(100))
    log_path.write_text(content, encoding="utf-8")

    lines = _collect_lines(log_path, initial_tail_bytes=80, expected=5)
    assert lines
    assert "line000" not in lines
    numbers = [int(item.replace("line", "")) for item in lines]
    assert min(numbers) >= 90
