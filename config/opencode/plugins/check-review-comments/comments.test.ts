import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { changedLines, collectComments, findMarkers, formatComment, MARKER, PROMPT_HEADER, removeMarkers } from "./comments"

// The marker is interpolated so this file never contains a real marker comment.
const OC = MARKER
const all = () => true
const texts = (source: string) => findMarkers(source.split("\n"), all).map((marker) => marker.text)

describe("findMarkers", () => {
  test("finds @oc markers in each comment style", () => {
    const source = [
      `// ${OC} slash`,
      `# ${OC} hash`,
      `-- ${OC} dashes`,
      `/* ${OC} block */`,
      `<!-- ${OC} html -->`,
      `call() // ${OC} inline`,
    ].join("\n")
    expect(texts(source)).toEqual(["slash", "hash", "dashes", "block", "html", "inline"])
  })

  test("ignores comments without the @oc marker", () => {
    expect(texts(`// explain this\nconst email = "a${OC}b"\n/* ${OC} unclosed`)).toEqual([])
  })

  test("joins continuation comment lines into one comment", () => {
    const markers = findMarkers(`  // ${OC} explain this\n  // and why it is async\n  //\nrun()`.split("\n"), all)
    expect(markers).toEqual([{ line: 0, end: 2, code: "", text: "explain this\nand why it is async" }])
  })

  test("stops a comment at a line with another comment style", () => {
    expect(texts(`// ${OC} first\n# not part\n// ${OC} second`)).toEqual(["first", "second"])
  })

  test("skips markers on committed lines", () => {
    const lines = `// ${OC} committed\n// ${OC} new\n// committed continuation`.split("\n")
    expect(findMarkers(lines, (index) => index === 1)).toEqual([{ line: 1, end: 1, code: "", text: "new" }])
  })
})

describe("removeMarkers", () => {
  test("deletes comment-only marker lines", () => {
    const lines = `a()\n// ${OC} why\n// really\nb()`.split("\n")
    expect(removeMarkers(lines, findMarkers(lines, all)).lines).toEqual(["a()", "b()"])
  })

  test("keeps code when the marker follows code on the same line", () => {
    const lines = `  call(x) // ${OC} why x?\nnext()`.split("\n")
    expect(removeMarkers(lines, findMarkers(lines, all)).lines).toEqual(["  call(x)", "next()"])
  })

  test("reports line numbers as they are after removal", () => {
    const lines = `a()\n// ${OC} one\n// more\nb()\nc() // ${OC} two\n// ${OC} last`.split("\n")
    expect(removeMarkers(lines, findMarkers(lines, all)).targets).toEqual([
      { line: 1, code: "a()" },
      { line: 3, code: "c()" },
      { line: 3, code: "c()" },
    ])
  })

  test("refers a standalone comment to the nearest non-blank line above", () => {
    const lines = `  run()\n\n// ${OC} why?\nnext()`.split("\n")
    expect(removeMarkers(lines, findMarkers(lines, all)).targets).toEqual([{ line: 1, code: "  run()" }])
  })

  test("refers a comment at the top of a file to the next line below", () => {
    const lines = `// ${OC} why?\n\n  run()`.split("\n")
    expect(removeMarkers(lines, findMarkers(lines, all)).targets).toEqual([{ line: 2, code: "  run()" }])
  })
})

describe("formatComment", () => {
  test("formats each comment with the code line it refers to", () => {
    expect(formatComment("/repo/a.ts", "3", "why?", "  run()")).toBe("/repo/a.ts:3\n```ts\nrun()\n```\nwhy?")
    expect(formatComment("/repo/a.ts", "3", "why?")).toBe("/repo/a.ts:3\nwhy?")
  })
})

describe("changedLines", () => {
  test("reads changed line ranges from git diff hunk headers", () => {
    const diff = "diff --git a/x b/x\n@@ -3 +3 @@\n-a\n+b\n@@ -10,0 +11,2 @@\n+c\n+d\n@@ -20,2 +22,0 @@\n-e\n-f\n"
    expect([...changedLines(diff)]).toEqual([2, 10, 11])
  })
})

describe("collectComments", () => {
  test("moves only uncommitted markers from files into the prompt text and history", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "check-review-comments-"))
    const git = (...args: string[]) => execFileSync("git", args, { cwd: directory })
    git("init", "-q")
    git("config", "user.email", "test@example.com")
    git("config", "user.name", "test")
    writeFileSync(path.join(directory, "a.ts"), `const s = "// ${OC} in a string"\nrun()\n`)
    git("add", ".")
    git("commit", "-qm", "init")
    writeFileSync(path.join(directory, "a.ts"), `const s = "// ${OC} in a string"\nrun()\n// ${OC} explain run\n`)
    writeFileSync(path.join(directory, "b.py"), `x = 1  # ${OC} why 1?\n`)
    const history = path.join(directory, "history")

    const text = await collectComments(directory, history)

    expect(text).toBe([
      PROMPT_HEADER,
      `${directory}/a.ts:2\n\`\`\`ts\nrun()\n\`\`\`\nexplain run`,
      `${directory}/b.py:1\n\`\`\`py\nx = 1\n\`\`\`\nwhy 1?`,
    ].join("\n\n"))
    expect(readFileSync(path.join(directory, "a.ts"), "utf8")).toBe(`const s = "// ${OC} in a string"\nrun()\n`)
    expect(readFileSync(path.join(directory, "b.py"), "utf8")).toBe("x = 1\n")
    expect(readFileSync(history, "utf8")).toContain(`${directory}/a.ts:3\n\`\`\`ts\nrun()\n\`\`\`\nexplain run`)
  })
})
