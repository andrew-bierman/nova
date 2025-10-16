#!/usr/bin/env python3
"""
Generate App Store screenshots for Nova Safari Extension
Required: pip install pillow
"""

from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os
import math

# App Store required dimensions
DIMENSIONS = [
    (1280, 800),   # MacBook Air 13"
    (1440, 900),   # MacBook Pro 14"
    (2560, 1600),  # MacBook Pro 13"
    (2880, 1800),  # MacBook Pro 15"
]

# Marketing copy for different screenshots
SCREENSHOTS = [
    {
        "title": "AI-Powered Search",
        "subtitle": "Right in Your New Tab",
        "description": "Get instant answers with Perplexity AI integration",
        "gradient": ["#667eea", "#764ba2"],
        "accent": "#f093fb"
    },
    {
        "title": "Beautiful New Tab",
        "subtitle": "Designed for Focus",
        "description": "Clean, minimal interface that adapts to your workflow",
        "gradient": ["#f093fb", "#f5576c"],
        "accent": "#667eea"
    },
    {
        "title": "Smart Collections",
        "subtitle": "Organize Your Research",
        "description": "Save and categorize your searches effortlessly",
        "gradient": ["#4facfe", "#00f2fe"],
        "accent": "#f093fb"
    },
    {
        "title": "Privacy First",
        "subtitle": "Your Data Stays Yours",
        "description": "All settings and history stored locally on your device",
        "gradient": ["#43e97b", "#38f9d7"],
        "accent": "#4facfe"
    },
    {
        "title": "Instant Summaries",
        "subtitle": "Understand Any Page",
        "description": "Get AI-powered summaries of any webpage with one click",
        "gradient": ["#fa709a", "#fee140"],
        "accent": "#43e97b"
    },
    {
        "title": "Three Search Modes",
        "subtitle": "Smart • AI • Web",
        "description": "Choose the perfect search mode for any query",
        "gradient": ["#30cfd0", "#330867"],
        "accent": "#fa709a"
    }
]

def hex_to_rgb(hex_color):
    """Convert hex color to RGB tuple."""
    hex_color = hex_color.lstrip('#')
    return tuple(int(hex_color[i:i+2], 16) for i in (0, 2, 4))

def create_gradient_background(width, height, color1, color2):
    """Create a diagonal gradient background."""
    base = Image.new('RGB', (width, height), color1)
    top = Image.new('RGB', (width, height), color2)
    mask = Image.new('L', (width, height))
    mask_data = []
    
    for y in range(height):
        for x in range(width):
            # Diagonal gradient
            value = int(255 * (x + y) / (width + height))
            mask_data.append(value)
    
    mask.putdata(mask_data)
    base.paste(top, (0, 0), mask)
    return base

def add_floating_shapes(img, accent_color):
    """Add decorative floating shapes."""
    draw = ImageDraw.Draw(img, 'RGBA')
    width, height = img.size
    
    # Add semi-transparent circles
    positions = [
        (width * 0.1, height * 0.2, 150),
        (width * 0.8, height * 0.3, 100),
        (width * 0.7, height * 0.7, 120),
        (width * 0.2, height * 0.8, 80),
    ]
    
    for x, y, radius in positions:
        # Create semi-transparent accent circles
        draw.ellipse(
            [(x - radius, y - radius), (x + radius, y + radius)],
            fill=(*accent_color, 30)
        )

def create_browser_mockup(draw, x, y, width, height):
    """Create a simple browser window mockup."""
    # Browser window
    draw.rounded_rectangle(
        [(x, y), (x + width, y + height)],
        radius=20,
        fill=(255, 255, 255, 240),
        outline=(200, 200, 200),
        width=2
    )
    
    # Browser toolbar
    toolbar_height = 60
    draw.rectangle(
        [(x, y), (x + width, y + toolbar_height)],
        fill=(245, 245, 245, 240)
    )
    
    # Traffic lights
    for i, color in enumerate([(255, 95, 86), (255, 189, 46), (40, 205, 65)]):
        draw.ellipse(
            [(x + 20 + i * 25, y + 20), (x + 40 + i * 25, y + 40)],
            fill=color
        )
    
    # URL bar
    draw.rounded_rectangle(
        [(x + 150, y + 15), (x + width - 20, y + 45)],
        radius=5,
        fill=(255, 255, 255),
        outline=(220, 220, 220)
    )
    
    # Nova icon and new tab indication
    return x, y + toolbar_height, width, height - toolbar_height

