#!/usr/bin/env python3
"""Validate App Store Connect Fastlane metadata and PrivacyInfo manifest template for Nova."""

from __future__ import annotations

import argparse
import plistlib
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

EXPECTED_BUNDLE_ID = "andrewbierman.nova"
EXPECTED_TEAM_ID = "666HGMV2LU"
EXPECTED_PRIVACY_URL = "https://biermancollective.com/privacy-policy"
EXPECTED_SUPPORT_URL = "https://github.com/andrew-bierman/nova/issues"

ASC_LIMITS: dict[str, tuple[int, int]] = {
    "name.txt": (1, 30),
    "subtitle.txt": (1, 30),
    "promotional_text.txt": (1, 170),
    "description.txt": (50, 4000),
    "keywords.txt": (1, 100),
    "release_notes.txt": (10, 4000),
}

VALID_ASC_CATEGORIES: frozenset[str] = frozenset(
    {
        "BOOKS",
        "BUSINESS",
        "DEVELOPER_TOOLS",
        "EDUCATION",
        "ENTERTAINMENT",
        "FINANCE",
        "FOOD_AND_DRINK",
        "GAMES",
        "GRAPHICS_AND_DESIGN",
        "HEALTH_AND_FITNESS",
        "LIFESTYLE",
        "MAGAZINES_AND_NEWSPAPERS",
        "MEDICAL",
        "MUSIC",
        "NAVIGATION",
        "NEWS",
        "PHOTO_AND_VIDEO",
        "PRODUCTIVITY",
        "REFERENCE",
        "SHOPPING",
        "SOCIAL_NETWORKING",
        "SPORTS",
        "TRAVEL",
        "UTILITIES",
        "WEATHER",
    }
)

VALID_PRIVACY_API_REASONS: dict[str, frozenset[str]] = {
    "NSPrivacyAccessedAPICategoryUserDefaults": frozenset({"CA92.1", "1C8F.1", "C56D.1", "AC6B.1"}),
    "NSPrivacyAccessedAPICategoryFileTimestamp": frozenset({"DDA9.1", "C617.1", "3B52.1", "0A2A.1"}),
    "NSPrivacyAccessedAPICategorySystemBootTime": frozenset({"35F9.1", "8FFB.1", "3D61.1"}),
    "NSPrivacyAccessedAPICategoryDiskSpace": frozenset({"85F4.1", "E174.1", "7D9E.1", "B728.1"}),
    "NSPrivacyAccessedAPICategoryActiveKeyboards": frozenset({"3EC4.1", "54BD.1"}),
}

PLACEHOLDER_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b(?:TODO|TBD|FIXME|XXX)\b"),
    re.compile(r"example\.com", re.IGNORECASE),
    re.compile(r"\{\{[^}]+\}\}"),
)


def _read_text(path: Path, errors: list[str]) -> str | None:
    if not path.is_file():
        errors.append(f"Missing required file: {path}")
        return None
    text = path.read_text(encoding="utf-8")
    stripped = text.strip()
    if not stripped:
        errors.append(f"File must not be empty: {path}")
        return None
    for pattern in PLACEHOLDER_PATTERNS:
        if pattern.search(stripped):
            errors.append(f"Placeholder token matched ({pattern.pattern}) in {path}")
    return stripped


def _validate_https_url(label: str, value: str, errors: list[str]) -> None:
    parsed = urlparse(value)
    if parsed.scheme != "https" or not parsed.netloc:
        errors.append(f"{label} must be a valid https:// URL, got: {value!r}")


def validate_keywords(raw: str, errors: list[str]) -> None:
    if len(raw) > 100:
        errors.append(f"keywords.txt exceeds 100 chars ({len(raw)} chars)")
    if "\n" in raw:
        errors.append("keywords.txt must be a single comma-separated line")
    parts = raw.split(",")
    seen: set[str] = set()
    for part in parts:
        if part != part.strip():
            errors.append(f"keywords.txt has wasted whitespace around comma near {part!r}")
        token = part.strip()
        if not token:
            errors.append("keywords.txt contains an empty keyword entry")
            continue
        lowered = token.lower()
        if lowered in seen:
            errors.append(f"keywords.txt contains duplicate keyword: {token!r}")
        seen.add(lowered)


def validate_privacy_manifest(manifest_path: Path, errors: list[str]) -> None:
    if not manifest_path.is_file():
        errors.append(f"Missing privacy manifest template: {manifest_path}")
        return
    try:
        with manifest_path.open("rb") as handle:
            data = plistlib.load(handle)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"Invalid XML plist in {manifest_path}: {exc}")
        return

    if not isinstance(data, dict):
        errors.append(f"Privacy manifest root must be a dictionary: {manifest_path}")
        return

    if data.get("NSPrivacyTracking") is not False:
        errors.append("NSPrivacyTracking must be boolean false for Nova (Data Not Collected)")
    if data.get("NSPrivacyTrackingDomains") != []:
        errors.append("NSPrivacyTrackingDomains must be an empty array")
    if data.get("NSPrivacyCollectedDataTypes") != []:
        errors.append("NSPrivacyCollectedDataTypes must be an empty array")

    api_types = data.get("NSPrivacyAccessedAPITypes")
    if not isinstance(api_types, list) or not api_types:
        errors.append("NSPrivacyAccessedAPITypes must be a non-empty array")
        return

    categories_found: dict[str, set[str]] = {}
    for idx, entry in enumerate(api_types):
        if not isinstance(entry, dict):
            errors.append(f"NSPrivacyAccessedAPITypes[{idx}] must be a dictionary")
            continue
        category = entry.get("NSPrivacyAccessedAPIType")
        reasons = entry.get("NSPrivacyAccessedAPITypeReasons")
        if category not in VALID_PRIVACY_API_REASONS:
            errors.append(f"Unknown NSPrivacyAccessedAPIType: {category!r}")
            continue
        if not isinstance(reasons, list) or not reasons:
            errors.append(f"NSPrivacyAccessedAPITypeReasons must be non-empty for {category}")
            continue
        allowed = VALID_PRIVACY_API_REASONS[category]
        for reason in reasons:
            if reason not in allowed:
                errors.append(f"Invalid reason {reason!r} for {category}")
        categories_found.setdefault(category, set()).update(reasons)

    ud_reasons = categories_found.get("NSPrivacyAccessedAPICategoryUserDefaults", set())
    if "CA92.1" not in ud_reasons:
        errors.append(
            "Privacy manifest must declare NSPrivacyAccessedAPICategoryUserDefaults with reason CA92.1"
        )


