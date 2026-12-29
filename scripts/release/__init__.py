"""Stage release outputs on the destination filesystem."""

from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory


@contextmanager
def staged_directory(output: Path):
    """Publish a new directory only after all its contents pass validation."""
    if output.exists() or output.is_symlink():
        raise FileExistsError(f"Release destination already exists: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent, prefix=f".{output.name}.") as tmp:
        staged = Path(tmp) / output.name
        staged.mkdir()
        yield staged
        staged.rename(output)
