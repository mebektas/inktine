import { describe, expect, it } from "vitest";
import {
  addTableColumn,
  addTableRow,
  deleteTableColumn,
  deleteTableRow,
  hasTableCellCheckbox,
  insertTableCellCheckbox,
  parseMarkdownTable,
  removeTableCellCheckbox,
  serializeMarkdownTable,
  setTableColumnAlignment,
  toggleTableCellCheckbox,
  updateTableCell,
} from "../../editor/tableWidget";

describe("interactive Markdown table model", () => {
  const sample = [
    "| Task | Owner | Done |",
    "| :--- | :---: | ---: |",
    "| Write tests | Alice | [ ] |",
    "| Ship v1.0 | Bob | [x] |",
  ].join("\n");

  it("parses and serializes tables with alignment and escaped pipes", () => {
    const parsed = parseMarkdownTable(sample);
    expect(parsed).not.toBeNull();
    expect(parsed!.headers).toEqual(["Task", "Owner", "Done"]);
    expect(parsed!.alignments).toEqual(["left", "center", "right"]);
    expect(parsed!.rows).toEqual([
      ["Write tests", "Alice", "[ ]"],
      ["Ship v1.0", "Bob", "[x]"],
    ]);

    const withPipe = updateTableCell(parsed!, 0, 0, "A | B");
    const serialized = serializeMarkdownTable(withPipe);
    expect(serialized).toContain("A \\| B");

    const reparsed = parseMarkdownTable(serialized);
    expect(reparsed!.rows[0][0]).toBe("A | B");
  });

  it("toggles and inserts in-cell checkboxes cleanly", () => {
    expect(toggleTableCellCheckbox("[ ] Build app", 0)).toBe("[x] Build app");
    expect(toggleTableCellCheckbox("[x] Build app", 0)).toBe("[ ] Build app");
    expect(toggleTableCellCheckbox("[ ] First [X] Second", 1)).toBe(
      "[ ] First [ ] Second",
    );

    expect(insertTableCellCheckbox("")).toBe("[ ]");
    expect(insertTableCellCheckbox("Review PR")).toBe("[ ] Review PR");
    expect(insertTableCellCheckbox("[x] Done")).toBe("[x] Done");
    expect(hasTableCellCheckbox("[ ] Review PR")).toBe(true);
    expect(hasTableCellCheckbox("Plain text")).toBe(false);
    expect(removeTableCellCheckbox("[ ] Review PR")).toBe("Review PR");
    expect(removeTableCellCheckbox("[x]")).toBe("");
  });

  it("supports visual add/delete rows, columns, and column alignment", () => {
    const parsed = parseMarkdownTable(sample)!;
    const withRow = addTableRow(parsed);
    expect(withRow.rows).toHaveLength(3);
    expect(withRow.rows[2]).toEqual(["", "", ""]);

    const deletedRow = deleteTableRow(withRow, 0);
    expect(deletedRow.rows).toHaveLength(2);
    expect(deletedRow.rows[0][0]).toBe("Ship v1.0");

    const withCol = addTableColumn(parsed);
    expect(withCol.headers).toHaveLength(4);
    expect(withCol.rows[0]).toHaveLength(4);

    const aligned = setTableColumnAlignment(withCol, 3, "center");
    expect(aligned.alignments[3]).toBe("center");

    const deletedCol = deleteTableColumn(aligned, 1);
    expect(deletedCol.headers).toEqual(["Task", "Done", "Column 4"]);

    // Never deletes the last remaining column
    const singleCol = parseMarkdownTable("| Only |\n| --- |\n| Val |")!;
    expect(deleteTableColumn(singleCol, 0).headers).toEqual(["Only"]);
  });
});
