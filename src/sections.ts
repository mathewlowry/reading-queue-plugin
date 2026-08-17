/**
 * Locating and editing the two H2 sections the plugin cares about.
 *
 * Matching is deliberately strict about headings: the daily note also contains
 * the text "shared from apps" inside a `[[#shared from apps]]` link, and a
 * looser match would latch onto that instead of the real heading.
 */

export interface SectionBounds {
	/** Index of the `## Heading` line itself. */
	headingIndex: number;
	/** First line of the section body. */
	start: number;
	/** One past the last line of the body (exclusive). */
	end: number;
}

/** True for an H1 or H2 heading line — what ends a section. */
function isSectionBoundary(line: string): boolean {
	return /^#{1,2}\s/.test(line);
}

/**
 * Find an H2 section by its heading text (case-insensitive, trimmed).
 * Returns null when the heading is not present.
 */
export function findSection(lines: string[], headingText: string): SectionBounds | null {
	const wanted = headingText.trim().toLowerCase();

	let headingIndex = -1;
	for (let i = 0; i < lines.length; i++) {
		const match = /^##\s+(.+?)\s*$/.exec(lines[i]);
		if (match && match[1].trim().toLowerCase() === wanted) {
			headingIndex = i;
			break;
		}
	}
	if (headingIndex === -1) return null;

	let end = lines.length;
	for (let i = headingIndex + 1; i < lines.length; i++) {
		if (isSectionBoundary(lines[i])) {
			end = i;
			break;
		}
	}

	return { headingIndex, start: headingIndex + 1, end };
}

/**
 * Append lines to the end of a section's body, before any trailing blank
 * lines, so the gap before the next heading is preserved.
 */
export function appendToSection(
	lines: string[],
	bounds: SectionBounds,
	newLines: string[],
): string[] {
	if (newLines.length === 0) return lines.slice();

	let insertAt = bounds.end;
	while (insertAt > bounds.start && lines[insertAt - 1].trim() === "") {
		insertAt--;
	}

	const out = lines.slice();
	out.splice(insertAt, 0, ...newLines);
	return out;
}

/**
 * Collapse runs of two or more blank lines inside one section down to a single
 * blank line. Deleting a URL line usually strands its surrounding blanks; this
 * cleans that up without touching the rest of the note.
 */
export function tidyBlankRuns(lines: string[], bounds: SectionBounds): string[] {
	const head = lines.slice(0, bounds.start);
	const body = lines.slice(bounds.start, bounds.end);
	const tail = lines.slice(bounds.end);

	const tidied: string[] = [];
	let blankRun = 0;
	for (const line of body) {
		if (line.trim() === "") {
			blankRun++;
			if (blankRun > 1) continue;
		} else {
			blankRun = 0;
		}
		tidied.push(line);
	}

	return [...head, ...tidied, ...tail];
}
