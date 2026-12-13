"""Create synthetic PDFs for the live server PDF-tool tests."""

from pathlib import Path

import pymupdf


FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "pdf"


def build_invoice():
    with pymupdf.open() as document:
        page = document.new_page(width=595, height=420)
        page.insert_text((48, 55), "Invoice ATL-TEST-01", fontsize=20)
        page.insert_text((48, 85), "Reference: NIGHTJAR", fontsize=12)
        page.insert_text((48, 108), "Email: ada@example.com", fontsize=12)
        page.insert_text((48, 131), "Phone: +1 (202) 555-7946", fontsize=12)

        for x in (48, 208, 288, 368):
            page.draw_line((x, 156), (x, 234))
        for y in (156, 182, 208, 234):
            page.draw_line((48, y), (368, y))
        rows = (
            ("Item", "Quantity", "Amount"),
            ("Paper", "2", "12.00"),
            ("Pens", "3", "9.00"),
        )
        for y, row in zip((173, 199, 225), rows):
            for x, value in zip((58, 218, 298), row):
                page.insert_text((x, y), value, fontsize=11)

        width, height = 240, 160
        samples = bytes(
            value
            for y in range(height)
            for x in range(width)
            for value in (x, y, (x + y) % 256)
        )
        image = pymupdf.Pixmap(pymupdf.csRGB, width, height, samples, False)
        page.insert_image(pymupdf.Rect(48, 252, 228, 372), pixmap=image)
        document.save(FIXTURES / "pii-table-image.pdf")


def build_scan():
    with pymupdf.open() as source, pymupdf.open() as document:
        page = source.new_page(width=595, height=220)
        page.insert_text((48, 70), "Quarterly report", fontsize=30)
        page.insert_text((48, 112), "This page has no embedded text layer.", fontsize=16)
        image = page.get_pixmap(dpi=180, alpha=False)
        document.new_page(width=595, height=220).insert_image(page.rect, pixmap=image)
        document.save(FIXTURES / "scanned-text.pdf", deflate=True)


if __name__ == "__main__":
    build_invoice()
    build_scan()
