## Design Concept
This deck serves as a technical game design document and pitch for a specific level loop. It adopts a highly structured, analytical posture, prioritizing clarity, logic, and data density over flashy gaming aesthetics. The visual foundation borrows from Edward Tufte’s data-first minimalism and the Swiss International Style’s strict grid alignments, ensuring complex mechanics and economies are instantly legible. To avoid the exhausted "neon cyberpunk" or "arcade gaming" clichés, the design commits to an architectural blueprint aesthetic. The color story utilizes a steady, cool white and mineral temperature, anchored by a deep engineered blue-gray primary (#304C59) on a crisp paper-like background (#F4F7F6), with an amber accent (#C3955E) strictly reserved for economic variables and highlights. Typography employs the Plain serif set, projecting a sturdy, plain-spoken, and institutional voice that frames the game mechanics as serious design engineering.

## Visual Language
- **Imagery**: Photography focuses on realistic, architectural "modern ice snow street scenes" to provide environmental context for the level design; angles should be clean, often top-down or isometric, mimicking a city builder's perspective; lighting is crisp and daylight-balanced to maintain the blueprint/analytical tone.
- **Containers**: Whitespace-first for text and diagrams; when cards or panels are necessary for data grouping, they use a 0px corner radius (sharp corners) and a 1px solid stroke in the divider color, with absolutely no drop shadows or gradients. Framed images receive no stroke.
- **Icons**: Solid, utilitarian, and strictly functional; used only as wayfinding anchors for timeline steps, UI zones, or economic resources (e.g., currency).
- **Dataviz**: Tables use thin horizontal rules with no vertical dividers; charts employ flat, solid fills (primary blue-gray and secondary slate) with the amber accent used explicitly to highlight the chosen strategy's economic delta.
- **Motif**: A crisp, 1px horizontal rule in the primary color spanning the top margin of the flexible content zone on every page, grounding the architectural blueprint aesthetic.

## Layout Directives
- Global: 40px margins; page numbers at bottom-right; top motif placement; strict left-alignment for all body text and data columns.
- Cover: Centered title, one subtitle line, one meta line; no additional body text or page numbers.
- Table of Contents: Simple, left-aligned numbered list; no bare bullets.
- Section dividers: Section number, title, and a single lead line summarizing the section's purpose.
- Closing: Echo the cover's full-bleed layout; definitive closing statement with backup status, no standard body lists.
- Slide map:

| id | pattern | image layout | cutouts | density |
|---|---|---|---|---|
| cover | title, subtitle, and meta information | cover-full-bleed-center | none | low |
| loop | five-step process flow diagram | none | none | medium |
| opening | initial state description with reference view | side@left(modern ice snow city street corner top-down view) | none | high |
| timeline | operational timeline and conditions table | none | none | high |
| economy | strategy comparison and financial balance chart | none | none | high |
| rules | three hard rules list | none | none | medium |
| ui | UI constraints and scene reference | inset@right(modern ice snow street scene) | none | medium |
| accept | state machine diagram and acceptance criteria | none | none | high |
| closing | completion definition and repository status | full-bleed-center | none | low |

## Design Tokens
| token | hex | usage |
|---|---|---|
| primary | #304C59 | title accents, key shapes, top motif rule |
| body-text | #1C2326 | main reading text, headings, data labels |
| secondary-text | #5E696E | captions, footnotes, subtle metadata |
| background | #F4F7F6 | overall page canvas |
| surface | #E6ECEA | table headers, neutral card backgrounds |
| divider | #D0D8D6 | structural lines, sharp card borders, table rows |
| accent | #C3955E | economic highlights, key monetary deltas, key step indicators |
| accent-text | #886133 | accent for text under 24 px (added by the slides add-on: accent is 2.25:1 on surface) |
| chart-series-1 | #304C59 | primary data series (e.g., bypass path) |
| chart-series-2 | #88A0A8 | secondary data series (e.g., direct path) |
| chart-series-2-text | #546B73 | chart-series-2 for text under 24 px (added by the slides add-on: chart-series-2 is 2.29:1 on surface) |

| role | family | size (px) | color | applies_to |
|---|---|---|---|---|
| display | Noto Serif SC | 60–80 | body-text | cover titles |
| heading | Noto Serif SC | 36–44 | body-text | page titles |
| body | Noto Sans SC | 22–28 | body-text | paragraphs, bullet points, rules |
| data | Noto Sans SC | 22–28 | body-text | currency values, timeline markers, chart labels |
| caption | Noto Sans SC | 14–18 | secondary-text | meta info, table footnotes, page numbers |

## Guardrails
- Forbidden: Neon colors, dark "gamer" backgrounds, or any cyberpunk visual clichés.
- Forbidden: Gradients, drop shadows, or rounded corners on any UI element or container.
- Forbidden: Purely decorative game art that does not directly illustrate the architectural or UI requirements.
- Size floors: body ≥20px, caption ≥14px, table ≥14px, chart labels ≥16px.

## Color contrast
Checked by the slides add-on against the Colors table (WCAG contrast: text under 24 px — under 19 px at font-weight 700+ — needs 4.5:1; larger text and meaningful graphics need 3:1).
Text under 24 px uses only colors whose row says "any text" or the listed smaller-text variant (the -text rows added to the Colors table); card titles, subheads and labels under 24 px count as smaller text unless their font-weight is 700+. Keep the original accent hex for fills, lines, charts and large numerals. Text on a card, tag or icon tile filled with one of these colors uses the token its row gives "as a fill" — never another accent.

| token | hex | lowest contrast on the deck's backgrounds | text use |
|---|---|---|---|
| primary | #304C59 | 7.61:1 on surface | any text; as a fill, text on it: background (8.45:1) |
| body-text | #1C2326 | 13.31:1 on surface | any text |
| secondary-text | #5E696E | 4.71:1 on surface | any text |
| accent | #C3955E | 2.25:1 on surface | graphics and fills only; use #886133 (accent-text) for any text; as a fill, text on it: body-text (5.90:1) |
| chart-series-1 | #304C59 | 7.61:1 on surface | any text; as a fill, text on it: background (8.45:1) |
| chart-series-2 | #88A0A8 | 2.29:1 on surface | graphics and fills only; use #546B73 (chart-series-2-text) for any text; as a fill, text on it: body-text (5.79:1) |

## Image frames
Resolved by the slides add-on from the Slide map's image layout column — canvas 1280×720 px, x, y = top-left corner. Generate one image per frame with exactly the listed aspect_ratio and place each image in its own frame (cover-fit); never reuse one image for several frames. Text boxes are where the layout expects the page text; when a layout lists no title box, the page title goes at the top of its first text box, in the same column — page titles and source notes never run across an image frame. Overlay rows put text on the image: ask the image prompt to keep that text box calm and the subject elsewhere, then look at the generated image before writing the page and move the text block to where the image is actually quiet. On an overlay cover, keep that block vertically balanced wherever it goes — about equal room above and below it on its side (the full canvas height, or the calm band it moved into) and at least 60 px from the top and bottom edges. A scrim, fade or panel under that text takes its color from the area it covers — on a dark area the palette color closest to that area's hue (or the darkest text color) at about 0.7 opacity with white text, on a light area the page background color at about 0.8 with the darkest text color — never a color the image does not have.
A text box given as w×h is the column beside the image. Fill it in four steps: (1) estimate the content's height at the Text role sizes; (2) keep each group together — a heading with its lines, a prompt with its questions, a note directly under the group it explains — with about one line of space between groups; (3) if lines fill less than about 60% of the box width or the stack is well short of the box, raise sizes toward the top of each role's range, or set each group in a card as wide as the box; if room is still left, add one item the outline already supports (an example, a definition, a check question) or a small explanatory cutout; (4) center the whole stack vertically in the box. Never spread groups to the top, middle and bottom of the box, and never pin a single note to its bottom.

| id | layout | image frame(s): x, y, w×h → aspect_ratio | text box(es): x, y, w×h or width (lines) |
|---|---|---|---|
| cover | cover-full-bleed-center (overlay) | 0, 0, 1280×720 → 16:9 | 140, 108, 1000 wide — title (at most 2 lines, never one word on a line), one subtitle line, one meta line |
| opening | side@left | 0, 0, 480×720 → 2:3 | 540, 120, 680×544 |
| ui | inset@right | 748, 65, 472×590 → 4:5 | 60, 120, 600×535 |
| closing | full-bleed-center (overlay) | 0, 0, 1280×720 → 16:9 | 140, 120, 1000 wide (3 lines) |
