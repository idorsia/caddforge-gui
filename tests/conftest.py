"""Optional installed-plugin integration prerequisites for the host test suite."""

from importlib.metadata import PackageNotFoundError, version

import pytest
from packaging.version import Version


@pytest.fixture
def require_plugin_versions():
    """Skip optional integrations until their required plugin releases are installed."""
    def require(requirements: dict[str, str]) -> None:
        for package, minimum in requirements.items():
            try:
                installed = version(package)
            except PackageNotFoundError:
                pytest.skip(f"Optional integration requires {package}>={minimum}")
            if Version(installed) < Version(minimum):
                pytest.skip(
                    f"Optional integration requires {package}>={minimum}; installed {installed}"
                )

    return require