def add_nova_content(draw, x, y, width, height, screenshot_info):
    """Add Nova extension content mockup."""
    # Search bar
    search_y = y + height * 0.3
    search_width = min(600, width * 0.6)
    search_x = x + (width - search_width) / 2
    
    draw.rounded_rectangle(
        [(search_x, search_y), (search_x + search_width, search_y + 50)],
        radius=25,
        fill=(255, 255, 255),
        outline=(220, 220, 220),
        width=2
    )
    
    # Search modes
    modes = ["Smart", "AI", "Web"]
    mode_y = search_y + 80
    mode_width = 80
    total_modes_width = len(modes) * mode_width + (len(modes) - 1) * 20
    mode_x = x + (width - total_modes_width) / 2
    
    for i, mode in enumerate(modes):
        mx = mode_x + i * (mode_width + 20)
        # Highlight middle mode (AI)
        if i == 1:
            draw.rounded_rectangle(
                [(mx, mode_y), (mx + mode_width, mode_y + 35)],
                radius=17,
                fill=hex_to_rgb(screenshot_info["accent"])
            )
        else:
            draw.rounded_rectangle(
                [(mx, mode_y), (mx + mode_width, mode_y + 35)],
                radius=17,
                outline=(200, 200, 200),
                width=2
            )

def add_text_overlay(draw, width, height, screenshot_info):
    """Add marketing text overlay."""
    # Try to use system font, fallback to default
    try:
        title_font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 72)
        subtitle_font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 36)
        desc_font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 24)
    except:
        # Fallback to default font
        title_font = ImageFont.load_default()
        subtitle_font = ImageFont.load_default()
        desc_font = ImageFont.load_default()
    
    # Title
    title_bbox = draw.textbbox((0, 0), screenshot_info["title"], font=title_font)
    title_width = title_bbox[2] - title_bbox[0]
    draw.text(
        ((width - title_width) / 2, height * 0.1),
        screenshot_info["title"],
        fill=(255, 255, 255),
        font=title_font
    )
    
    # Subtitle
    subtitle_bbox = draw.textbbox((0, 0), screenshot_info["subtitle"], font=subtitle_font)
    subtitle_width = subtitle_bbox[2] - subtitle_bbox[0]
    draw.text(
        ((width - subtitle_width) / 2, height * 0.18),
        screenshot_info["subtitle"],
        fill=(255, 255, 255, 230),
        font=subtitle_font
    )
    
    # Description at bottom
    desc_bbox = draw.textbbox((0, 0), screenshot_info["description"], font=desc_font)
    desc_width = desc_bbox[2] - desc_bbox[0]
    draw.text(
        ((width - desc_width) / 2, height * 0.85),
        screenshot_info["description"],
        fill=(255, 255, 255, 200),
        font=desc_font
    )

def generate_screenshot(width, height, screenshot_info, index):
    """Generate a single screenshot."""
    # Create gradient background
    img = create_gradient_background(
        width, height,
        hex_to_rgb(screenshot_info["gradient"][0]),
        hex_to_rgb(screenshot_info["gradient"][1])
    )
    
    # Add decorative elements
    add_floating_shapes(img, hex_to_rgb(screenshot_info["accent"]))
    
    # Create drawing context with alpha support
    img = img.convert('RGBA')
    draw = ImageDraw.Draw(img, 'RGBA')
    
    # Add browser mockup
    browser_width = width * 0.7
    browser_height = height * 0.5
    browser_x = (width - browser_width) / 2
    browser_y = height * 0.28
    
    content_x, content_y, content_width, content_height = create_browser_mockup(
        draw, browser_x, browser_y, browser_width, browser_height
    )
    
    # Add Nova content
    add_nova_content(draw, content_x, content_y, content_width, content_height, screenshot_info)
    
    # Add marketing text
    add_text_overlay(draw, width, height, screenshot_info)
    
    # Convert back to RGB for saving
    img = img.convert('RGB')
    
    return img

def main():
    """Generate all screenshots."""
    output_dir = "app_store_screenshots"
    os.makedirs(output_dir, exist_ok=True)
    
    for dim_index, (width, height) in enumerate(DIMENSIONS):
        dim_folder = f"{output_dir}/{width}x{height}"
        os.makedirs(dim_folder, exist_ok=True)
        
        for screenshot_index, screenshot_info in enumerate(SCREENSHOTS):
            img = generate_screenshot(width, height, screenshot_info, screenshot_index)
            
            filename = f"{dim_folder}/screenshot_{screenshot_index + 1:02d}_{screenshot_info['title'].replace(' ', '_').lower()}.png"
            img.save(filename, 'PNG', quality=95)
            print(f"✅ Generated: {filename}")
    
    print(f"\n🎉 Successfully generated {len(DIMENSIONS) * len(SCREENSHOTS)} screenshots!")
    print(f"📁 Screenshots saved in: {output_dir}/")
    print("\nNext steps:")
    print("1. Review the generated screenshots")
    print("2. Upload to App Store Connect")
    print("3. Arrange in desired order")
    print("4. Add app previews if needed")

if __name__ == "__main__":
    # Check for required library
    try:
        import PIL
    except ImportError:
        print("❌ Pillow library not installed.")
        print("Run: pip install pillow")
        exit(1)
    
    main()