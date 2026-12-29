#!/usr/bin/env python3
"""Unit tests for scripts/validate_store_metadata.py."""

from __future__ import annotations

import plistlib
import shutil
import tempfile
import unittest
from pathlib import Path

import validate_store_metadata as validator

REPO_ROOT = Path(__file__).resolve().parents[1]


class ValidateStoreMetadataTests(unittest.TestCase):
    def _copy_valid_fixture(self, tmp: Path) -> Path:
        shutil.copytree(REPO_ROOT / "fastlane", tmp / "fastlane")
        (tmp / "docs").mkdir(parents=True, exist_ok=True)
        shutil.copy2(
            REPO_ROOT / "docs" / "PrivacyInfo.xcprivacy.template",
            tmp / "docs" / "PrivacyInfo.xcprivacy.template",
        )
        return tmp

    def test_live_repository_passes(self) -> None:
        errors = validator.validate_repo(REPO_ROOT)
        self.assertEqual(errors, [], f"Unexpected validation errors: {errors}")

    def test_name_and_subtitle_length_limits(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = self._copy_valid_fixture(Path(raw))
            (root / "fastlane/metadata/en-US/name.txt").write_text("X" * 31 + "\n", encoding="utf-8")
            (root / "fastlane/metadata/en-US/subtitle.txt").write_text("Y" * 31 + "\n", encoding="utf-8")
            errors = validator.validate_repo(root)
            self.assertTrue(any("name.txt exceeds ASC limit" in e for e in errors), errors)
            self.assertTrue(any("subtitle.txt exceeds ASC limit" in e for e in errors), errors)

    def test_keywords_validation_catches_duplicates_spaces_and_length(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = self._copy_valid_fixture(Path(raw))
            (root / "fastlane/metadata/en-US/keywords.txt").write_text(
                "safari, ai, Safari, " + "k" * 90 + "\n", encoding="utf-8"
            )
            errors = validator.validate_repo(root)
            self.assertTrue(any("exceeds 100 chars" in e for e in errors), errors)
            self.assertTrue(any("wasted whitespace" in e for e in errors), errors)
            self.assertTrue(any("duplicate keyword" in e for e in errors), errors)

    def test_canonical_urls_enforced(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = self._copy_valid_fixture(Path(raw))
            (root / "fastlane/metadata/en-US/privacy_url.txt").write_text(
                "http://insecure.invalid/privacy\n", encoding="utf-8"
            )
            (root / "fastlane/metadata/en-US/support_url.txt").write_text(
                "https://github.com/andrew-bierman/wrong/issues\n", encoding="utf-8"
            )
            errors = validator.validate_repo(root)
            self.assertTrue(any("privacy_url.txt must be a valid https://" in e for e in errors), errors)
            self.assertTrue(any("support_url.txt must match canonical" in e for e in errors), errors)

    def test_placeholder_detection(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = self._copy_valid_fixture(Path(raw))
            (root / "fastlane/metadata/en-US/release_notes.txt").write_text(
                "• TODO replace before release\n", encoding="utf-8"
            )
            errors = validator.validate_repo(root)
            self.assertTrue(any("Placeholder token" in e for e in errors), errors)

    def test_invalid_category_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = self._copy_valid_fixture(Path(raw))
            (root / "fastlane/metadata/primary_category.txt").write_text("NOT_A_CATEGORY\n", encoding="utf-8")
            errors = validator.validate_repo(root)
            self.assertTrue(any("unsupported ASC category" in e for e in errors), errors)

    def test_privacy_manifest_checks_tracking_and_reasons(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = self._copy_valid_fixture(Path(raw))
            bad_plist = {
                "NSPrivacyTracking": True,
                "NSPrivacyTrackingDomains": ["tracker.invalid"],
                "NSPrivacyCollectedDataTypes": [],
                "NSPrivacyAccessedAPITypes": [
                    {
                        "NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategoryUserDefaults",
                        "NSPrivacyAccessedAPITypeReasons": ["BAD.1"],
                    }
                ],
            }
            manifest = root / "docs/PrivacyInfo.xcprivacy.template"
            with manifest.open("wb") as handle:
                plistlib.dump(bad_plist, handle)
            errors = validator.validate_repo(root)
            self.assertTrue(any("NSPrivacyTracking must be boolean false" in e for e in errors), errors)
            self.assertTrue(any("NSPrivacyTrackingDomains must be an empty array" in e for e in errors), errors)
            self.assertTrue(any("Invalid reason 'BAD.1'" in e for e in errors), errors)
            self.assertTrue(any("reason CA92.1" in e for e in errors), errors)

    def test_missing_file_reported(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = self._copy_valid_fixture(Path(raw))
            (root / "fastlane/metadata/en-US/description.txt").unlink()
            errors = validator.validate_repo(root)
            self.assertTrue(any("Missing required file" in e and "description.txt" in e for e in errors), errors)


if __name__ == "__main__":
    unittest.main()
