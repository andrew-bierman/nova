#!/usr/bin/env python3
"""
Generate app icons for Nova in all required sizes for iOS and macOS
"""

import os
import subprocess
from pathlib import Path

# Icon sizes needed for the app
ICON_SIZES = [
    # iOS
    (1024, "icon-1024.png"),
    
    # macOS
    (16, "icon-16.png"),
    (32, "icon-32.png"),
    (64, "icon-64.png"),
    (128, "icon-128.png"),
    (256, "icon-256.png"),
    (512, "icon-512.png"),
    
    # Extension icons (for manifest)
    (48, "icon-48.png"),
    (96, "icon-96.png"),
]

def generate_icons():
    """Generate all icon sizes from the SVG source"""
    
    # Paths
    script_dir = Path(__file__).parent
    svg_path = script_dir / "Shared (App)" / "Resources" / "nova-icon.svg"
    app_icon_dir = script_dir / "Shared (App)" / "Assets.xcassets" / "AppIcon.appiconset"
    extension_icon_dir = script_dir / "Shared (Extension)" / "Resources" / "images"
    
    # Create directories if they don't exist
    app_icon_dir.mkdir(parents=True, exist_ok=True)
    extension_icon_dir.mkdir(parents=True, exist_ok=True)
    
    if not svg_path.exists():
        print(f"Error: SVG file not found at {svg_path}")
        return
    
    print(f"Generating icons from {svg_path}")
    
    for size, filename in ICON_SIZES:
        # Determine output directory
        if filename.startswith("icon-") and size in [48, 96, 128, 256, 512]:
            # Extension icons
            output_path = extension_icon_dir / filename
        else:
            # App icons
            output_path = app_icon_dir / filename
        
        # Generate PNG using ImageMagick or rsvg-convert
        try:
            # Try rsvg-convert first (better quality)
            cmd = [
                "rsvg-convert",
                "-w", str(size),
                "-h", str(size),
                str(svg_path),
                "-o", str(output_path)
            ]
            subprocess.run(cmd, check=True, capture_output=True)
            print(f"✓ Generated {filename} ({size}x{size})")
        except (subprocess.CalledProcessError, FileNotFoundError):
            try:
                # Fallback to ImageMagick
                cmd = [
                    "convert",
                    "-background", "none",
                    "-resize", f"{size}x{size}",
                    str(svg_path),
                    str(output_path)
                ]
                subprocess.run(cmd, check=True, capture_output=True)
                print(f"✓ Generated {filename} ({size}x{size})")
            except (subprocess.CalledProcessError, FileNotFoundError):
                print(f"✗ Failed to generate {filename} - install rsvg-convert or ImageMagick")
                print("  brew install librsvg  # for rsvg-convert")
                print("  brew install imagemagick  # for convert")
    
    # Update Contents.json with filenames
    update_contents_json(app_icon_dir)
    
    print("\n✅ Icon generation complete!")

def update_contents_json(app_icon_dir):
    """Update Contents.json with the generated icon filenames"""
    import json
    
    contents_path = app_icon_dir / "Contents.json"
    
    # Read existing contents
    with open(contents_path, 'r') as f:
        contents = json.load(f)
    
    # Map sizes to filenames
    size_map = {
        "16x16": {"1x": "icon-16.png", "2x": "icon-32.png"},
        "32x32": {"1x": "icon-32.png", "2x": "icon-64.png"},
        "128x128": {"1x": "icon-128.png", "2x": "icon-256.png"},
        "256x256": {"1x": "icon-256.png", "2x": "icon-512.png"},
        "512x512": {"1x": "icon-512.png", "2x": "icon-1024.png"},
        "1024x1024": "icon-1024.png"
    }
    
    # Update images with filenames
    for image in contents["images"]:
        size = image.get("size")
        scale = image.get("scale", "1x")
        
        if size in size_map:
            if isinstance(size_map[size], dict):
                if scale in size_map[size]:
                    image["filename"] = size_map[size][scale]
            else:
                image["filename"] = size_map[size]
    
    # Write updated contents
    with open(contents_path, 'w') as f:
        json.dump(contents, f, indent=2)
    
    print(f"✓ Updated {contents_path}")

if __name__ == "__main__":
    generate_icons()