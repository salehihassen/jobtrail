// Resume comments are ordinary Markdown/HTML comments: <!-- like this -->.
// They can sit inside a line, cover whole lines, or span several lines, and
// they never reach the preview, the PDF, list previews or the AI.

// A comment that cannot run past its own closing marker.
const comment = "<!--(?:(?!-->)[\\s\\S])*?-->";
const wholeLines = new RegExp(`^[ \\t]*${comment}[ \\t]*(?:\\r?\\n|$)`, "gm");
const inline = new RegExp(comment, "g");
const unclosed = /<!--[\s\S]*$/;

export function stripComments(source: string): string {
	// Whole-line comments go with their line break so lists and paragraphs
	// around them stay joined.
	return source.replace(wholeLines, "").replace(inline, "").replace(unclosed, "");
}

export function commentStats(source: string) {
	const closed = source.match(inline)?.length ?? 0;
	return { count: closed, unclosed: unclosed.test(source.replace(inline, "")) };
}

export type Edit = { text: string; start: number; end: number };

// The full lines a selection touches. A selection that ends at the very start
// of a line does not include that line, as in code editors.
function lineRange(text: string, start: number, end: number) {
	const from = text.lastIndexOf("\n", start - 1) + 1;
	const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
	const newline = text.indexOf("\n", last);
	return { from, to: newline === -1 ? text.length : newline };
}

function lineAt(text: string, index: number) {
	const newline = text.indexOf("\n", index);
	return { from: text.lastIndexOf("\n", index - 1) + 1, to: newline === -1 ? text.length : newline };
}

const lineComment = /^(\s*)<!--\s?(.*?)\s?-->\s*$/;

// Ctrl/⌘+/ : comment out each selected line, or uncomment them when all are
// already commented. On an empty line it starts a note with the cursor inside.
export function toggleLineComment(text: string, start: number, end: number): Edit {
	const { from, to } = lineRange(text, start, end);
	const lines = text.slice(from, to).split("\n");
	const filled = lines.filter((line) => line.trim());
	const splice = (replacement: string, caret?: number): Edit => ({
		text: text.slice(0, from) + replacement + text.slice(to),
		start: caret ?? from,
		end: caret ?? from + replacement.length,
	});

	if (!filled.length) {
		const indent = lines[0]?.match(/^\s*/)?.[0] ?? "";
		return splice(`${indent}<!--  -->`, from + indent.length + 5);
	}

	const uncomment = filled.every((line) => lineComment.test(line));
	const next = lines.map((line) => {
		if (!line.trim()) return line;
		if (uncomment) return line.replace(lineComment, "$1$2");
		if (lineComment.test(line)) return line;
		const indent = line.match(/^\s*/)?.[0] ?? "";
		return `${indent}<!-- ${line.slice(indent.length)} -->`;
	});
	const replacement = next.join("\n");

	// With a plain cursor on one line, keep it on the same character.
	if (start === end && lines.length === 1) {
		const line = lines[0] ?? "";
		const indent = line.match(/^\s*/)?.[0].length ?? 0;
		const shift = uncomment ? -((line.match(/^\s*<!--\s?/)?.[0].length ?? indent) - indent) : 5;
		const caret = start - from < indent ? start : Math.max(from + indent, start + shift);
		return splice(replacement, Math.min(caret, from + replacement.length));
	}
	return splice(replacement);
}

// Ctrl/⌘+Shift+/ : wrap the selected lines in one multi-line comment, or
// remove the comment the cursor is in.
export function toggleBlockComment(text: string, start: number, end: number): Edit {
	const open = text.lastIndexOf("<!--", start);
	const close = open === -1 ? -1 : text.indexOf("-->", open + 4);
	const lastClose = text.lastIndexOf("-->", start - 1);
	const inside = open !== -1 && close !== -1 && lastClose < open && end <= close + 3;
	if (inside) {
		// A marker alone on its line takes the line with it; otherwise it takes one padding space.
		const openLine = lineAt(text, open);
		const ownOpen = text.slice(openLine.from, openLine.to).trim() === "<!--";
		const openFrom = ownOpen ? openLine.from : open;
		const openTo = ownOpen ? Math.min(openLine.to + 1, text.length) : open + (text[open + 4] === " " ? 5 : 4);
		const closeLine = lineAt(text, close);
		const ownClose = closeLine.from >= openTo && text.slice(closeLine.from, closeLine.to).trim() === "-->";
		const closeFrom = ownClose
			? closeLine.from - 1
			: text[close - 1] === " " && close - 1 >= openTo
				? close - 1
				: close;
		const closeTo = ownClose ? closeLine.to : close + 3;
		const body = text.slice(openTo, closeFrom);
		return {
			text: text.slice(0, openFrom) + body + text.slice(closeTo),
			start: openFrom,
			end: openFrom + body.length,
		};
	}
	const { from, to } = lineRange(text, start, end);
	const body = text.slice(from, to);
	return {
		text: `${text.slice(0, from)}<!--\n${body}\n-->${text.slice(to)}`,
		start: from + 5,
		end: from + 5 + body.length,
	};
}