def validate_repo(root: Path) -> list[str]:
    errors: list[str] = []
    fastlane_dir = root / "fastlane"
    meta_dir = fastlane_dir / "metadata"
    locale_dir = meta_dir / "en-US"

    # Fastlane Appfile & Deliverfile
    appfile = _read_text(fastlane_dir / "Appfile", errors)
    if appfile is not None:
        if f'"{EXPECTED_BUNDLE_ID}"' not in appfile:
            errors.append(f"fastlane/Appfile must specify app_identifier {EXPECTED_BUNDLE_ID!r}")
        if f'"{EXPECTED_TEAM_ID}"' not in appfile:
            errors.append(f"fastlane/Appfile must specify team_id {EXPECTED_TEAM_ID!r}")

    deliverfile = _read_text(fastlane_dir / "Deliverfile", errors)
    if deliverfile is not None:
        if f'"{EXPECTED_BUNDLE_ID}"' not in deliverfile:
            errors.append(f"fastlane/Deliverfile must specify app_identifier {EXPECTED_BUNDLE_ID!r}")
        if "submit_for_review(false)" not in deliverfile:
            errors.append("fastlane/Deliverfile must default to submit_for_review(false)")

    # Locale text fields & ASC character limits
    for filename, (min_len, max_len) in ASC_LIMITS.items():
        content = _read_text(locale_dir / filename, errors)
        if content is None:
            continue
        if len(content) < min_len:
            errors.append(f"{filename} is too short ({len(content)} < {min_len} chars)")
        if len(content) > max_len:
            errors.append(f"{filename} exceeds ASC limit ({len(content)} > {max_len} chars)")
        if filename == "keywords.txt":
            validate_keywords(content, errors)

    # Canonical URLs
    privacy_url = _read_text(locale_dir / "privacy_url.txt", errors)
    if privacy_url is not None:
        _validate_https_url("privacy_url.txt", privacy_url, errors)
        if privacy_url != EXPECTED_PRIVACY_URL:
            errors.append(
                f"privacy_url.txt must match canonical {EXPECTED_PRIVACY_URL!r}, got {privacy_url!r}"
            )

    support_url = _read_text(locale_dir / "support_url.txt", errors)
    if support_url is not None:
        _validate_https_url("support_url.txt", support_url, errors)
        if support_url != EXPECTED_SUPPORT_URL:
            errors.append(
                f"support_url.txt must match canonical {EXPECTED_SUPPORT_URL!r}, got {support_url!r}"
            )

    marketing_url = _read_text(locale_dir / "marketing_url.txt", errors)
    if marketing_url is not None:
        _validate_https_url("marketing_url.txt", marketing_url, errors)

    # Top-level metadata files
    _read_text(meta_dir / "copyright.txt", errors)
    for cat_file in ("primary_category.txt", "secondary_category.txt"):
        cat = _read_text(meta_dir / cat_file, errors)
        if cat is not None and cat not in VALID_ASC_CATEGORIES:
            errors.append(f"{cat_file} has unsupported ASC category: {cat!r}")

    review_notes = _read_text(meta_dir / "review_information" / "notes.txt", errors)
    if review_notes is not None and EXPECTED_PRIVACY_URL not in review_notes:
        errors.append("review_information/notes.txt should reference the canonical privacy policy URL")

    # Cross-check against source-of-truth repo files when present
    app_config = root / "Shared (App)" / "AppConfig.swift"
    if app_config.is_file():
        config_text = app_config.read_text(encoding="utf-8")
        if EXPECTED_PRIVACY_URL not in config_text:
            errors.append("Shared (App)/AppConfig.swift drifted from canonical privacy policy URL")
        if EXPECTED_SUPPORT_URL not in config_text:
            errors.append("Shared (App)/AppConfig.swift drifted from canonical support URL")

    privacy_policy = root / "PRIVACY_POLICY.md"
    if privacy_policy.is_file():
        policy_text = privacy_policy.read_text(encoding="utf-8")
        if "biermancollective.com/privacy-policy" not in policy_text:
            errors.append("PRIVACY_POLICY.md missing canonical privacy URL reference")

    # PrivacyInfo manifest template
    validate_privacy_manifest(root / "docs" / "PrivacyInfo.xcprivacy.template", errors)

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="Repository root directory (defaults to parent of scripts/)",
    )
    args = parser.parse_args(argv)
    errors = validate_repo(args.root)
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print(f"OK: Nova App Store metadata and PrivacyInfo template valid under {args.root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
