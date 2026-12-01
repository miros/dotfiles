import { describe, expect, test } from "bun:test"
import { formatReview, locateSelection, removeComment, splitSelection } from "./review"

describe("splitSelection", () => {
  test("treats trailing comment lines as the review comment", () => {
    const split = splitSelection("let a = 1\nlet b = 2\n// rename these\n// to something clear\n")
    expect(split?.code).toBe("let a = 1\nlet b = 2")
    expect(split?.comment).toBe("rename these\nto something clear")
  })

  test("keeps comments inside the code as code", () => {
    const split = splitSelection("// helper\nfn a() {}\n# why?")
    expect(split?.code).toBe("// helper\nfn a() {}")
    expect(split?.comment).toBe("why?")
  })

  test("strips comment syntax from the review text", () => {
    expect(splitSelection("x\n-- use a join")?.comment).toBe("use a join")
    expect(splitSelection("x\n/*\n * first\n * second\n */")?.comment).toBe("first\nsecond")
    expect(splitSelection("x\n<!-- fix the heading -->")?.comment).toBe("fix the heading")
  })

  test("treats a selection without a trailing comment as code", () => {
    expect(splitSelection("// note\nlet a = 1\n")).toMatchObject({ code: "// note\nlet a = 1", comment: "" })
    expect(splitSelection("x\n#[derive(Debug)]")).toMatchObject({ code: "x\n#[derive(Debug)]", comment: "" })
    expect(splitSelection("x\n//   ")).toMatchObject({ code: "x\n//   ", comment: "" })
  })

  test("fails on a blank selection", () => {
    expect(splitSelection(" \n")).toBeUndefined()
  })
})

describe("removeComment", () => {
  const selected = "call()\n// why twice?"
  const content = "call()\n// why twice?\nother()\ncall()\n// why twice?\nend()"

  test("deletes only the trailing comment lines of the occurrence at the cursor row", () => {
    const split = splitSelection(selected)!
    const located = locateSelection(content, selected, 5)!
    expect(removeComment(content, split, located)).toBe("call()\n// why twice?\nother()\ncall()\nend()")
  })

  test("refuses to delete a comment that shares a line with code", () => {
    const file = "a()\nb() /* why? */\nc()"
    const split = splitSelection("/* why? */")!
    const located = locateSelection(file, "/* why? */", 2)!
    expect(removeComment(file, split, located)).toEqual({ error: "The review comment shares a line with code" })
  })

  test("keeps the file unchanged when the selection has no comment", () => {
    const split = splitSelection("other()")!
    expect(removeComment(content, split, locateSelection(content, "other()", 3)!)).toBe(content)
  })
})

describe("formatReview", () => {
  test("formats the prompt block with absolute path, line range and language", () => {
    const content = "a\nb\nif x:\n    y()\n# explain\nz"
    const selected = "if x:\n    y()\n# explain"
    const text = formatReview("/repo/src/app.py", splitSelection(selected)!, locateSelection(content, selected, 3)!)
    expect(text).toBe("/repo/src/app.py:3-4\n```py\nif x:\n    y()\n```\nexplain")
  })

  test("formats a comment-only selection without a code block", () => {
    const content = "a\n// look at this file\n"
    const text = formatReview("/repo/a.ts", splitSelection("// look at this file")!, locateSelection(content, "// look at this file", 2)!)
    expect(text).toBe("/repo/a.ts:2\nlook at this file")
  })

  test("formats a selection without a comment as a code block only", () => {
    const content = "a\nb()\nc()\n"
    const text = formatReview("/repo/a.ts", splitSelection("b()\nc()\n")!, locateSelection(content, "b()\nc()\n", 3)!)
    expect(text).toBe("/repo/a.ts:2-3\n```ts\nb()\nc()\n```")
  })
})
