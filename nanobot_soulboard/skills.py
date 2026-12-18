"""Skill loading and metadata helpers shared by soul runtimes, registry and per-soul endpoints."""

import os
from dataclasses import dataclass
from pathlib import Path

import yaml
from loguru import logger
from nanobot.agent.skills import _STRIP_SKILL_FRONTMATTER, SkillsLoader


class SoulSkillsLoader(SkillsLoader):
    """Skills loader for one soul that can leave out upstream's bundled skills.

    Upstream always scans its bundled skills folder (``nanobot/skills``): passing
    ``builtin_skills_dir=None`` falls back to it. Clearing ``builtin_skills`` after
    construction makes every lookup see only the soul's ``workspace/skills``.
    """

    def __init__(
        self,
        workspace: Path,
        *,
        include_bundled_skills: bool,
        disabled_skills: list[str] | None = None,
    ):
        super().__init__(workspace, disabled_skills=set(disabled_skills) if disabled_skills else None)
        if not include_bundled_skills:
            self.builtin_skills = None


@dataclass(frozen=True)
class SkillTextStats:
    """Simple SKILL.md text metrics."""

    char_count: int
    word_count: int
    line_count: int


def count_skill_md_text_stats(skill_dir: Path) -> SkillTextStats | None:
    """Return SKILL.md text metrics, or None if it can't be read."""
    skill_md = skill_dir / "SKILL.md"
    if not skill_md.is_file():
        return None
    try:
        content = skill_md.read_text(encoding="utf-8")
    except OSError:
        return None
    return count_text_stats(content)


def count_text_stats(text: str) -> SkillTextStats:
    """Return simple text metrics for an already-loaded SKILL.md body."""
    return SkillTextStats(
        char_count=len(text),
        word_count=len(text.split()),
        line_count=len(text.splitlines()),
    )


def parse_skill_metadata(skill_dir: Path) -> dict | None:
    """Parse SKILL.md frontmatter using nanobot's frontmatter regex.

    Returns the parsed dict, or None if the file/frontmatter is missing or unparseable.
    """
    skill_md = skill_dir / "SKILL.md"
    if not skill_md.is_file():
        return None
    try:
        content = skill_md.read_text(encoding="utf-8")
    except OSError:
        return None
    if not content.startswith("---"):
        return None
    match = _STRIP_SKILL_FRONTMATTER.match(content)
    if not match:
        return None
    try:
        parsed = yaml.safe_load(match.group(1))
    except yaml.YAMLError:
        return None
    if not isinstance(parsed, dict):
        return None
    return parsed


def skill_summary(skill_dir: Path) -> tuple[str, str | None]:
    """Return (name, description) for a skill directory.

    Falls back to the directory name when no frontmatter name is present.
    """
    meta = parse_skill_metadata(skill_dir) or {}
    name = str(meta.get("name") or skill_dir.name)
    description = meta.get("description")
    return name, str(description) if description is not None else None


@dataclass(frozen=True)
class DiscoveredSkill:
    """One skill discovered inside a pool."""

    pool_path: str
    pool_root: Path
    skill_dir: Path
    relative_path: str
    name: str
    description: str | None
    char_count: int | None
    word_count: int | None
    line_count: int | None


def _is_valid_skill_header(meta: dict | None) -> bool:
    """A skill header is valid when frontmatter parsed and has a non-empty name."""
    if not isinstance(meta, dict):
        return False
    name = meta.get("name")
    return isinstance(name, str) and name.strip() != ""


def discover_skills_in_pool(pool_path: str, pool_root: Path) -> list[DiscoveredSkill]:
    """Walk pool_root recursively for subdirectories with valid SKILL.md frontmatter.

    A skill is a subdirectory of the pool (the pool root itself is not a skill) that
    contains a SKILL.md whose YAML frontmatter parses and has a non-empty name field.
    Skill directories prune further descent. Invalid SKILL.md files are logged and
    skipped without halting discovery.
    """
    if not pool_root.is_dir():
        return []
    discovered: list[DiscoveredSkill] = []
    for current, dirs, files in os.walk(pool_root, followlinks=False):
        cur_path = Path(current)
        dirs.sort()
        if cur_path == pool_root:
            continue
        if "SKILL.md" not in files:
            continue
        meta = parse_skill_metadata(cur_path)
        if not _is_valid_skill_header(meta):
            logger.warning(
                "Skipping skill at {}: SKILL.md has no valid frontmatter or missing 'name' field",
                cur_path,
            )
            dirs[:] = []
            continue
        assert meta is not None
        relative = cur_path.relative_to(pool_root).as_posix()
        description = meta.get("description")
        stats = count_skill_md_text_stats(cur_path)
        discovered.append(
            DiscoveredSkill(
                pool_path=pool_path,
                pool_root=pool_root,
                skill_dir=cur_path,
                relative_path=relative,
                name=str(meta["name"]).strip(),
                description=str(description) if description is not None else None,
                char_count=stats.char_count if stats is not None else None,
                word_count=stats.word_count if stats is not None else None,
                line_count=stats.line_count if stats is not None else None,
            )
        )
        dirs[:] = []
    discovered.sort(key=lambda s: s.relative_path)
    return discovered
