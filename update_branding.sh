#!/bin/bash

# Script to update app branding in Xcode project
# Usage: ./update_branding.sh "New App Name"

if [ $# -eq 0 ]; then
    echo "Usage: ./update_branding.sh \"New App Name\""
    echo "Example: ./update_branding.sh \"Nova Wave Search\""
    exit 1
fi

NEW_NAME="$1"
PROJECT_FILE="Nova.xcodeproj/project.pbxproj"

echo "Updating branding to: $NEW_NAME"

# Backup the project file
cp "$PROJECT_FILE" "$PROJECT_FILE.backup"

# Update all INFOPLIST_KEY_CFBundleDisplayName entries
sed -i '' "s/INFOPLIST_KEY_CFBundleDisplayName = \"[^\"]*\"/INFOPLIST_KEY_CFBundleDisplayName = \"$NEW_NAME\"/g" "$PROJECT_FILE"

echo "✅ Updated Xcode project display names"

# Update BrandConfig.swift
BRAND_CONFIG="Shared (App)/BrandConfig.swift"
sed -i '' "s/static let appName = \"[^\"]*\"/static let appName = \"$NEW_NAME\"/g" "$BRAND_CONFIG"

# Extract short name (first two words)
SHORT_NAME=$(echo "$NEW_NAME" | awk '{print $1" "$2}')
sed -i '' "s/static let appNameShort = \"[^\"]*\"/static let appNameShort = \"$SHORT_NAME\"/g" "$BRAND_CONFIG"

echo "✅ Updated BrandConfig.swift"
echo ""
echo "🎯 Branding updated to: $NEW_NAME"
echo ""
echo "Next steps:"
echo "1. Build and test the app in Xcode"
echo "2. Update App Store Connect metadata to match"
echo "3. Submit for review"
echo ""
echo "If you need to revert: mv $PROJECT_FILE.backup $PROJECT_FILE"