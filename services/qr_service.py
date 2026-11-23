"""
QR code generation service.
Produces a branded PNG with the table number embedded.
"""
from __future__ import annotations

import io

import qrcode
from qrcode.image.pil import PilImage
from PIL import Image, ImageDraw, ImageFont


def generate_qr_png(
    url: str,
    table_number: int,
    *,
    cafe_name: str = "ChaiChowk",
) -> bytes:
    """
    Generate a branded QR code PNG and return raw bytes.

    Layout (top to bottom):
      - Cafe name label
      - QR code matrix
      - "Table N" label
      - URL hint (small text)
      - Copper accent bar
    """
    # ── QR matrix ────────────────────────────────────────────────────────────
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=10,
        border=4,
    )
    qr.add_data(url)
    qr.make(fit=True)

    fill_colour = (20, 16, 13)     # --bg-deep  #14100D
    back_colour = (244, 235, 221)  # --cream    #F4EBDD

    qr_img: PilImage = qr.make_image(fill_color=fill_colour, back_color=back_colour)
    qr_pil: Image.Image = qr_img.convert("RGB")
    qr_w, qr_h = qr_pil.size

    # ── Canvas ────────────────────────────────────────────────────────────────
    padding   = 24
    label_h   = 56
    footer_h  = 72
    canvas_w  = qr_w + padding * 2
    canvas_h  = qr_h + padding * 2 + label_h + footer_h

    canvas = Image.new("RGB", (canvas_w, canvas_h), color=back_colour)
    draw   = ImageDraw.Draw(canvas)

    # ── Fonts (system fallback; Pillow's default is always available) ─────────
    def _load_font(size: int) -> ImageFont.ImageFont:
        for path in (
            "/System/Library/Fonts/Helvetica.ttc",    # macOS
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",  # Linux
            "/Windows/Fonts/arial.ttf",               # Windows
        ):
            try:
                return ImageFont.truetype(path, size)
            except (IOError, OSError):
                pass
        return ImageFont.load_default()

    font_large  = _load_font(28)
    font_medium = _load_font(20)
    font_small  = _load_font(14)

    copper = (200, 119, 62)
    dark   = (20, 16, 13)
    muted  = (100, 85, 70)

    def _centered_x(text: str, font: ImageFont.ImageFont) -> int:
        bbox = draw.textbbox((0, 0), text, font=font)
        return (canvas_w - (bbox[2] - bbox[0])) // 2

    # Cafe name at top
    draw.text((_centered_x(cafe_name, font_large), padding), cafe_name, font=font_large, fill=copper)

    # QR code
    canvas.paste(qr_pil, (padding, label_h + padding))

    # Table number
    table_label = f"Table {table_number}"
    table_y     = label_h + padding + qr_h + 8
    draw.text((_centered_x(table_label, font_medium), table_y), table_label, font=font_medium, fill=dark)

    # URL hint
    url_y = table_y + 30
    draw.text((_centered_x(url, font_small), url_y), url, font=font_small, fill=muted)

    # Copper accent bar
    bar_y = canvas_h - 6
    draw.rectangle([(0, bar_y), (canvas_w, canvas_h)], fill=copper)

    buf = io.BytesIO()
    canvas.save(buf, format="PNG", optimize=True)
    return buf.getvalue()

