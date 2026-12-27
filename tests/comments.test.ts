import { describe, expect, it } from "vitest";
import { commentStats, stripComments, toggleBlockComment, toggleLineComment } from "#/lib/comments";
import { renderMarkdown } from "#/lib/markdown";

describe("resume comments", () => {
	it("hides inline, whole-line and multi-line comments without splitting lists", () => {
		const source = "- one\n<!-- - two -->\n- three <!-- why -->\n<!--\n- four\n-->\n- five";
		expect(stripComments(source)).toBe("- one\n- three \n- five");
		const html = renderMarkdown(source);
		expect(html.match(/<ul>/g)).toHaveLength(1);
		expect(html).not.toMatch(/two|four|why|&lt;!--/);
	});

	it("never lets a comment run past its own end", () => {
		expect(stripComments("<!-- a\nb --> keep\n<!-- c -->")).toBe(" keep\n");
	});

	it("hides everything after a comment that is never closed, and says so", () => {
		expect(stripComments("keep\n<!-- open\nhidden")).toBe("keep\n");
		expect(commentStats("a <!-- x --> b <!-- y")).toEqual({ count: 1, unclosed: true });
		expect(commentStats("<!-- x -->\n<!-- y -->")).toEqual({ count: 2, unclosed: false });
	});

	it("keeps single line breaks, so a skills section can be several lines", () => {
		expect(renderMarkdown("**Languages:** Go\n**Tools:** Docker")).toBe(
			"<p><strong>Languages:</strong> Go<br><strong>Tools:</strong> Docker</p>\n",
		);
	});

	it("still shows other raw HTML as text", () => {
		expect(renderMarkdown("<script>alert(1)</script>")).toContain("&lt;script&gt;");
	});
});

describe("comment shortcuts", () => {
	it("comments out each selected line, keeping indentation and blank lines", () => {
		const text = "# Name\n  - a\n\n  - b\nend";
		const edit = toggleLineComment(text, 8, 18);
		expect(edit.text).toBe("# Name\n  <!-- - a -->\n\n  <!-- - b -->\nend");
		expect(edit.text.slice(edit.start, edit.end)).toBe("  <!-- - a -->\n\n  <!-- - b -->");
	});

	it("uncomments when every selected line is commented, and round-trips", () => {
		const text = "a\nb\nc";
		const on = toggleLineComment(text, 0, 3);
		expect(on.text).toBe("<!-- a -->\n<!-- b -->\nc");
		expect(toggleLineComment(on.text, on.start, on.end).text).toBe(text);
	});

	it("does not take the next line when a selection ends at its start", () => {
		expect(toggleLineComment("a\nb", 0, 2).text).toBe("<!-- a -->\nb");
	});

	it("keeps a plain cursor on the same character", () => {
		const on = toggleLineComment("hello", 2, 2);
		expect(on.text).toBe("<!-- hello -->");
		expect(on.start).toBe(7);
		const off = toggleLineComment(on.text, on.start, on.start);
		expect(off.text).toBe("hello");
		expect(off.start).toBe(2);
	});

	it("starts a note on an empty line with the cursor inside", () => {
		const edit = toggleLineComment("a\n\nb", 2, 2);
		expect(edit.text).toBe("a\n<!--  -->\nb");
		expect(edit.start).toBe(7);
	});

	it("wraps lines in one block comment and removes it from inside", () => {
		const text = "a\nb\nc\nd";
		const on = toggleBlockComment(text, 2, 5);
		expect(on.text).toBe("a\n<!--\nb\nc\n-->\nd");
		expect(on.text.slice(on.start, on.end)).toBe("b\nc");
		expect(toggleBlockComment(on.text, 9, 9).text).toBe(text);
	});

	it("removes an inline comment the cursor is in", () => {
		expect(toggleBlockComment("x <!-- note --> y", 9, 9).text).toBe("x note y");
	});
});
